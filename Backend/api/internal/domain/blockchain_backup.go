package domain

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

// ---------------------------------------------------------------------------
// "Backup vivo": comandas notarizadas cacheadas localmente
// ---------------------------------------------------------------------------

// BlockchainInvoiceRecord es una comanda notarizada descubierta en la blockchain
// y cacheada en la BD local. Es la fuente desde la que se reconstruyen las órdenes
// sin tener que volver a escanear la cadena.
//
// OrderID puede ser nulo: cuando la factura no se pudo desencriptar no sabemos a
// qué orden corresponde, pero igual guardamos el registro para mostrarlo y poder
// reintentarlo más adelante con otra clave.
type BlockchainInvoiceRecord struct {
	TxHash       string     `json:"tx_hash"`
	OrderID      *uuid.UUID `json:"order_id,omitempty"`
	BlockNumber  uint64     `json:"block_number"`
	BlockHash    *string    `json:"block_hash,omitempty"`
	BlockTime    *time.Time `json:"block_time,omitempty"`
	InvoiceJSON  json.RawMessage `json:"invoice_json,omitempty"`
	HashVerified bool       `json:"hash_verified"`
	DecryptError *string    `json:"decrypt_error,omitempty"`
	// EncryptedRaw conserva el payload cifrado original para poder reintentar el
	// descifrado con otra clave. Nunca se expone en respuestas HTTP.
	EncryptedRaw *string   `json:"-"`
	Total        float64   `json:"total"`
	TableNumber  int       `json:"table_number"`
	WaiterName   string    `json:"waiter_name"`
	Source       string    `json:"source"` // scan | receipt | import
	DiscoveredAt time.Time `json:"discovered_at"`
}

// Readable indica si la factura se pudo leer y desencriptar.
func (r *BlockchainInvoiceRecord) Readable() bool {
	return r != nil && r.DecryptError == nil && len(r.InvoiceJSON) > 0
}

// BlockchainInvoiceSummary es la fila de un listado: sin el payload completo.
type BlockchainInvoiceSummary struct {
	TxHash       string     `json:"tx_hash"`
	OrderID      *uuid.UUID `json:"order_id,omitempty"`
	BlockNumber  uint64     `json:"block_number"`
	BlockTime    *time.Time `json:"block_time,omitempty"`
	Total        float64    `json:"total"`
	TableNumber  int        `json:"table_number"`
	WaiterName   string     `json:"waiter_name"`
	HashVerified bool       `json:"hash_verified"`
	DecryptError *string    `json:"decrypt_error,omitempty"`
	Source       string     `json:"source"`
	DiscoveredAt time.Time  `json:"discovered_at"`
	ExistsInDB   bool       `json:"exists_in_db"`
}

// BlockchainInvoiceFilter acota el listado del cache de comandas.
type BlockchainInvoiceFilter struct {
	// Status: all | missing | existing | error | unverified
	Status   string `json:"status"`
	Query    string `json:"query"`
	Page     int    `json:"page"`
	PageSize int    `json:"page_size"`
}

// BlockchainInvoicePage es una página del listado del cache.
type BlockchainInvoicePage struct {
	Items      []BlockchainInvoiceSummary `json:"items"`
	Total      int                        `json:"total"`
	Page       int                        `json:"page"`
	PageSize   int                        `json:"page_size"`
	TotalPages int                        `json:"total_pages"`
}

// BlockchainBackupStatus resume el estado del respaldo/restauración de comandas.
type BlockchainBackupStatus struct {
	CachedInvoices   int `json:"cached_invoices"`
	ReadableInvoices int `json:"readable_invoices"`
	VerifiedInvoices int `json:"verified_invoices"`
	DecryptErrors    int `json:"decrypt_errors"`
	ExistingInDB     int `json:"existing_in_db"`
	MissingInDB      int `json:"missing_in_db"`

	FirstBlock       *uint64    `json:"first_block,omitempty"`
	LastBlock        *uint64    `json:"last_block,omitempty"`
	LastDiscoveredAt *time.Time `json:"last_discovered_at,omitempty"`

	// Scan es el cursor del escaneo en curso (si lo hay).
	Scan *BlockchainScanState `json:"scan,omitempty"`
}

// BlockchainScanState es el cursor del escaneo de la cadena: permite pausar,
// apagar el backend y reanudar sin perder el avance.
type BlockchainScanState struct {
	ID               string     `json:"id"`
	ChainID          *int64     `json:"chain_id,omitempty"`
	ContractAddress  *string    `json:"contract_address,omitempty"`
	FromBlock        *uint64    `json:"from_block,omitempty"`
	ToBlock          *uint64    `json:"to_block,omitempty"`
	LastScannedBlock *uint64    `json:"last_scanned_block,omitempty"`
	Status           string     `json:"status"` // idle | running | paused | error
	LogsFound        int        `json:"logs_found"`
	Errors           int        `json:"errors"`
	StartedAt        *time.Time `json:"started_at,omitempty"`
	UpdatedAt        time.Time  `json:"updated_at"`
}

// ScanStateIdle es el identificador del cursor por defecto.
const ScanStateIdle = "default"

// Estados válidos de BlockchainScanState.Status.
const (
	ScanStatusIdle    = "idle"
	ScanStatusRunning = "running"
	ScanStatusPaused  = "paused"
	ScanStatusError   = "error"
)

// Fuentes válidas de BlockchainInvoiceRecord.Source.
const (
	InvoiceSourceScan    = "scan"
	InvoiceSourceReceipt = "receipt"
	InvoiceSourceImport  = "import"
)
