package domain

import (
	"time"

	"github.com/google/uuid"
)

// StaffCall es un llamado rápido entre meseros y cajeros (o entre meseros).
//
// Sirve para avisos del tipo "ven a caja", "ayuda en mesa" o "trae cambio", con
// vibración y sonido en el dispositivo del destinatario en tiempo real.
type StaffCall struct {
	ID            uuid.UUID  `json:"id"`
	FromUserID    uuid.UUID  `json:"from_user_id"`
	FromName      string     `json:"from_name"`
	FromRole      string     `json:"from_role"`
	ToUserID      *uuid.UUID `json:"to_user_id,omitempty"`
	ToRole        string     `json:"to_role,omitempty"`
	Kind          string     `json:"kind"`
	Message       string     `json:"message"`
	Status        string     `json:"status"` // pending | acked | cancelled
	CreatedAt     time.Time  `json:"created_at"`
	AckedAt       *time.Time `json:"acked_at,omitempty"`
	AckedBy       *uuid.UUID `json:"acked_by,omitempty"`
	AckedByName   string     `json:"acked_by_name,omitempty"`
}

// CreateStaffCallRequest es el payload para crear un llamado.
type CreateStaffCallRequest struct {
	// ToUserID permite llamar a una persona concreta. Si está vacío, se usa ToRole.
	ToUserID string `json:"to_user_id,omitempty"`
	// ToRole es el rol destino: "mesero" o "cajero". Si está vacío y no hay
	// ToUserID, se interpreta como "a todos los del rol contrario al emisor".
	ToRole string `json:"to_role,omitempty"`
	// Kind: call | help | payment | custom
	Kind    string `json:"kind,omitempty"`
	Message string `json:"message"`
}

// Tipos válidos de llamado.
const (
	StaffCallKindCall    = "call"
	StaffCallKindHelp    = "help"
	StaffCallKindPayment = "payment"
	StaffCallKindCustom  = "custom"
)

// Estados válidos.
const (
	StaffCallStatusPending   = "pending"
	StaffCallStatusAcked     = "acked"
	StaffCallStatusCancelled = "cancelled"
)

// Eventos WebSocket del llamado.
const (
	StaffCallEventNew = "STAFF_CALL"
	StaffCallEventAck = "STAFF_CALL_ACK"
)
