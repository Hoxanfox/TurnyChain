package service

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

// SingleReceiptReader obtiene la comanda notarizada de una transacción concreta.
// Es el respaldo cuando no se pueden leer los receipts en lote.
type SingleReceiptReader interface {
	FetchNotarizedInvoiceByTxHash(txHash string) (*domain.NotarizedBlockchainLog, error)
}

// ContractTransactionReader accede a las TRANSACCIONES del contrato inteligente
// y extrae las comandas notarizadas que contienen.
//
// Es el camino correcto para recuperar las comandas: cada notarización es una
// transacción hacia el contrato, y listar transacciones de una dirección es una
// operación directa. Nada de barrer la cadena de bloques.
type ContractTransactionReader interface {
	Name() string
	// Probe comprueba desde dónde se pueden leer las transacciones del contrato.
	Probe(ctx context.Context) (string, error)
	// StreamInvoices enumera las transacciones del contrato y entrega las comandas
	// ya decodificadas por tandas (para no acumular nada en memoria).
	// Devuelve la cantidad de transacciones leídas y de comandas encontradas.
	StreamInvoices(ctx context.Context, onBatch func([]domain.NotarizedBlockchainLog) error) (int, int, error)
	// ListTransactions devuelve las primeras transacciones del contrato (vista previa).
	ListTransactions(ctx context.Context, limit int) ([]domain.ContractTransaction, error)
}

// Constantes de operación del lector de transacciones.
const (
	// txListPageSize es la cantidad de transacciones que se piden por página.
	txListPageSize = 1000
	// receiptBatchSize es la cantidad de receipts que se piden por llamada.
	receiptBatchSize = 500
	// contractTxSource* son los backends posibles.
	contractTxSourceAlchemy   = "alchemy"
	contractTxSourceExplorer  = "explorer"
	contractTxSourceNone      = "none"
)

type contractTransactionReader struct {
	rpc          *jsonRPCClient
	explorerCfg  ExplorerConfig
	contractAddr string
	decoder      *invoiceLogDecoder
	fallback     SingleReceiptReader
	http         *http.Client

	// backend detectado en el Probe (se cachea para no volver a probar).
	backend string
}

// NewContractTransactionReader ensambla el lector de transacciones del contrato.
func NewContractTransactionReader(rpcURL string, explorerCfg ExplorerConfig, contractAddr string, fallback SingleReceiptReader) (ContractTransactionReader, error) {
	decoder, err := newInvoiceLogDecoder()
	if err != nil {
		return nil, err
	}

	label := explorerCfg.Label
	if label == "" {
		label = ProviderLabelFromRPCURL(explorerCfg.BaseURL)
	}

	return &contractTransactionReader{
		rpc:          newJSONRPCClient(rpcURL),
		explorerCfg:  ExplorerConfig{BaseURL: strings.TrimRight(strings.TrimSpace(explorerCfg.BaseURL), "/"), APIKey: explorerCfg.APIKey, Label: label},
		contractAddr: strings.TrimSpace(contractAddr),
		decoder:      decoder,
		fallback:     fallback,
		http:         &http.Client{Timeout: 30 * time.Second},
	}, nil
}

func (s *contractTransactionReader) Name() string {
	switch s.backend {
	case contractTxSourceAlchemy:
		return "alchemy_getAssetTransfers"
	case contractTxSourceExplorer:
		return s.explorerCfg.Label + " (txlist)"
	default:
		return "transacciones del contrato"
	}
}

// Probe detecta qué backend puede listar las transacciones del contrato.
func (s *contractTransactionReader) Probe(ctx context.Context) (string, error) {
	s.backend = contractTxSourceNone

	// 1) Alchemy: sin límite de bloques y paginado por pageKey.
	if s.rpc.Available() {
		if n, err := s.alchemyList(ctx, 0, "latest", "", 1, nil); err == nil {
			s.backend = contractTxSourceAlchemy
			return fmt.Sprintf("Alchemy devuelve las transacciones del contrato (%d en la primera página)", n), nil
		}
	}

	// 2) Explorador (Arbiscan/Blockscout): module=account&action=txlist.
	if s.explorerCfg.BaseURL != "" {
		if n, err := s.explorerList(ctx, 1, 1, nil); err == nil {
			s.backend = contractTxSourceExplorer
			return fmt.Sprintf("%s lista las transacciones del contrato (%d en la primera página)", s.explorerCfg.Label, n), nil
		}
	}

	return "", fmt.Errorf("ningún backend pudo listar las transacciones del contrato (prueba BLOCKCHAIN_EXPLORER_API_URL o un RPC de Alchemy)")
}

// ListTransactions devuelve hasta `limit` transacciones del contrato.
func (s *contractTransactionReader) ListTransactions(ctx context.Context, limit int) ([]domain.ContractTransaction, error) {
	if limit <= 0 {
		limit = 50
	}
	if err := s.ensureBackend(ctx); err != nil {
		return nil, err
	}

	out := make([]domain.ContractTransaction, 0, limit)
	collect := func(batch []domain.ContractTransaction) error {
		for _, tx := range batch {
			if len(out) >= limit {
				return nil
			}
			out = append(out, tx)
		}
		return nil
	}

	switch s.backend {
	case contractTxSourceAlchemy:
		_, err := s.alchemyWalk(ctx, 0, "latest", collect)
		return out, err
	default:
		_, err := s.explorerWalk(ctx, collect)
		return out, err
	}
}

// StreamInvoices recorre TODAS las transacciones del contrato y entrega las
// comandas que contienen, por tandas.
func (s *contractTransactionReader) StreamInvoices(ctx context.Context, onBatch func([]domain.NotarizedBlockchainLog) error) (int, int, error) {
	if err := s.ensureBackend(ctx); err != nil {
		return 0, 0, err
	}

	txRead := 0
	invoicesFound := 0
	pending := make([]string, 0, receiptBatchSize)

	flush := func() error {
		if len(pending) == 0 {
			return nil
		}
		logs, err := s.decodeReceipts(ctx, pending)
		if err != nil {
			return err
		}
		invoicesFound += len(logs)
		if len(logs) > 0 && onBatch != nil {
			if err := onBatch(logs); err != nil {
				return err
			}
		}
		pending = pending[:0]
		return nil
	}

	collect := func(batch []domain.ContractTransaction) error {
		for _, tx := range batch {
			if tx.Failed {
				continue
			}
			txRead++
			pending = append(pending, tx.TxHash)
			if len(pending) >= receiptBatchSize {
				if err := flush(); err != nil {
					return err
				}
			}
		}
		return nil
	}

	var walkErr error
	switch s.backend {
	case contractTxSourceAlchemy:
		_, walkErr = s.alchemyWalk(ctx, 0, "latest", collect)
	default:
		_, walkErr = s.explorerWalk(ctx, collect)
	}
	if walkErr != nil {
		return txRead, invoicesFound, walkErr
	}

	if err := flush(); err != nil {
		return txRead, invoicesFound, err
	}

	return txRead, invoicesFound, nil
}

// ensureBackend detecta el backend si todavía no se hizo.
func (s *contractTransactionReader) ensureBackend(ctx context.Context) error {
	if s.backend != contractTxSourceNone {
		return nil
	}
	_, err := s.Probe(ctx)
	if err != nil {
		return err
	}
	if s.backend == contractTxSourceNone {
		return fmt.Errorf("no hay backend disponible para leer las transacciones del contrato")
	}
	return nil
}

// ---------------------------------------------------------------------------
// Backend Alchemy: alchemy_getAssetTransfers
// ---------------------------------------------------------------------------

type alchemyTransfer struct {
	BlockNum        string `json:"blockNum"`
	Hash            string `json:"hash"`
	From            string `json:"from"`
	To              string `json:"to"`
	Failed          bool   `json:"failed"`
	BlockTimestamp  string `json:"blockTimestamp"`
}

type alchemyTransferPage struct {
	Transfers []alchemyTransfer `json:"transfers"`
	PageKey   string            `json:"pageKey"`
}

// alchemyList devuelve una página de transacciones hacia el contrato.
func (s *contractTransactionReader) alchemyList(ctx context.Context, fromBlock uint64, toBlock string, pageKey string, maxCount int, out *[]domain.ContractTransaction) (int, error) {
	filter := map[string]interface{}{
		"fromBlock":     fmt.Sprintf("0x%x", fromBlock),
		"toBlock":       toBlock,
		"toAddress":     s.contractAddr,
		"category":      []string{"external"},
		"order":         "asc",
		"withMetadata":  true,
		"maxCount":      fmt.Sprintf("0x%x", maxCount),
	}
	if pageKey != "" {
		filter["pageKey"] = pageKey
	}

	var page alchemyTransferPage
	if err := s.rpc.call(ctx, "alchemy_getAssetTransfers", &page, filter); err != nil {
		return 0, err
	}

	if out != nil {
		for _, t := range page.Transfers {
			*out = append(*out, t.toContractTransaction())
		}
	}
	return len(page.Transfers), nil
}

// alchemyWalk recorre todas las transacciones del contrato página por página.
func (s *contractTransactionReader) alchemyWalk(ctx context.Context, fromBlock uint64, toBlock string, onBatch func([]domain.ContractTransaction) error) (int, error) {
	pageKey := ""
	total := 0

	for {
		if ctx.Err() != nil {
			return total, ctx.Err()
		}

		filter := map[string]interface{}{
			"fromBlock":    fmt.Sprintf("0x%x", fromBlock),
			"toBlock":      toBlock,
			"toAddress":    s.contractAddr,
			"category":     []string{"external"},
			"order":        "asc",
			"withMetadata": true,
			"maxCount":     fmt.Sprintf("0x%x", txListPageSize),
		}
		if pageKey != "" {
			filter["pageKey"] = pageKey
		}

		var page alchemyTransferPage
		if err := s.rpc.call(ctx, "alchemy_getAssetTransfers", &page, filter); err != nil {
			return total, err
		}

		batch := make([]domain.ContractTransaction, 0, len(page.Transfers))
		for _, t := range page.Transfers {
			batch = append(batch, t.toContractTransaction())
		}
		if len(batch) > 0 && onBatch != nil {
			if err := onBatch(batch); err != nil {
				return total, err
			}
		}
		total += len(batch)

		if page.PageKey == "" || len(page.Transfers) == 0 {
			return total, nil
		}
		pageKey = page.PageKey
	}
}

func (t alchemyTransfer) toContractTransaction() domain.ContractTransaction {
	tx := domain.ContractTransaction{
		TxHash: t.Hash,
		From:   t.From,
		To:     t.To,
		Failed: t.Failed,
	}
	if n, err := strconv.ParseUint(strings.TrimPrefix(t.BlockNum, "0x"), 16, 64); err == nil {
		tx.BlockNumber = n
	}
	if ts := parseExplorerTime(t.BlockTimestamp); ts != nil {
		tx.Timestamp = ts
	}
	return tx
}

// ---------------------------------------------------------------------------
// Backend explorador: module=account&action=txlist
// ---------------------------------------------------------------------------

type explorerTx struct {
	Hash            string `json:"hash"`
	BlockNumber     string `json:"blockNumber"`
	TimeStamp       string `json:"timeStamp"`
	From            string `json:"from"`
	To              string `json:"to"`
	IsError         string `json:"isError"`
	TxReceiptStatus string `json:"txreceipt_status"`
}

// explorerList devuelve una página de transacciones del contrato.
func (s *contractTransactionReader) explorerList(ctx context.Context, page, offset int, out *[]domain.ContractTransaction) (int, error) {
	params := url.Values{}
	params.Set("module", "account")
	params.Set("action", "txlist")
	params.Set("address", s.contractAddr)
	params.Set("startblock", "0")
	params.Set("endblock", "99999999")
	params.Set("page", strconv.Itoa(page))
	params.Set("offset", strconv.Itoa(offset))
	params.Set("sort", "asc")
	if s.explorerCfg.APIKey != "" {
		params.Set("apikey", s.explorerCfg.APIKey)
	}

	endpoint := s.explorerCfg.BaseURL + "?" + params.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return 0, err
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if err != nil {
		return 0, err
	}
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("%s respondió HTTP %d", s.explorerCfg.Label, resp.StatusCode)
	}

	txs, err := parseExplorerTransactions(body)
	if err != nil {
		return 0, err
	}

	if out != nil {
		for _, t := range txs {
			*out = append(*out, t.toContractTransaction())
		}
	}
	return len(txs), nil
}

// explorerWalk recorre todas las transacciones del contrato página por página.
func (s *contractTransactionReader) explorerWalk(ctx context.Context, onBatch func([]domain.ContractTransaction) error) (int, error) {
	total := 0
	for page := 1; ; page++ {
		if ctx.Err() != nil {
			return total, ctx.Err()
		}

		batch := make([]domain.ContractTransaction, 0, txListPageSize)
		n, err := s.explorerList(ctx, page, txListPageSize, &batch)
		if err != nil {
			return total, err
		}
		if n == 0 {
			return total, nil
		}
		if onBatch != nil {
			if err := onBatch(batch); err != nil {
				return total, err
			}
		}
		total += n
		if n < txListPageSize {
			return total, nil
		}
	}
}

func (t explorerTx) toContractTransaction() domain.ContractTransaction {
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
	if ts := parseExplorerTime(t.TimeStamp); ts != nil {
		tx.Timestamp = ts
	}
	return tx
}

// parseExplorerTransactions entiende la respuesta de module=account&action=txlist.
func parseExplorerTransactions(body []byte) ([]explorerTx, error) {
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
		return []explorerTx{}, nil
	}
	if strings.HasPrefix(result, "[") {
		var txs []explorerTx
		if err := json.Unmarshal(envelope.Result, &txs); err != nil {
			return nil, err
		}
		return txs, nil
	}
	if envelope.Status != "1" {
		return nil, fmt.Errorf("%s", firstNonEmpty(envelope.Message, "el explorador rechazó la consulta"))
	}
	return []explorerTx{}, nil
}

// parseExplorerTime interpreta los timestamps (hex o unix) de las APIs.
func parseExplorerTime(raw string) *time.Time {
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

// ---------------------------------------------------------------------------
// Lectura de receipts (en lote, con respaldo individual)
// ---------------------------------------------------------------------------

// decodeReceipts obtiene las comandas de varias transacciones.
//
// Primero intenta alchemy_getTransactionReceipts (muchas transacciones por
// llamada); si el nodo no lo soporta, cae en la lectura individual.
func (s *contractTransactionReader) decodeReceipts(ctx context.Context, txHashes []string) ([]domain.NotarizedBlockchainLog, error) {
	if len(txHashes) == 0 {
		return []domain.NotarizedBlockchainLog{}, nil
	}

	if s.rpc.Available() {
		if logs, err := s.alchemyReceipts(ctx, txHashes); err == nil {
			return logs, nil
		}
	}

	if s.fallback == nil {
		return nil, fmt.Errorf("no se pudieron leer los receipts de %d transacción(es)", len(txHashes))
	}

	out := make([]domain.NotarizedBlockchainLog, 0, len(txHashes))
	for _, hash := range txHashes {
		if ctx.Err() != nil {
			return out, ctx.Err()
		}
		entry, err := s.fallback.FetchNotarizedInvoiceByTxHash(hash)
		if err != nil || entry == nil {
			continue
		}
		out = append(out, *entry)
	}
	return out, nil
}

// alchemyReceipts decodifica varias transacciones en una sola llamada.
func (s *contractTransactionReader) alchemyReceipts(ctx context.Context, txHashes []string) ([]domain.NotarizedBlockchainLog, error) {
	var payload struct {
		Receipts []struct {
			TransactionHash string        `json:"transactionHash"`
			Logs            []explorerLog `json:"logs"`
			Status          string        `json:"status"`
		} `json:"receipts"`
	}

	err := s.rpc.call(ctx, "alchemy_getTransactionReceipts", &payload, map[string]interface{}{
		"transactionHashes": txHashes,
	})
	if err != nil {
		return nil, err
	}

	out := make([]domain.NotarizedBlockchainLog, 0, len(payload.Receipts))
	for _, receipt := range payload.Receipts {
		if receipt.Status == "0x0" {
			continue // transacción revertida
		}
		for _, lg := range receipt.Logs {
			if !strings.EqualFold(lg.Address, s.contractAddr) {
				continue
			}
			entry := s.decoder.decode(lg.toTypesLog())
			if entry.TxHash == "" {
				entry.TxHash = receipt.TransactionHash
			}
			out = append(out, entry)
			break // una notarización por transacción
		}
	}
	return out, nil
}
