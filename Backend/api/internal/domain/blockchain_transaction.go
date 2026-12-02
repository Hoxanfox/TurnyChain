package domain

import "time"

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
	Contract string               `json:"contract"`
	Source   string               `json:"source"`
	Items    []ContractTransaction `json:"items"`
	// Total es la cantidad conocida de transacciones (-1 si la API no la informa).
	Total     int    `json:"total"`
	Truncated bool   `json:"truncated"`
	Seconds   float64 `json:"seconds"`
}
