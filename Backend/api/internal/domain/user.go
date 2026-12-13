// =================================================================
// ARCHIVO 1: /internal/domain/user.go (NUEVO ARCHIVO)
// =================================================================
package domain

import "github.com/google/uuid"

// PlaceholderUserPasswordHash es la marca que deja la restauración blockchain
// en los usuarios creados solo para satisfacer las FK de órdenes históricas
// (no pueden iniciar sesión y no deben aparecer como destinatarios de llamados).
const PlaceholderUserPasswordHash = "blockchain-restaurado-sin-login"

type User struct {
	ID           uuid.UUID `json:"id" db:"id"`
	Username     string    `json:"username" db:"username"`
	PasswordHash string    `json:"-" db:"password_hash"`
	Role         string    `json:"role" db:"role"`
	Roles        []string  `json:"roles,omitempty" db:"-"`
	IsActive     bool      `json:"is_active" db:"is_active"`
	// IsPlaceholder marca usuarios creados por la restauración blockchain.
	IsPlaceholder bool `json:"is_placeholder,omitempty" db:"-"`
	// HasActiveSession indica que el usuario tiene una sesión abierta ahora.
	HasActiveSession bool `json:"has_active_session,omitempty" db:"-"`
}
