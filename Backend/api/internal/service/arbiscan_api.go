package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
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

	requestsMu sync.Mutex
	requests   int
}

// ArbiscanConfig describe cómo llegar a la API.
type ArbiscanConfig struct {
	// BaseURL del endpoint (sin la query string).
	BaseURL string
	// APIKey es obligatoria.
	APIKey string
	// ChainID identifica la red: 42161 = Arbitrum One. Etherscan V2 usa una sola
	// URL para todas las cadenas y se elige con este parámetro.
	ChainID int
	// Label es una etiqueta segura para la UI (nunca contiene la API key).
	Label string
	// RateLimitPerSecond es el techo de peticiones del plan.
	RateLimitPerSecond int
	// PageSize es la cantidad de resultados por página (máximo de la API).
	PageSize int
}

// LoadArbiscanConfigFromEnv arma la configuración desde el entorno.
//
//	ARBISCAN_API_KEY / ETHERSCAN_API_KEY  (obligatoria)
//	ARBISCAN_API_URL / ETHERSCAN_API_URL  (opcional) https://api.etherscan.io/v2/api
//	CHAIN_ID                              (opcional) 42161 = Arbitrum One
//	ARBISCAN_RATE_LIMIT                   (opcional) peticiones por segundo, por defecto 3
func LoadArbiscanConfigFromEnv() ArbiscanConfig {
	base := firstNonEmpty(
		os.Getenv("ARBISCAN_API_URL"),
		os.Getenv("ETHERSCAN_API_URL"),
		defaultArbiscanBaseURL,
	)

	key := firstNonEmpty(
		os.Getenv("ARBISCAN_API_KEY"),
		os.Getenv("ETHERSCAN_API_KEY"),
	)

	chainID := 42161
	if v, err := strconv.Atoi(os.Getenv("CHAIN_ID")); err == nil && v > 0 {
		chainID = v
	}

	rate := 3
	if v, err := strconv.Atoi(os.Getenv("ARBISCAN_RATE_LIMIT")); err == nil && v > 0 {
		rate = v
	}

	return ArbiscanConfig{
		BaseURL:            strings.TrimRight(base, "/"),
		APIKey:             strings.TrimSpace(key),
		ChainID:            chainID,
		Label:              "Etherscan",
		RateLimitPerSecond: rate,
		PageSize:           arbiscanMaxPageSize,
	}
}

const (
	// defaultArbiscanBaseURL es el endpoint unificado de Etherscan V2: una sola
	// URL para todas las cadenas, eligiéndolas con el parámetro chainid.
	//
	// Arbitrum One = chainid 42161 → https://api.etherscan.io/v2/api?chainid=42161
	// (ver la lista de cadenas soportadas de Etherscan).
	defaultArbiscanBaseURL = "https://api.etherscan.io/v2/api"
	// arbiscanMaxPageSize es el máximo de resultados por página de la API.
	arbiscanMaxPageSize = 1000
	// arbiscanMaxAttempts es la cantidad de reintentos ante rate limit.
	arbiscanMaxAttempts = 5
	// contractLogSplitMin es el tamaño mínimo de ventana antes de rendirse al
	// partir un rango de bloques.
	contractLogSplitMin = uint64(1)
)

// Configured indica si hay API key configurada.
func (a *ArbiscanAPI) Configured() bool {
	return a != nil && a.cfg.APIKey != ""
}

// Label devuelve el nombre del proveedor (seguro para la UI): la API unificada
// de Etherscan V2 y la red configurada.
func (a *ArbiscanAPI) Label() string {
	if a == nil {
		return "Etherscan V2"
	}
	return fmt.Sprintf("Etherscan V2 · %s", networkNameForChain(a.cfg.ChainID))
}

// PageSize devuelve la cantidad de resultados por página.
func (a *ArbiscanAPI) PageSize() int {
	if a == nil || a.cfg.PageSize <= 0 {
		return arbiscanMaxPageSize
	}
	return a.cfg.PageSize
}

// Requests devuelve cuántas llamadas se hicieron a la API desde el arranque.
func (a *ArbiscanAPI) Requests() int {
	if a == nil {
		return 0
	}
	a.requestsMu.Lock()
	defer a.requestsMu.Unlock()
	return a.requests
}

func (a *ArbiscanAPI) countRequest() {
	a.requestsMu.Lock()
	a.requests++
	a.requestsMu.Unlock()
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

// endpointWith arma la URL final de una petición, resolviendo dos detalles del
// formato de la API unificada de Etherscan V2:
//
//   - el base puede venir con query string (p. ej. .../v2/api?chainid=42161),
//     en cuyo caso hay que concatenar con "&" y no con "?";
//   - si el base ya trae chainid, no se duplica el parámetro.
func (a *ArbiscanAPI) endpointWith(params url.Values) string {
	base := a.cfg.BaseURL

	if a.cfg.ChainID > 0 && !strings.Contains(strings.ToLower(base), "chainid=") {
		params.Set("chainid", strconv.Itoa(a.cfg.ChainID))
	}

	sep := "?"
	if strings.Contains(base, "?") {
		sep = "&"
	}
	return base + sep + params.Encode()
}

// PublicEndpoint devuelve la URL base (sin la API key) para diagnóstico.
func (a *ArbiscanAPI) PublicEndpoint() string {
	if a == nil {
		return ""
	}
	return a.cfg.BaseURL
}

// get hace una petición a la API, respetando el límite de peticiones por
// segundo y reintentando solo cuando la API lo pide.
func (a *ArbiscanAPI) get(ctx context.Context, params url.Values, out interface{}) error {
	if !a.Configured() {
		return errors.New("falta ARBISCAN_API_KEY (o ETHERSCAN_API_KEY) en el entorno")
	}

	params.Set("apikey", a.cfg.APIKey)
	endpoint := a.endpointWith(params)

	var lastErr error
	for attempt := 0; attempt < arbiscanMaxAttempts; attempt++ {
		if err := a.limiter.wait(ctx); err != nil {
			return err
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return err
		}
		a.countRequest()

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

		// Las respuestas estilo "proxy" (p. ej. eth_blockNumber) NO traen el sobre
		// status/message: devuelven {"jsonrpc":"2.0","result":"0x..."}. Si no hay
		// status, el resultado se toma tal cual.
		if envelope.Status != "" && envelope.Status != "1" {
			// Rate limit reportado dentro del cuerpo.
			if isRateLimitMessage(envelope.Message) || isRateLimitMessage(string(envelope.Result)) {
				lastErr = errRateLimit
				if !sleepBackoff(ctx, attempt) {
					return lastErr
				}
				continue
			}

			// "No records found" no es un error: simplemente no hay datos.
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

// blockSpan es un tramo de bloques a consultar.
type blockSpan struct {
	from uint64
	to   uint64
}

// FetchContractLogs devuelve los eventos del contrato dentro del rango de
// bloques indicado.
//
// Parámetros según la documentación de Etherscan V2 (module=logs&action=getLogs):
// chainid, module, action, address, fromBlock, toBlock, page, offset y, opcional,
// el topic0 para filtrar por evento.
func (a *ArbiscanAPI) FetchContractLogs(ctx context.Context, contractAddr, topic0 string, fromBlock, toBlock uint64, limit int) ([]ArbiscanLog, error) {
	if limit <= 0 {
		limit = a.PageSize()
	}

	params := url.Values{}
	params.Set("module", "logs")
	params.Set("action", "getLogs")
	params.Set("address", contractAddr)
	// topic0 pertenece a las variantes "by Topics" / "by Address and Topics":
	// solo se envía cuando se quiere filtrar por un evento concreto.
	if strings.TrimSpace(topic0) != "" {
		params.Set("topic0", topic0)
	}
	params.Set("fromBlock", strconv.FormatUint(fromBlock, 10))
	params.Set("toBlock", strconv.FormatUint(toBlock, 10))
	params.Set("page", "1")
	params.Set("offset", strconv.Itoa(limit))

	var logs []ArbiscanLog
	if err := a.get(ctx, params, &logs); err != nil {
		if errors.Is(err, errNoRecords) {
			return []ArbiscanLog{}, nil
		}
		return nil, err
	}
	return logs, nil
}

// StreamContractLogs recorre TODO el rango de bloques del contrato y entrega los
// eventos por tandas.
//
// No depende de la paginación de la API: si una ventana devuelve más resultados
// de los que caben (o el nodo rechaza el rango por ser demasiado amplio), se
// parte en dos y se vuelve a intentar. Así funciona igual con APIs que limitan el
// rango de bloques, las que limitan la cantidad de resultados, o ambas.
//
// Solo se emite en las hojas del árbol de partición: nunca se duplica un evento.
func (a *ArbiscanAPI) StreamContractLogs(
	ctx context.Context,
	contractAddr, topic0 string,
	fromBlock, toBlock uint64,
	onBatch func([]ArbiscanLog) error,
) (int, error) {
	total := 0
	pageSize := a.PageSize()
	stack := []blockSpan{{from: fromBlock, to: toBlock}}

	for len(stack) > 0 {
		if ctx.Err() != nil {
			return total, ctx.Err()
		}

		span := stack[0]
		stack = stack[1:]

		logs, err := a.FetchContractLogs(ctx, contractAddr, topic0, span.from, span.to, pageSize)
		if err != nil {
			// Rango demasiado amplio para la API: se parte en dos.
			if span.to > span.from {
				mid := span.from + (span.to-span.from)/2
				stack = append([]blockSpan{{from: span.from, to: mid}, {from: mid + 1, to: span.to}}, stack...)
				continue
			}
			return total, fmt.Errorf("bloque %d: %w", span.from, err)
		}

		// Si la ventana devolvió todo lo que cabía, puede haber más eventos que
		// la API no entregó: se parte y se relee cada mitad para no perder ninguno.
		if len(logs) >= pageSize && span.to > span.from {
			mid := span.from + (span.to-span.from)/2
			stack = append([]blockSpan{{from: span.from, to: mid}, {from: mid + 1, to: span.to}}, stack...)
			continue
		}

		// Hoja definitiva: se entrega.
		if len(logs) > 0 {
			if onBatch != nil {
				if err := onBatch(logs); err != nil {
					return total, err
				}
			}
			total += len(logs)
		}
	}

	return total, nil
}

// resolveToBlock devuelve el último bloque de la red para usarlo como cota
// superior de las consultas.
//
// Es importante no usar un número fijo: en Arbitrum los bloques ya pasan de 500
// millones y un límite bajo dejaría fuera casi todo. Si no se puede leer el
// último bloque, se usa una cota muy alta en vez de un número que quede corto.
func (a *ArbiscanAPI) resolveToBlock(ctx context.Context) uint64 {
	if latest, err := a.LatestBlock(ctx); err == nil && latest > 0 {
		return latest
	}
	log.Printf("[arbiscan] aviso: no se pudo leer el último bloque de la red; se usa una cota alta")
	return arbiscanFallbackToBlock
}

// arbiscanFallbackToBlock se usa como cota superior cuando no se puede leer el
// último bloque. Debe ser mayor que cualquier bloque real de la red.
const arbiscanFallbackToBlock = uint64(9999999999)

// SampleContractLogs devuelve hasta `limit` eventos del contrato (muestra).
func (a *ArbiscanAPI) SampleContractLogs(ctx context.Context, contractAddr, topic0 string, limit int) ([]ArbiscanLog, bool, error) {
	if limit <= 0 {
		limit = 100
	}
	to := a.resolveToBlock(ctx)
	logs, err := a.FetchContractLogs(ctx, contractAddr, topic0, 0, to, limit)
	if err != nil {
		return nil, false, err
	}
	return logs, len(logs) >= limit, nil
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
	// Input son los datos de entrada de la llamada. En un contrato que no emite
	// eventos, la comanda vive acá: notarize(orderId, encryptedData).
	Input string `json:"input"`
}

// ContractTransaction la convierte al modelo de dominio.
func (t ArbiscanTx) ContractTransaction() domain.ContractTransaction {
	return domain.ContractTransaction{
		TxHash:      t.Hash,
		BlockNumber: t.blockNumberValue(),
		From:        t.From,
		To:          t.To,
		Timestamp:   parseArbiscanTime(t.TimeStamp),
		Failed:      t.Failed(),
	}
}

// Failed indica si la transacción se revirtió: en ese caso no llegó a emitir la
// comanda y no hay nada que leer de ella.
func (t ArbiscanTx) Failed() bool {
	return t.IsError == "1" || t.TxReceiptStatus == "0"
}

// IsContractCreation indica si la transacción desplegó el contrato (no tiene
// dirección destino). Esas transacciones no contienen comandas.
func (t ArbiscanTx) IsContractCreation() bool {
	return strings.TrimSpace(t.To) == ""
}

// blockNumberValue convierte el número de bloque (hex o decimal) a uint64.
func (t ArbiscanTx) blockNumberValue() uint64 {
	if n, err := strconv.ParseUint(strings.TrimPrefix(t.BlockNumber, "0x"), 16, 64); err == nil {
		return n
	}
	if n, err := strconv.ParseUint(t.BlockNumber, 10, 64); err == nil {
		return n
	}
	return 0
}

// arbiscanMaxRecordsPerQuery es el máximo de registros que la API de Etherscan
// devuelve por consulta, aunque se pague. Si un rango devuelve esa cantidad,
// puede haber más y hay que partirlo en dos.
const arbiscanMaxRecordsPerQuery = 10000

// StreamContractTransactions recorre TODAS las transacciones hechas al contrato
// y las entrega por tandas.
//
// Es la fuente principal cuando el contrato no emite eventos: la comanda vive en
// los datos de entrada de la transacción (notarize(orderId, encryptedData)).
//
// Ojo con el límite de la API: devuelve como máximo 10.000 registros por
// consulta aunque se pague. Por eso se camina por rangos de bloques y, si un
// rango llega a ese tope, se parte en dos y se relee: así nunca se queda corto.
func (a *ArbiscanAPI) StreamContractTransactions(ctx context.Context, contractAddr string, onBatch func([]ArbiscanTx) error) (int, error) {
	total := 0
	to := a.resolveToBlock(ctx)
	stack := []blockSpan{{from: 0, to: to}}

	log.Printf("[arbiscan] recorrido de transacciones: rango [0, %d]", to)

	for len(stack) > 0 {
		if ctx.Err() != nil {
			return total, ctx.Err()
		}

		span := stack[0]
		stack = stack[1:]

		batch, err := a.fetchTransactionsRange(ctx, contractAddr, span.from, span.to)
		if err != nil {
			log.Printf("[arbiscan] rango [%d, %d] dio error: %v", span.from, span.to, err)
			// Rango demasiado amplio para la API: se parte en dos.
			if span.to > span.from {
				mid := span.from + (span.to-span.from)/2
				stack = append([]blockSpan{{from: span.from, to: mid}, {from: mid + 1, to: span.to}}, stack...)
				continue
			}
			return total, fmt.Errorf("bloque %d: %w", span.from, err)
		}

		// Si el rango devolvió todo lo que la API permite entregar, puede haber
		// más transacciones que no llegó a devolver: se parte y se relee cada mitad.
		if len(batch) >= arbiscanMaxRecordsPerQuery && span.to > span.from {
			mid := span.from + (span.to-span.from)/2
			log.Printf("[arbiscan] rango [%d, %d] llegó al tope de %d registros: se parte en [%d, %d] y [%d, %d]",
				span.from, span.to, arbiscanMaxRecordsPerQuery, span.from, mid, mid+1, span.to)
			stack = append([]blockSpan{{from: span.from, to: mid}, {from: mid + 1, to: span.to}}, stack...)
			continue
		}

		log.Printf("[arbiscan] rango [%d, %d]: %d transacción(es)", span.from, span.to, len(batch))

		if len(batch) > 0 && onBatch != nil {
			if err := onBatch(batch); err != nil {
				return total, err
			}
		}
		total += len(batch)
	}

	return total, nil
}

// fetchTransactionsRange pagina las transacciones de un rango de bloques hasta
// agotarlo o hasta llegar al máximo de registros por consulta.
func (a *ArbiscanAPI) fetchTransactionsRange(ctx context.Context, contractAddr string, from, to uint64) ([]ArbiscanTx, error) {
	out := make([]ArbiscanTx, 0, 256)

	for page := 1; ; page++ {
		if ctx.Err() != nil {
			return out, ctx.Err()
		}

		batch, err := a.GetContractTransactionsRange(ctx, contractAddr, from, to, page, a.PageSize())
		if err != nil {
			return out, err
		}
		if len(batch) == 0 {
			return out, nil
		}

		out = append(out, batch...)
		log.Printf("[arbiscan] rango [%d, %d] página %d: %d transacción(es) (acumulado %d)", from, to, page, len(batch), len(out))

		if len(batch) < a.PageSize() {
			return out, nil
		}
		if len(out) >= arbiscanMaxRecordsPerQuery {
			return out, nil
		}
	}
}

// GetContractTransactionsRange devuelve una página de las transacciones del
// contrato dentro de un rango de bloques concreto.
func (a *ArbiscanAPI) GetContractTransactionsRange(ctx context.Context, contractAddr string, fromBlock, toBlock uint64, page, offset int) ([]ArbiscanTx, error) {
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
	params.Set("startblock", strconv.FormatUint(fromBlock, 10))
	params.Set("endblock", strconv.FormatUint(toBlock, 10))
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

// GetContractTransactions devuelve una página de las transacciones del contrato
// desde su inicio (sin acotar bloques). Para lecturas completas usá
// StreamContractTransactions, que respeta el máximo de la API.
func (a *ArbiscanAPI) GetContractTransactions(ctx context.Context, contractAddr string, page, offset int) ([]ArbiscanTx, error) {
	return a.GetContractTransactionsRange(ctx, contractAddr, 0, a.resolveToBlock(ctx), page, offset)
}

// LatestBlock devuelve el último bloque de la red (proxy de eth_blockNumber).
func (a *ArbiscanAPI) LatestBlock(ctx context.Context) (uint64, error) {
	params := url.Values{}
	params.Set("module", "proxy")
	params.Set("action", "eth_blockNumber")

	var raw json.RawMessage
	if err := a.get(ctx, params, &raw); err != nil {
		return 0, err
	}

	// eth_blockNumber devuelve "result" como cadena ("0x1f8b4a4d"). Otras rutas
	// lo devuelven como objeto {"result": "0x..."}. Se aceptan ambas.
	var asString string
	if err := json.Unmarshal(raw, &asString); err == nil {
		return parseHexUint(asString)
	}

	var asObject struct {
		Result string `json:"result"`
	}
	if err := json.Unmarshal(raw, &asObject); err == nil {
		return parseHexUint(asObject.Result)
	}

	return 0, fmt.Errorf("no se pudo interpretar el último bloque de la red")
}

// parseHexUint interpreta un número en cadena ("0x1f8b" o "123456").
func parseHexUint(raw string) (uint64, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, fmt.Errorf("respuesta vacía del nodo")
	}
	return strconv.ParseUint(strings.TrimPrefix(raw, "0x"), 16, 64)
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
