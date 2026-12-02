package domain

import "time"

// BlockchainScanRequest pide un barrido de la cadena para poblar el cache de
// comandas notarizadas.
type BlockchainScanRequest struct {
	// Mode: "all" descubre automáticamente la ventana de actividad del contrato
	// (sin números hardcodeados); "range" usa los bloques indicados.
	Mode string `json:"mode,omitempty"`
	// FromBlock/ToBlock solo se usan con Mode = "range".
	FromBlock *uint64 `json:"from_block,omitempty"`
	ToBlock   *uint64 `json:"to_block,omitempty"`

	// Source: "auto" usa la API de explorador si está disponible (rápido y
	// completo: no tiene el límite de bloques del RPC) y si no, ventanas de RPC.
	// "explorer" y "rpc" fuerzan una fuente concreta.
	Source string `json:"source,omitempty"`

	// Window: bloques por ventana de llamada (0 = límite medido del RPC).
	Window int `json:"window,omitempty"`
	// Parallelism: consultas simultáneas (0 = valor por defecto).
	Parallelism int `json:"parallelism,omitempty"`

	// Resume continúa desde el cursor guardado si el rango coincide con el
	// barrido anterior; si no, arranca desde cero.
	Resume bool `json:"resume,omitempty"`
}

// BlockchainScanProviderStat resume el uso de un proveedor RPC durante el barrido.
type BlockchainScanProviderStat struct {
	Provider  string `json:"provider"`
	Calls     int    `json:"calls"`
	Errors    int    `json:"errors"`
	LastError string `json:"last_error,omitempty"`
	Healthy   bool   `json:"healthy"`
}

// BlockchainScanProgress es el estado público del barrido de la cadena.
type BlockchainScanProgress struct {
	Status string `json:"status"` // idle | running | paused | cancelling | done | error
	Mode   string `json:"mode"`
	// Source indica con qué se está leyendo: "explorer" (API de explorador) o
	// "rpc" (ventanas de bloques sobre el nodo).
	Source string `json:"source,omitempty"`

	FromBlock        uint64  `json:"from_block"`
	ToBlock          uint64  `json:"to_block"`
	TotalBlocks      uint64  `json:"total_blocks"`
	ScannedBlocks    uint64  `json:"scanned_blocks"`
	LastScannedBlock uint64  `json:"last_scanned_block"`
	Percent          float64 `json:"percent"`

	LogsFound     int `json:"logs_found"`
	SavedInvoices int `json:"saved_invoices"`
	Errors        int `json:"errors"`
	RPCCalls      int `json:"rpc_calls"`

	// TotalTx / ProcessedTx describen el avance cuando se leen las transacciones
	// del contrato (no hay bloques que recorrer).
	TotalTx     int `json:"total_tx,omitempty"`
	ProcessedTx int `json:"processed_tx,omitempty"`

	WindowsTotal int `json:"windows_total"`
	WindowsDone  int `json:"windows_done"`
	Step         int `json:"step"`

	BlocksPerSecond float64 `json:"blocks_per_second"`
	ETASeconds      int     `json:"eta_seconds"`
	ETAPretty       string  `json:"eta_pretty"`

	StartedAt *time.Time `json:"started_at,omitempty"`
	UpdatedAt time.Time  `json:"updated_at"`

	Providers    []BlockchainScanProviderStat `json:"providers,omitempty"`
	FailedRanges []string                     `json:"failed_ranges,omitempty"`
	Message      string                       `json:"message,omitempty"`
}

// Estados válidos de BlockchainScanProgress.Status.
const (
	ScanProgressIdle       = "idle"
	ScanProgressRunning    = "running"
	ScanProgressPaused     = "paused"
	ScanProgressCancelling = "cancelling"
	ScanProgressDone       = "done"
	ScanProgressError      = "error"
)

// Modos válidos de BlockchainScanRequest.Mode.
const (
	ScanModeAll   = "all"
	ScanModeRange = "range"
)

// Fuentes válidas de BlockchainScanRequest.Source.
const (
	// ScanSourceAuto usa la mejor fuente disponible (transacciones del contrato
	// si se pueden leer, luego explorador, luego ventanas de bloques por RPC).
	ScanSourceAuto = "auto"
	// ScanSourceTransactions lista las transacciones hechas al contrato: es el
	// camino directo y no depende de barrer bloques.
	ScanSourceTransactions = "transactions"
	// ScanSourceExplorer lee los eventos vía API de explorador.
	ScanSourceExplorer = "explorer"
	// ScanSourceRPC recorre ventanas de bloques sobre el nodo RPC.
	ScanSourceRPC = "rpc"
)

// ScanProgressEventType es el tipo de mensaje WebSocket del progreso del barrido.
const ScanProgressEventType = "BLOCKCHAIN_SCAN_PROGRESS"
