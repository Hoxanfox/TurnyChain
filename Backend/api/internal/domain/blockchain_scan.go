package domain

import (
	"time"

	"github.com/google/uuid"
)

// BlockchainScanRequest pide cargar las comandas notarizadas del contrato.
type BlockchainScanRequest struct {
	// Mode: "all" carga todo lo que hay en la dirección del contrato (el uso
	// normal); "range" acota a un rango de bloques concreto.
	Mode string `json:"mode,omitempty"`
	// FromBlock/ToBlock solo se usan con Mode = "range".
	FromBlock *uint64 `json:"from_block,omitempty"`
	ToBlock   *uint64 `json:"to_block,omitempty"`

	// CountOnly solo cuenta cuántas comandas hay, sin guardarlas.
	CountOnly bool `json:"count_only,omitempty"`
}

// BlockchainScanProgress es el estado de la carga de comandas desde Arbiscan.
type BlockchainScanProgress struct {
	Status string `json:"status"` // idle | running | paused | done | error
	Mode   string `json:"mode"`
	Source string `json:"source"`

	// TotalEvents es el total conocido (0 si todavía no se contó).
	TotalEvents int `json:"total_events"`
	// ProcessedEvents es cuántos eventos ya se leyeron.
	ProcessedEvents int `json:"processed_events"`
	// SavedInvoices es cuántas comandas quedaron en el cache local.
	SavedInvoices int `json:"saved_invoices"`
	// SkippedExisting son comandas que ya estaban en el cache (no se duplican).
	SkippedExisting int `json:"skipped_existing"`

	Page     int `json:"page"`
	PageSize int `json:"page_size"`
	// Requests es la cantidad de llamadas hechas a la API.
	Requests int `json:"requests"`
	Errors   int `json:"errors"`

	Percent float64 `json:"percent"`

	EventsPerSecond float64 `json:"events_per_second"`
	ETASeconds      int     `json:"eta_seconds"`
	ETAPretty       string  `json:"eta_pretty"`

	StartedAt *time.Time `json:"started_at,omitempty"`
	UpdatedAt time.Time  `json:"updated_at"`

	Message string `json:"message,omitempty"`
	// ErrorsDetail guarda el detalle de los últimos errores (acotado).
	ErrorsDetail []string `json:"errors_detail,omitempty"`
}

// Estados válidos de BlockchainScanProgress.Status.
const (
	ScanProgressIdle    = "idle"
	ScanProgressRunning = "running"
	ScanProgressPaused  = "paused"
	ScanProgressDone    = "done"
	ScanProgressError   = "error"
)

// Modos válidos de BlockchainScanRequest.Mode.
const (
	ScanModeAll   = "all"
	ScanModeRange = "range"
)

// ScanProgressEventType es el tipo de mensaje WebSocket del progreso de la carga.
const ScanProgressEventType = "BLOCKCHAIN_SCAN_PROGRESS"

// ContractTransaction es una transacción enviada al contrato inteligente.
// Cada notarización de comanda es una de estas transacciones.
type ContractTransaction struct {
	TxHash      string     `json:"tx_hash"`
	BlockNumber uint64     `json:"block_number"`
	From        string     `json:"from"`
	To          string     `json:"to"`
	Timestamp   *time.Time `json:"timestamp,omitempty"`
	// Failed indica que la transacción se revirtió (no llegó a emitir el evento).
	Failed bool `json:"failed"`
}

// ContractTransactionPage es una vista previa de las transacciones del contrato.
type ContractTransactionPage struct {
	Contract    string                `json:"contract"`
	Source      string                `json:"source"`
	Items       []ContractTransaction `json:"items"`
	Total       int                   `json:"total"`
	Truncated   bool                  `json:"truncated"`
	Seconds     float64               `json:"seconds"`
	RateLimited int                   `json:"rate_limit_per_sec"`
}

// ContractInvoicePreview es una comanda tal como aparece en la dirección del
// contrato, ya decodificada. Sirve para VER qué hay antes de restaurar.
type ContractInvoicePreview struct {
	TxHash       string     `json:"tx_hash"`
	BlockNumber  uint64     `json:"block_number"`
	OrderID      *uuid.UUID `json:"order_id,omitempty"`
	TableNumber  int        `json:"table_number"`
	WaiterName   string     `json:"waiter_name"`
	Total        float64    `json:"total"`
	Timestamp    *time.Time `json:"timestamp,omitempty"`
	Readable     bool       `json:"readable"`
	HashVerified bool       `json:"hash_verified"`
	Error        string     `json:"error,omitempty"`
}

// ContractEventsPage es una vista previa de las comandas notarizadas del contrato.
type ContractEventsPage struct {
	Contract  string                   `json:"contract"`
	Source    string                   `json:"source"`
	Items     []ContractInvoicePreview `json:"items"`
	Total     int                      `json:"total"`
	Truncated bool                     `json:"truncated"`
	Seconds   float64                  `json:"seconds"`
}
