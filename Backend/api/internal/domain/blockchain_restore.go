package domain

import "time"

// BlockchainRestoreRequest pide restaurar comandas del cache a la BD local.
type BlockchainRestoreRequest struct {
	// Mode: "missing_only" (solo crea lo que falta) o "deep_repair"
	// (además reconstruye los ítems de órdenes que quedaron incompletas).
	Mode string `json:"mode,omitempty"`
	// DryRun calcula el resultado sin escribir nada.
	DryRun bool `json:"dry_run,omitempty"`
	// TxHashes acota la restauración a comandas concretas (selección del usuario).
	TxHashes []string `json:"tx_hashes,omitempty"`
	// Limit acota cuántas comandas se procesan como máximo.
	Limit int `json:"limit,omitempty"`
}

// BlockchainRestoreResult resume la restauración.
type BlockchainRestoreResult struct {
	DryRun bool   `json:"dry_run"`
	Mode   string `json:"mode"`

	Processed      int `json:"processed"`
	OrdersCreated  int `json:"orders_created"`
	OrdersRepaired int `json:"orders_repaired"`
	OrdersSkipped  int `json:"orders_skipped"`
	ItemsRestored  int `json:"items_restored"`

	Unreadable  int `json:"unreadable"`
	HashInvalid int `json:"hash_invalid"`
	Failed      int `json:"failed"`

	Warnings []string `json:"warnings,omitempty"`

	StartedAt  time.Time `json:"started_at"`
	FinishedAt time.Time `json:"finished_at"`
	Seconds    float64   `json:"seconds"`
}

// Modos válidos de BlockchainRestoreRequest.Mode.
const (
	RestoreModeMissingOnly = "missing_only"
	RestoreModeDeepRepair  = "deep_repair"
)

// Mesas virtuales del esquema que identifican el tipo de orden.
const (
	VirtualTableTakeout  = 9999
	VirtualTableDelivery = 9998
)
