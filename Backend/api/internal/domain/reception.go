package domain

import (
	"time"

	"github.com/google/uuid"
)

// Tipos de ítem inventariable en una recepción de mercancía.
const (
	ReceptionItemRawPork    = "carne_cruda"
	ReceptionItemMarinated  = "carne_adobada"
	ReceptionItemBagOther   = "bolsa_otro"
	ReceptionItemSemiCooked = "semicocido"
	ReceptionItemOther      = "otro"
)

// Estados de una recepción.
const (
	ReceptionStatusDraft     = "draft"
	ReceptionStatusConfirmed = "confirmed"
	ReceptionStatusCancelled = "cancelled"
)

// Estados de una bolsa/pieza inventariada.
const (
	BagStatusAvailable = "available"
	BagStatusReserved  = "reserved"
	BagStatusUsed      = "used"
	BagStatusWaste     = "waste"
)

// MaxWeighingsPerItem es el máximo de pesajes por ítem (casillas del formato
// impreso: hasta 10 espacios por bloque de pesaje).
const MaxWeighingsPerItem = 10

// Reception es el documento de recepción de mercancía (folia con ID y fecha,
// con los pesajes de cada producto que entra).
type Reception struct {
	ID             uuid.UUID       `json:"id"`
	Folio          string          `json:"folio"`
	Status         string          `json:"status"`
	ReceivedBy     uuid.UUID       `json:"received_by"`
	ReceivedByName string          `json:"received_by_name,omitempty"`
	SupplierName   string          `json:"supplier_name"`
	TemperatureC   *float64        `json:"temperature_c,omitempty"`
	PhotoURL       string          `json:"photo_url,omitempty"`
	Notes          string          `json:"notes,omitempty"`
	CreatedAt      time.Time       `json:"created_at"`
	ConfirmedAt    *time.Time      `json:"confirmed_at,omitempty"`
	Items          []ReceptionItem `json:"items"`
}

// ReceptionItem es un producto de la recepción (p. ej. carne de cerdo cruda)
// con sus pesajes individuales (cada bolsa/pieza y su peso).
type ReceptionItem struct {
	ID            uuid.UUID          `json:"id"`
	ReceptionID   uuid.UUID          `json:"reception_id"`
	ItemName      string             `json:"item_name"`
	ItemType      string             `json:"item_type"`
	BagCount      int                `json:"bag_count"`
	TotalWeightKg float64            `json:"total_weight_kg"`
	Notes         string             `json:"notes,omitempty"`
	Weighings     []ReceptionWeighing `json:"weighings"`
}

// ReceptionWeighing es un pesaje individual (una casilla del formato).
type ReceptionWeighing struct {
	ID       uuid.UUID `json:"id"`
	ItemID   uuid.UUID `json:"item_id"`
	Seq      int       `json:"seq"`
	WeightKg float64   `json:"weight_kg"`
	Label    string    `json:"label,omitempty"`
}

// StockBag es una bolsa/pieza inventariada (queda disponible para sacar).
type StockBag struct {
	ID          uuid.UUID  `json:"id"`
	ReceptionID *uuid.UUID `json:"reception_id,omitempty"`
	Folio       string     `json:"folio,omitempty"`
	ItemName    string     `json:"item_name"`
	ItemType    string     `json:"item_type"`
	WeightKg    float64    `json:"weight_kg"`
	Lot         string     `json:"lot,omitempty"`
	Status      string     `json:"status"`
	CreatedAt   time.Time  `json:"created_at"`
}

// StockMovement registra entradas, salidas, mermas y ajustes de bolsas.
type StockMovement struct {
	ID        uuid.UUID  `json:"id"`
	BagID     *uuid.UUID `json:"bag_id,omitempty"`
	Movement  string     `json:"movement"`
	WeightKg  float64    `json:"weight_kg"`
	Reason    string     `json:"reason,omitempty"`
	CreatedBy *uuid.UUID `json:"created_by,omitempty"`
	CreatedAt time.Time  `json:"created_at"`
}
