package domain

import "time"

// BlockchainProbeResult resume la comprobación de la conexión con Arbiscan y lo
// que hay en la dirección del contrato.
//
// Con la API key de Arbiscan y la dirección del contrato alcanza: no se recorre
// la cadena de bloques.
type BlockchainProbeResult struct {
	Network         string `json:"network"`
	Provider        string `json:"provider"`
	ContractAddress string `json:"contract_address"`
	ChainID         int64  `json:"chain_id"`

	// Configured indica si hay API key de Arbiscan configurada.
	Configured bool `json:"configured"`
	// APIMessage es el resultado de la comprobación contra Arbiscan.
	APIMessage string `json:"api_message"`

	// Límites del plan y de la API.
	RateLimitPerSec int `json:"rate_limit_per_sec"`
	PageSize        int `json:"page_size"`

	// TotalEvents es la cantidad de eventos (notarizaciones) del contrato.
	TotalEvents int `json:"total_events"`
	// TotalTx es la cantidad de transacciones enviadas al contrato.
	TotalTx int `json:"total_tx"`
	// EstimatedCalls son las llamadas a la API para leerlo todo.
	EstimatedCalls int `json:"estimated_calls"`

	ETASeconds   int    `json:"eta_seconds"`
	ETAPretty    string `json:"eta_pretty"`
	ProbeSeconds float64 `json:"probe_seconds"`

	Notes    []string  `json:"notes,omitempty"`
	ProbedAt time.Time `json:"probed_at"`
}
