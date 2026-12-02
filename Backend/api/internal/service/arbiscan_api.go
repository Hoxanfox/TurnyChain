package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

// ArbiscanAPI habla con la API de Arbiscan (compatible con Etherscan).
//
// Es la fuente ÚNICA de datos de la cadena para la recuperación de comandas:
// con la API key y la dirección del contrato alcanza. No se recorre la cadena
// de bloques: se le pide a Arbiscan lo que ya indexó.
//
// Límite del plan: 3 peticiones por segundo. Por eso el cliente se auto-limita
// y reintenta solo ante respuestas de rate limit.
type ArbiscanAPI struct {
	cfg     ArbiscanConfig
	client  *http.Client
	limiter *rateLimiter
}

// ArbiscanConfig describe cómo llegar a la API.
type ArbiscanConfig struct {
	// BaseURL del endpoint (sin la query string).
	BaseURL string
	// APIKey es obligatoria en Arbiscan.
	APIKey string
	// Label es una etiqueta segura para la UI (nunca contiene la API key).
	Label string
	// RateLimitPerSecond es el techo de peticiones del plan.
	RateLimitPerSecond int
	// PageSize es la cantidad de resultados por página (máximo de la API).
	PageSize int
}

// LoadArbiscanConfigFromEnv arma la configuración desde el entorno.
//
//	ARBISCAN_API_URL   (opcional) https://api.arbiscan.io/api
//	ARBISCAN_API_KEY   (obligatoria)
//	ARBISCAN_RATE_LIMIT (opcional) peticiones por segundo, por defecto 3
func LoadArbiscanConfigFromEnv() ArbiscanConfig {
	base := strings.TrimSpace(os.Getenv("ARBISCAN_API_URL"))
	if base == "" {
		base = defaultArbiscanBaseURL
	}
	rate := 3
	if v, err := strconv.Atoi(os.Getenv("ARBISCAN_RATE_LIMIT")); err == nil && v > 0 {
		rate = v
	}

	return ArbiscanConfig{
		BaseURL:            strings.TrimRight(base, "/"),
		APIKey:             strings.TrimSpace(os.Getenv("ARBISCAN_API_KEY")),
		Label:              "Arbiscan",
		RateLimitPerSecond: rate,
		PageSize:           arbiscanMaxPageSize,
	}
}

const (
	// defaultArbiscanBaseURL es el endpoint público de Arbiscan.
	defaultArbiscanBaseURL = "https://api.arbiscan.io/api"
	// arbiscanMaxPageSize es el máximo de resultados por página de la API.
	arbiscanMaxPageSize = 1000
	// arbiscanMaxAttempts es la cantidad de reintentos ante rate limit.
	arbiscanMaxAttempts = 5
)

// Configured indica si hay API key configurada.
func (a *ArbiscanAPI) Configured() bool {
	return a != nil && a.cfg.APIKey != ""
}

// Label devuelve el nombre del proveedor (seguro para la UI).
func (a *ArbiscanAPI) Label() string {
	if a == nil {
		return "Arbiscan"
	}
	return a.cfg.Label
}

// PageSize devuelve la cantidad de resultados por página.
func (a *ArbiscanAPI) PageSize() int {
	if a == nil || a.cfg.PageSize <= 0 {
		return arbiscanMaxPageSize
	}
	return a.cfg.PageSize
}

// NewArbiscanAPI construye el cliente.
func NewArbiscanAPI(cfg ArbiscanConfig) *ArbiscanAPI {
	if cfg.PageSize <= 0 {
		cfg.PageSize = arbiscanMaxPageSize
	}
	if cfg.RateLimitPerSecond <= 0 {
		cfg.RateLimitPerSecond = 3
	}
	if cfg.Label == "" {
		cfg.Label = "Arbiscan"
	}
	return &ArbiscanAPI{
		cfg:     cfg,
		client:  &http.Client{Timeout: 45 * time.Second},
		limiter: newRateLimiter(cfg.RateLimitPerSecond),
	}
}

// ---------------------------------------------------------------------------
// Auto-limitación de peticiones (3 por segundo)
// ---------------------------------------------------------------------------

// rateLimiter garantiza como máximo N peticiones por segundo.
type rateLimiter struct {
	mu       sync.Mutex
	interval time.Duration
	last     time.Time
}

func newRateLimiter(perSecond int) *rateLimiter {
	if perSecond <= 0 {
		perSecond = 3
	}
	return &rateLimiter{interval: time.Second / time.Duration(perSecond)}
}

// wait bloquea hasta que se pueda hacer la siguiente petición.
func (r *rateLimiter) wait(ctx context.Context) error {
	r.mu.Lock()
	now := time.Now()
	next := r.last.Add(r.interval)
	if next.After(now) {
		wait := next.Sub(now)
		r.last = next
		r.mu.Unlock()

		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
			return nil
		}
	}
	r.last = now
	r.mu.Unlock()
	return nil
}

// ---------------------------------------------------------------------------
// Petición genérica con reintento ante rate limit
// ---------------------------------------------------------------------------

// arbiscanEnvelope es el sobre estándar de respuesta de la API.
type arbiscanEnvelope struct {
	Status  string          `json:"status"`
	Message string          `json:"message"`
	Result  json.RawMessage `json:"result"`
}

// errRateLimit indica que la API pidió bajar la velocidad.
var errRateLimit = errors.New("la API de Arbiscan pidió bajar la velocidad (rate limit)")

// isRateLimitMessage reconoce las variantes de aviso de la API.
func isRateLimitMessage(msg string) bool {
	m := strings.ToLower(msg)
	return strings.Contains(m, "rate limit") ||
		strings.Contains(m, "max calls per sec") ||
		strings.Contains(m, "too many requests") ||
		strings.Contains(m, "max rate")
}

// get hace una petición a la API, respetando el límite de peticiones por
// segundo y reintentando solo cuando la API lo pide.
func (a *ArbiscanAPI) get(ctx context.Context, params url.Values, out interface{}) error {
	if !a.Configured() {
		return errors.New("falta ARBISCAN_API_KEY en el entorno")
	}

	params.Set("apikey", a.cfg.APIKey)
	endpoint := a.cfg.BaseURL + "?" + params.Encode()

	var lastErr error
	for attempt := 0; attempt < arbiscanMaxAttempts; attempt++ {
		if err := a.limiter.wait(ctx); err != nil {
			return err
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return err
		}

		resp, err := a.client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}

		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
		resp.Body.Close()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("Arbiscan respondió HTTP %d", resp.StatusCode)
			if !sleepBackoff(ctx, attempt) {
				return lastErr
			}
			continue
		}

		var envelope arbiscanEnvelope
		if err := json.Unmarshal(body, &envelope); err != nil {
			return fmt.Errorf("respuesta de Arbiscan no es JSON válido")
		}

		// Rate limit reportado dentro del cuerpo.
		if isRateLimitMessage(envelope.Message) || isRateLimitMessage(string(envelope.Result)) {
			lastErr = errRateLimit
			if !sleepBackoff(ctx, attempt) {
				return lastErr
			}
			continue
		}

		// "No records found" no es un error: simplemente no hay datos.
		if envelope.Status != "1" {
			if isNoRecords(envelope.Message, envelope.Result) {
				return errNoRecords
			}
			return fmt.Errorf("%s: %s", a.cfg.Label, firstNonEmpty(envelope.Message, string(envelope.Result), "la API rechazó la consulta"))
		}

		if out == nil || len(envelope.Result) == 0 {
			return nil
		}
		return json.Unmarshal(envelope.Result, out)
	}

	if lastErr == nil {
		lastErr = errRateLimit
	}
	return lastErr
}

// errNoRecords indica que la consulta no devolvió resultados.
var errNoRecords = errors.New("sin registros")

// isNoRecords reconoce las respuestas "vacías" de la API.
func isNoRecords(message string, result json.RawMessage) bool {
	m := strings.ToLower(message)
	if strings.Contains(m, "no records") || strings.Contains(m, "no transactions") || strings.Contains(m, "not found") {
		return true
	}
	r := strings.ToLower(strings.TrimSpace(string(result)))
	return r == "" || r == "null" || r == `"no transactions found"` || r == `"no records found"`
}

// sleepBackoff espera de forma creciente. Devuelve false si se canceló.
func sleepBackoff(ctx context.Context, attempt int) bool {
	wait := time.Duration(1<<uint(attempt)) * 400 * time.Millisecond
	if wait > 8*time.Second {
		wait = 8 * time.Second
	}
	select {
	case <-ctx.Done():
		return false
	case <-time.After(wait):
		return true
	}
}

// ---------------------------------------------------------------------------
// Consultas de la API
// ---------------------------------------------------------------------------

// ArbiscanLog es un evento tal como lo devuelve la API.
type ArbiscanLog struct {
	Address          string   `json:"address"`
	Topics           []string `json:"topics"`
	Data             string   `json:"data"`
	BlockNumber      string   `json:"blockNumber"`
	TransactionHash  string   `json:"transactionHash"`
	TransactionIndex string   `json:"transactionIndex"`
	LogIndex         string   `json:"logIndex"`
	BlockHash        string   `json:"blockHash"`
	Removed          bool     `json:"removed"`
}

// toTypesLog adapta el log al tipo de go-ethereum para reutilizar el decodificador.
func (l ArbiscanLog) toTypesLog() types.Log {
	topics := make([]common.Hash, 0, len(l.Topics))
	for _, t := range l.Topics {
		topics = append(topics, common.HexToHash(t))
	}

	logIndex, _ := strconv.ParseUint(strings.TrimPrefix(l.LogIndex, "0x"), 16, 32)
	txIndex, _ := strconv.ParseUint(strings.TrimPrefix(l.TransactionIndex, "0x"), 16, 32)

	return types.Log{
		Address:     common.HexToAddress(l.Address),
		Topics:      topics,
		Data:        common.FromHex(l.Data),
		BlockNumber: l.blockNumberValue(),
		TxHash:      common.HexToHash(l.TransactionHash),
		TxIndex:     uint(txIndex),
		Index:       uint(logIndex),
		Removed:     l.Removed,
	}
}

// blockNumberValue convierte el número de bloque (hex o decimal) a uint64.
func (l ArbiscanLog) blockNumberValue() uint64 {
	if n, err := strconv.ParseUint(strings.TrimPrefix(l.BlockNumber, "0x"), 16, 64); err == nil {
		return n
	}
	if n, err := strconv.ParseUint(l.BlockNumber, 10, 64); err == nil {
		return n
	}
	return 0
}

// GetContractLogs devuelve una página de los eventos del contrato (por topic0).
//
// Es la consulta que reemplaza al barrido de bloques: Arbiscan ya indexó esos
// eventos y los devuelve paginados.
func (a *ArbiscanAPI) GetContractLogs(ctx context.Context, contractAddr, topic0 string, page, offset int) ([]ArbiscanLog, error) {
	if page <= 0 {
		page = 1
	}
	if offset <= 0 {
		offset = a.PageSize()
	}

	params := url.Values{}
	params.Set("module", "logs")
	params.Set("action", "getLogs")
	params.Set("address", contractAddr)
	params.Set("topic0", topic0)
	params.Set("fromBlock", "0")
	params.Set("toBlock", "99999999")
	params.Set("page", strconv.Itoa(page))
	params.Set("offset", strconv.Itoa(offset))
	params.Set("sort", "asc")

	var logs []ArbiscanLog
	if err := a.get(ctx, params, &logs); err != nil {
		if errors.Is(err, errNoRecords) {
			return []ArbiscanLog{}, nil
		}
		return nil, err
	}
	return logs, nil
}

// ArbiscanTx es una transacción enviada al contrato.
type ArbiscanTx struct {
	Hash            string `json:"hash"`
	BlockNumber     string `json:"blockNumber"`
	TimeStamp       string `json:"timeStamp"`
	From            string `json:"from"`
	To              string `json:"to"`
	IsError         string `json:"isError"`
	TxReceiptStatus string `json:"txreceipt_status"`
}

// ContractTransaction la convierte al modelo de dominio.
func (t ArbiscanTx) ContractTransaction() domain.ContractTransaction {
	tx := domain.ContractTransaction{
		TxHash: t.Hash,
		From:   t.From,
		To:     t.To,
		Failed: t.IsError == "1" || t.TxReceiptStatus == "0",
	}
	if n, err := strconv.ParseUint(strings.TrimPrefix(t.BlockNumber, "0x"), 16, 64); err == nil {
		tx.BlockNumber = n
	} else if n, err := strconv.ParseUint(t.BlockNumber, 10, 64); err == nil {
		tx.BlockNumber = n
	}
	if ts := parseArbiscanTime(t.TimeStamp); ts != nil {
		tx.Timestamp = ts
	}
	return tx
}

// GetContractTransactions devuelve una página de las transacciones del contrato.
func (a *ArbiscanAPI) GetContractTransactions(ctx context.Context, contractAddr string, page, offset int) ([]ArbiscanTx, error) {
	if page <= 0 {
		page = 1
	}
	if offset <= 0 {
		offset = a.PageSize()
	}

	params := url.Values{}
	params.Set("module", "account")
	params.Set("action", "txlist")
	params.Set("address", contractAddr)
	params.Set("startblock", "0")
	params.Set("endblock", "99999999")
	params.Set("page", strconv.Itoa(page))
	params.Set("offset", strconv.Itoa(offset))
	params.Set("sort", "asc")

	var txs []ArbiscanTx
	if err := a.get(ctx, params, &txs); err != nil {
		if errors.Is(err, errNoRecords) {
			return []ArbiscanTx{}, nil
		}
		return nil, err
	}
	return txs, nil
}

// LatestBlock devuelve el último bloque de la red (proxy de eth_blockNumber).
func (a *ArbiscanAPI) LatestBlock(ctx context.Context) (uint64, error) {
	params := url.Values{}
	params.Set("module", "proxy")
	params.Set("action", "eth_blockNumber")

	var payload struct {
		Result string `json:"result"`
	}
	if err := a.get(ctx, params, &payload); err != nil {
		return 0, err
	}
	result := strings.TrimSpace(payload.Result)
	if result == "" {
		return 0, errors.New("respuesta vacía del nodo")
	}
	return strconv.ParseUint(strings.TrimPrefix(result, "0x"), 16, 64)
}

// CountContractLogs estima cuántos eventos tiene el contrato, buscando la
// última página con contenido. Con ~log2(páginas) llamadas se obtiene el total.
func (a *ArbiscanAPI) CountContractLogs(ctx context.Context, contractAddr, topic0 string) (int, error) {
	pageSize := a.PageSize()

	last, err := a.GetContractLogs(ctx, contractAddr, topic0, 1, pageSize)
	if err != nil {
		return 0, err
	}
	if len(last) < pageSize {
		return len(last), nil
	}

	// Búsqueda binaria sobre el número de página.
	lo, hi := 2, 2
	for {
		if ctx.Err() != nil {
			return 0, ctx.Err()
		}
		page, err := a.GetContractLogs(ctx, contractAddr, topic0, hi, pageSize)
		if err != nil {
			return 0, err
		}
		if len(page) == 0 {
			break
		}
		lo = hi
		hi *= 2
		if hi > 100_000 {
			break
		}
	}

	for lo < hi {
		if ctx.Err() != nil {
			return 0, ctx.Err()
		}
		mid := (lo + hi + 1) / 2
		page, err := a.GetContractLogs(ctx, contractAddr, topic0, mid, pageSize)
		if err != nil {
			return 0, err
		}
		if len(page) > 0 {
			lo = mid
		} else {
			hi = mid - 1
		}
	}

	page, err := a.GetContractLogs(ctx, contractAddr, topic0, lo, pageSize)
	if err != nil {
		return 0, err
	}
	return (lo-1)*pageSize + len(page), nil
}

// parseArbiscanTime interpreta timestamps hexadecimales o unix.
func parseArbiscanTime(raw string) *time.Time {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	if n, err := strconv.ParseInt(raw, 10, 64); err == nil && n > 0 {
		t := time.Unix(n, 0).UTC()
		return &t
	}
	if n, err := strconv.ParseUint(strings.TrimPrefix(raw, "0x"), 16, 64); err == nil && n > 0 {
		t := time.Unix(int64(n), 0).UTC()
		return &t
	}
	return nil
}

// firstNonEmpty devuelve el primer valor no vacío.
func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}
