// =================================================================
// ARCHIVO: /internal/domain/blockchain_invoice.go
// Estructuras optimizadas para enviar a blockchain
// =================================================================
package domain

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

// BlockchainInvoice representa una factura optimizada para blockchain
// Solo contiene la información esencial para certificar la transacción
type BlockchainInvoice struct {
	OrderID     uuid.UUID        `json:"order_id"`
	WaiterID    uuid.UUID        `json:"waiter_id"`
	WaiterName  string           `json:"waiter_name"`
	CashierID   *uuid.UUID       `json:"cashier_id,omitempty"`
	TableNumber int              `json:"table_number"`
	Total       float64          `json:"total"`
	Items       []BlockchainItem `json:"items"`
	Timestamp   time.Time        `json:"timestamp"`
	Hash        string           `json:"hash"` // Hash para verificación de integridad
}

// BlockchainItem representa un item de menú optimizado para blockchain
// Solo IDs y datos esenciales, no objetos completos
type BlockchainItem struct {
	MenuItemID                uuid.UUID   `json:"menu_item_id"`
	MenuItemName              string      `json:"menu_item_name"`
	Quantity                  int         `json:"quantity"`
	PriceAtOrder              float64     `json:"price_at_order"`
	ActiveIngredientsIDs      []uuid.UUID `json:"active_ingredients_ids,omitempty"`      // Ingredientes que SÍ lleva
	SelectedAccompanimentsIDs []uuid.UUID `json:"selected_accompaniments_ids,omitempty"` // Acompañamientos que SÍ lleva
	Notes                     *string     `json:"notes,omitempty"`
}

// CreateBlockchainInvoice convierte una Order completa en una BlockchainInvoice optimizada
func CreateBlockchainInvoice(order *Order) *BlockchainInvoice {
	// Convertir items
	items := make([]BlockchainItem, len(order.Items))
	for i, item := range order.Items {
		// Extraer solo IDs de ingredientes activos (los que SÍ lleva)
		activeIngredientsIDs := make([]uuid.UUID, 0)
		for _, ing := range item.Customizations.ActiveIngredients {
			activeIngredientsIDs = append(activeIngredientsIDs, ing.ID)
		}

		// Extraer solo IDs de acompañantes seleccionados (los que SÍ lleva)
		selectedAccompanimentsIDs := make([]uuid.UUID, 0)
		for _, acc := range item.Customizations.SelectedAccompaniments {
			selectedAccompanimentsIDs = append(selectedAccompanimentsIDs, acc.ID)
		}

		items[i] = BlockchainItem{
			MenuItemID:                item.MenuItemID,
			MenuItemName:              item.MenuItemName,
			Quantity:                  item.Quantity,
			PriceAtOrder:              item.PriceAtOrder,
			ActiveIngredientsIDs:      activeIngredientsIDs,
			SelectedAccompanimentsIDs: selectedAccompanimentsIDs,
			Notes:                     item.Notes,
		}
	}

	invoice := &BlockchainInvoice{
		OrderID:     order.ID,
		WaiterID:    order.WaiterID,
		WaiterName:  order.WaiterName,
		CashierID:   order.CashierID,
		TableNumber: order.TableNumber,
		Total:       order.Total,
		Items:       items,
		Timestamp:   order.UpdatedAt,
	}

	// Calcular hash para integridad
	invoice.Hash = invoice.CalculateHash()

	return invoice
}

// CalculateHash genera un hash SHA256 de la factura para verificación de integridad
func (bi *BlockchainInvoice) CalculateHash() string {
	// Crear una copia temporal sin el hash para calcular
	temp := *bi
	temp.Hash = ""

	// Serializar a JSON
	data, _ := json.Marshal(temp)

	// Calcular hash
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}

// VerifyHash verifica si el hash de la factura es válido
func (bi *BlockchainInvoice) VerifyHash() bool {
	currentHash := bi.Hash
	calculatedHash := bi.CalculateHash()
	return currentHash == calculatedHash
}

// BlockchainWalletStatus describe el estado de conexión y saldo de gas de la wallet del backend.
type BlockchainWalletStatus struct {
	Configured            bool    `json:"configured"`
	Connected             bool    `json:"connected"`
	WalletAddress         string  `json:"wallet_address,omitempty"`
	ContractAddress       string  `json:"contract_address,omitempty"`
	ChainID               int64   `json:"chain_id,omitempty"`
	BalanceWei            string  `json:"balance_wei,omitempty"`
	BalanceETH            string  `json:"balance_eth,omitempty"`
	GasPriceGwei          string  `json:"gas_price_gwei,omitempty"`
	EstimatedCostPerTxETH string  `json:"estimated_cost_per_tx_eth,omitempty"`
	EstimatedRemainingTxs int64   `json:"estimated_remaining_txs"`
	LowGas                bool    `json:"low_gas"`
	NoGas                 bool    `json:"no_gas"`
	NotContractOwner      bool    `json:"not_contract_owner"`
	StatusMessage         string  `json:"status_message"`
	NetworkError          string  `json:"network_error,omitempty"`
}

// NotarizedBlockchainLog representa un evento InvoiceSecured leído y desencriptado desde la blockchain.
type NotarizedBlockchainLog struct {
	TxHash        string             `json:"tx_hash"`
	BlockNumber   uint64             `json:"block_number"`
	BlockTimeUnix uint64             `json:"block_time_unix"`
	Invoice       *BlockchainInvoice `json:"invoice,omitempty"`
	HashVerified  bool               `json:"hash_verified"`
	ExistsInDB    bool               `json:"exists_in_db"`
	DecryptError  string             `json:"decrypt_error,omitempty"`
}

// BlockchainPendingOrderItem resume una comanda pagada pendiente por notarizar para el modal del cajero.
type BlockchainPendingOrderItem struct {
	ID                      uuid.UUID  `json:"id"`
	TableNumber             int        `json:"table_number"`
	WaiterName              string     `json:"waiter_name"`
	Total                   float64    `json:"total"`
	OrderType               string     `json:"order_type"`
	PaymentMethod           *string    `json:"payment_method,omitempty"`
	UpdatedAt               time.Time  `json:"updated_at"`
	CreatedAt               time.Time  `json:"created_at"`
	ReadyForAuto            bool       `json:"ready_for_auto"`
	MinutesSincePaid        int        `json:"minutes_since_paid"`
	MinutesRemainingGrace   int        `json:"minutes_remaining_grace"`
	BlockchainAttempts      int        `json:"blockchain_attempts"`
	BlockchainLastError     *string    `json:"blockchain_last_error,omitempty"`
	BlockchainLastAttemptAt *time.Time `json:"blockchain_last_attempt_at,omitempty"`
}

// BlockchainDashboardStatus agrupa el estado de la wallet y la cola de órdenes por notarizar.
type BlockchainDashboardStatus struct {
	Wallet        BlockchainWalletStatus       `json:"wallet"`
	ReadyCount    int                          `json:"ready_count"`
	GraceCount    int                          `json:"grace_count"`
	FailedCount   int                          `json:"failed_count"`
	TotalPending  int                          `json:"total_pending"`
	PendingOrders []BlockchainPendingOrderItem `json:"pending_orders"`
}

// BlockchainBatchResult reporta el resultado de notarizar múltiples órdenes en lote.
type BlockchainBatchResult struct {
	OrderID   uuid.UUID `json:"order_id"`
	TableNum  int       `json:"table_number"`
	Success   bool      `json:"success"`
	TxHash    string    `json:"tx_hash,omitempty"`
	ErrorCode string    `json:"error_code,omitempty"`
	Error     string    `json:"error,omitempty"`
}

type BlockchainBatchResponse struct {
	TotalRequested int                     `json:"total_requested"`
	Succeeded      int                     `json:"succeeded"`
	Failed         int                     `json:"failed"`
	StoppedByGas   bool                    `json:"stopped_by_gas"`
	Message        string                  `json:"message"`
	Results        []BlockchainBatchResult `json:"results"`
}
