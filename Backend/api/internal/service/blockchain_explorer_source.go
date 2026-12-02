package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

// ExplorerLogSource consulta los eventos de un contrato desde una API de explorador
// de bloques compatible con Etherscan (Arbiscan, Blockscout, Etherscan V2, etc.).
//
// A diferencia de eth_getLogs sobre un nodo RPC — donde los planes gratuitos
// limitan el rango a unos pocos bloques—, estas APIs permiten pedir "todos los
// eventos de esta dirección" en pocas llamadas. Es la forma de VER lo que hay en
// la dirección del contrato sin barrer la cadena.
type ExplorerLogSource interface {
	Name() string
	// Probe comprueba que la API responda y reconozca el contrato.
	Probe(ctx context.Context) (string, error)
	// FetchLogs devuelve los eventos del contrato en el rango [from, to].
	FetchLogs(ctx context.Context, fromBlock, toBlock uint64, page, offset int) ([]domain.NotarizedBlockchainLog, error)
	// MaxResultsPerCall informa cuántos resultados devuelve la API por llamada.
	MaxResultsPerCall() int
}

// ExplorerConfig describe el explorador a utilizar.
type ExplorerConfig struct {
	// BaseURL del endpoint compatible con Etherscan (sin la query string).
	BaseURL string
	// APIKey es opcional: Blockscout no lo requiere, Arbiscan sí.
	APIKey string
	// Label es una etiqueta segura para la UI (sin la API key).
	Label string
}

// LoadExplorerConfigFromEnv arma la configuración del explorador. Si no se
// define BLOCKCHAIN_EXPLORER_API_URL se usa el explorador público de Arbitrum
// (Blockscout), que no exige API key.
func LoadExplorerConfigFromEnv() ExplorerConfig {
	base := strings.TrimSpace(os.Getenv("BLOCKCHAIN_EXPLORER_API_URL"))
	if base == "" {
		base = defaultExplorerBaseURL
	}
	return ExplorerConfig{
		BaseURL: base,
		APIKey:  strings.TrimSpace(os.Getenv("BLOCKCHAIN_EXPLORER_API_KEY")),
		Label:   ProviderLabelFromRPCURL(base),
	}
}

// defaultExplorerBaseURL es el explorador público por defecto (sin API key).
const defaultExplorerBaseURL = "https://arbitrum.blockscout.com/api"

// etherscanLogSource implementa ExplorerLogSource sobre la API de Etherscan.
type etherscanLogSource struct {
	cfg          ExplorerConfig
	contractAddr string
	eventTopic   string
	decoder      *invoiceLogDecoder
	client       *http.Client
	perPage      int
}

// NewExplorerLogSource construye la fuente de explorador para un contrato.
func NewExplorerLogSource(cfg ExplorerConfig, contractAddr string) (ExplorerLogSource, error) {
	decoder, err := newInvoiceLogDecoder()
	if err != nil {
		return nil, err
	}

	label := cfg.Label
	if label == "" {
		label = ProviderLabelFromRPCURL(cfg.BaseURL)
	}

	return &etherscanLogSource{
		cfg:          ExplorerConfig{BaseURL: strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/"), APIKey: cfg.APIKey, Label: label},
		contractAddr: strings.TrimSpace(contractAddr),
		eventTopic:   decoder.EventTopic(),
		decoder:      decoder,
		client:       &http.Client{Timeout: 30 * time.Second},
		perPage:      1000,
	}, nil
}

func (s *etherscanLogSource) Name() string { return s.cfg.Label }

func (s *etherscanLogSource) MaxResultsPerCall() int { return s.perPage }

// Probe hace una consulta pequeña y devuelve un mensaje con lo que encontró.
func (s *etherscanLogSource) Probe(ctx context.Context) (string, error) {
	latest, err := s.latestBlock(ctx)
	if err != nil {
		return "", fmt.Errorf("no se pudo leer el último bloque vía el explorador: %w", err)
	}

	from := uint64(0)
	if latest > 1000 {
		from = latest - 1000
	}

	logs, err := s.FetchLogs(ctx, from, latest, 1, 5)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s responde; %d evento(s) del contrato en los últimos 1.000 bloques", s.cfg.Label, len(logs)), nil
}

// FetchLogs consulta una página de eventos del contrato.
func (s *etherscanLogSource) FetchLogs(ctx context.Context, fromBlock, toBlock uint64, page, offset int) ([]domain.NotarizedBlockchainLog, error) {
	if page <= 0 {
		page = 1
	}
	if offset <= 0 {
		offset = s.perPage
	}

	params := url.Values{}
	params.Set("module", "logs")
	params.Set("action", "getLogs")
	params.Set("fromBlock", strconv.FormatUint(fromBlock, 10))
	params.Set("toBlock", strconv.FormatUint(toBlock, 10))
	params.Set("address", s.contractAddr)
	params.Set("topic0", s.eventTopic)
	params.Set("page", strconv.Itoa(page))
	params.Set("offset", strconv.Itoa(offset))
	if s.cfg.APIKey != "" {
		params.Set("apikey", s.cfg.APIKey)
	}

	endpoint := s.cfg.BaseURL + "?" + params.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("error consultando %s: %w", s.cfg.Label, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s respondió HTTP %d", s.cfg.Label, resp.StatusCode)
	}

	rawLogs, err := parseExplorerLogs(body)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", s.cfg.Label, err)
	}

	results := make([]domain.NotarizedBlockchainLog, 0, len(rawLogs))
	for _, raw := range rawLogs {
		entry := s.decoder.decode(raw.toTypesLog())
		if entry.TxHash == "" {
			entry.TxHash = raw.TransactionHash
		}
		if entry.BlockNumber == 0 {
			entry.BlockNumber = raw.blockNumberValue()
		}
		results = append(results, entry)
	}
	return results, nil
}

// latestBlock obtiene el último bloque de la cadena.
func (s *etherscanLogSource) latestBlock(ctx context.Context) (uint64, error) {
	params := url.Values{}
	params.Set("module", "proxy")
	params.Set("action", "eth_blockNumber")
	if s.cfg.APIKey != "" {
		params.Set("apikey", s.cfg.APIKey)
	}
	endpoint := s.cfg.BaseURL + "?" + params.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return 0, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return 0, err
	}

	var payload struct {
		Result string `json:"result"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return 0, err
	}
	payload.Result = strings.TrimSpace(payload.Result)
	if payload.Result == "" {
		return 0, fmt.Errorf("respuesta vacía del explorador")
	}
	return strconv.ParseUint(strings.TrimPrefix(payload.Result, "0x"), 16, 64)
}

// ---------------------------------------------------------------------------
// Decodificación de la respuesta del explorador
// ---------------------------------------------------------------------------

// explorerLog es la forma de un log en la API compatible con Etherscan.
type explorerLog struct {
	Address         string   `json:"address"`
	Topics          []string `json:"topics"`
	Data            string   `json:"data"`
	BlockNumber     string   `json:"blockNumber"`
	TransactionHash string   `json:"transactionHash"`
	TransactionIndex string  `json:"transactionIndex"`
	LogIndex        string   `json:"logIndex"`
	BlockHash       string   `json:"blockHash"`
	Removed         bool     `json:"removed"`
}

// blockNumberValue convierte el número de bloque hexadecimal.
func (l explorerLog) blockNumberValue() uint64 {
	v, err := strconv.ParseUint(strings.TrimPrefix(l.BlockNumber, "0x"), 16, 64)
	if err != nil {
		return 0
	}
	return v
}

// toTypesLog adapta el log del explorador al tipo de go-ethereum para poder
// reutilizar el mismo decodificador que usa el nodo RPC.
func (l explorerLog) toTypesLog() types.Log {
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

// parseExplorerLogs entiende las dos formas de respuesta habituales de estas
// APIs: result como array, o result como objeto con items (Blockscout nuevo).
func parseExplorerLogs(body []byte) ([]explorerLog, error) {
	var envelope struct {
		Status  string          `json:"status"`
		Message string          `json:"message"`
		Result  json.RawMessage `json:"result"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		return nil, fmt.Errorf("respuesta no es JSON válido")
	}

	result := strings.TrimSpace(string(envelope.Result))
	if result == "" || result == "null" {
		// Sin resultados no es un error: simplemente no hay eventos en el rango.
		if envelope.Status == "1" || strings.Contains(strings.ToLower(envelope.Message), "no records") {
			return []explorerLog{}, nil
		}
		return nil, fmt.Errorf("%s", firstNonEmpty(envelope.Message, "respuesta vacía del explorador"))
	}

	// result: [ {...}, {...} ]
	if strings.HasPrefix(result, "[") {
		var logs []explorerLog
		if err := json.Unmarshal(envelope.Result, &logs); err != nil {
			return nil, fmt.Errorf("no se pudieron leer los eventos: %w", err)
		}
		return logs, nil
	}

	// result: { "items": [...] } (Blockscout API nueva)
	var wrapped struct {
		Items []explorerLog `json:"items"`
	}
	if err := json.Unmarshal(envelope.Result, &wrapped); err == nil && len(wrapped.Items) > 0 {
		return wrapped.Items, nil
	}

	// Algunas APIs devuelven un mensaje de error dentro de result.
	if envelope.Status != "1" {
		return nil, fmt.Errorf("%s", firstNonEmpty(envelope.Message, "el explorador rechazó la consulta"))
	}
	return []explorerLog{}, nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}
