package domain

import "time"

// BlockchainProbeResult resume la comprobación de la conexión con la API de
// Etherscan/Arbiscan y lo que hay en la dirección del contrato.
//
// Con la API key y la dirección del contrato alcanza: no se recorre la cadena
// de bloques. El total exacto de comandas se ve al hacer la carga (el paso 2),
// que es quien recorre todas las ventanas del contrato.
type BlockchainProbeResult struct {
	Network         string `json:"network"`
	Provider        string `json:"provider"`
	ContractAddress string `json:"contract_address"`
	ChainID         int64  `json:"chain_id"`

	// Configured indica si hay API key configurada.
	Configured bool `json:"configured"`
	// APIURL es el endpoint que se está usando (sin la API key).
	APIURL string `json:"api_url"`
	// APIMessage es el resultado de la comprobación contra la API.
	APIMessage string `json:"api_message"`

	// Límites del plan y de la API.
	RateLimitPerSec int `json:"rate_limit_per_sec"`
	PageSize        int `json:"page_size"`

	// SampleEvents es la cantidad de eventos (notarizaciones) encontrados en la
	// muestra rápida del diagnóstico.
	SampleEvents int `json:"sample_events"`
	// SampleTruncated indica que la muestra se llenó: hay más comandas que las
	// mostradas. El total exacto se obtiene en la carga.
	SampleTruncated bool `json:"sample_truncated"`
	// TotalTx es la cantidad de transacciones enviadas al contrato.
	TotalTx int `json:"total_tx"`

	ProbeSeconds float64   `json:"probe_seconds"`
	Notes        []string  `json:"notes,omitempty"`
	ProbedAt     time.Time `json:"probed_at"`
}
