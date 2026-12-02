package domain

import "time"

// BlockchainProbeLimits describe el límite medido del nodo RPC para eth_getLogs.
// Los valores se descubren en tiempo de ejecución (nada está hardcodeado).
type BlockchainProbeLimits struct {
	// MaxBlockRange es la mayor cantidad de bloques que el RPC acepta por llamada.
	MaxBlockRange int `json:"max_block_range"`
	// MaxLogsPerCall es la mayor cantidad de logs observada en una llamada exitosa.
	// 0 = no determinado.
	MaxLogsPerCall int    `json:"max_logs_per_call"`
	Detail         string `json:"detail"`
}

// BlockchainActivityRegion describe un tramo de bloques donde se detectó actividad
// del contrato (comandas notarizadas).
type BlockchainActivityRegion struct {
	FromBlock uint64 `json:"from_block"`
	ToBlock   uint64 `json:"to_block"`
	Blocks    uint64 `json:"blocks"`

	SamplesTotal      int `json:"samples_total"`
	SamplesWithEvents int `json:"samples_with_events"`
	EventsFound       int `json:"events_found"`

	// EstimatedEvents es una extrapolación estadística, no un conteo exacto.
	EstimatedEvents int `json:"estimated_events"`
}

// BlockchainScanPlan estima el costo de barrer la región activa.
type BlockchainScanPlan struct {
	ActiveBlocks   uint64 `json:"active_blocks"`
	BlocksToScan   uint64 `json:"blocks_to_scan"`
	RPCCallsNeeded int    `json:"rpc_calls_needed"`
	Parallelism    int    `json:"parallelism"`

	ETASeconds int    `json:"eta_seconds"`
	ETAPretty  string `json:"eta_pretty"`

	EstimatedEvents   int    `json:"estimated_events"`
	EventsConfidence  string `json:"events_confidence"` // unknown | low | medium | high
	EstimatedBackupKB int    `json:"estimated_backup_kb"`

	Notes []string `json:"notes,omitempty"`
}

// BlockchainProbeResult es el informe de reconocimiento previo a la recuperación
// de comandas desde la blockchain. Se genera con ~una centena de llamadas al RPC,
// sin necesidad de barrer la cadena.
type BlockchainProbeResult struct {
	Network         string `json:"network"`
	Provider        string `json:"provider"`
	ContractAddress string `json:"contract_address"`
	ChainID         int64  `json:"chain_id"`
	LatestBlock     uint64 `json:"latest_block"`

	ScannedSamples int     `json:"scanned_samples"`
	RPCCallsUsed   int     `json:"rpc_calls_used"`
	ProbeSeconds   float64 `json:"probe_seconds"`

	Limits   BlockchainProbeLimits      `json:"limits"`
	Regions  []BlockchainActivityRegion `json:"regions"`
	Activity *BlockchainActivitySpan    `json:"activity,omitempty"`

	// Sources lista las fuentes disponibles para leer los eventos del contrato.
	Sources []string `json:"sources,omitempty"`
	// ExplorerMessage resume la comprobación de la API de explorador, si está
	// configurada. Con ella se leen todos los eventos del contrato sin depender
	// del límite de bloques del nodo RPC.
	ExplorerMessage string `json:"explorer_message,omitempty"`

	ScanPlan BlockchainScanPlan `json:"scan_plan"`
	ProbedAt time.Time          `json:"probed_at"`
}

// BlockchainActivitySpan resume el tramo de bloques con actividad.
type BlockchainActivitySpan struct {
	FromBlock uint64 `json:"from_block"`
	ToBlock   uint64 `json:"to_block"`
	Blocks    uint64 `json:"blocks"`
	// MarginBlocks es la incertidumbre de los bordes derivada del muestreo.
	MarginBlocks uint64 `json:"margin_blocks"`
}
