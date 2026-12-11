package repository

import (
	"database/sql"
	"fmt"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/google/uuid"
)

// StaffCallRepository persiste los llamados entre meseros y cajeros.
type StaffCallRepository interface {
	Create(call *domain.StaffCall) (*domain.StaffCall, error)
	GetByID(id uuid.UUID) (*domain.StaffCall, error)
	ListPending(userID uuid.UUID, role string) ([]domain.StaffCall, error)
	Acknowledge(id, userID uuid.UUID, userName string) (*domain.StaffCall, error)
	Cancel(id, userID uuid.UUID) (*domain.StaffCall, error)
}

type staffCallRepository struct {
	db *sql.DB
}

// NewStaffCallRepository ensambla el repositorio.
func NewStaffCallRepository(db *sql.DB) StaffCallRepository {
	return &staffCallRepository{db: db}
}

const staffCallColumns = `id, from_user_id, from_name, from_role, to_user_id, to_role,
	kind, message, status, created_at, acked_at, acked_by, acked_by_name`

func (r *staffCallRepository) Create(call *domain.StaffCall) (*domain.StaffCall, error) {
	row := r.db.QueryRow(`
		INSERT INTO staff_calls (
			from_user_id, from_name, from_role, to_user_id, to_role,
			kind, message, status
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING `+staffCallColumns,
		call.FromUserID,
		call.FromName,
		call.FromRole,
		call.ToUserID,
		call.ToRole,
		call.Kind,
		call.Message,
		call.Status,
	)
	return scanStaffCall(row)
}

func (r *staffCallRepository) GetByID(id uuid.UUID) (*domain.StaffCall, error) {
	row := r.db.QueryRow(`SELECT `+staffCallColumns+` FROM staff_calls WHERE id = $1`, id)
	return scanStaffCall(row)
}

// ListPending devuelve los llamados pendientes dirigidos a un usuario o a su rol.
func (r *staffCallRepository) ListPending(userID uuid.UUID, role string) ([]domain.StaffCall, error) {
	rows, err := r.db.Query(`
		SELECT `+staffCallColumns+`
		FROM staff_calls
		WHERE status = 'pending'
		  AND (to_user_id = $1 OR to_role = $2)
		ORDER BY created_at DESC
		LIMIT 100`, userID, role)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]domain.StaffCall, 0, 32)
	for rows.Next() {
		call, err := scanStaffCall(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *call)
	}
	return out, rows.Err()
}

// Acknowledge marca un llamado como atendido y registra quién lo confirmó.
func (r *staffCallRepository) Acknowledge(id, userID uuid.UUID, userName string) (*domain.StaffCall, error) {
	row := r.db.QueryRow(`
		UPDATE staff_calls
		SET status = 'acked', acked_at = now(), acked_by = $2, acked_by_name = $3
		WHERE id = $1
		RETURNING `+staffCallColumns, id, userID, userName)
	return scanStaffCall(row)
}

// Cancel marca un llamado como cancelado.
func (r *staffCallRepository) Cancel(id, userID uuid.UUID) (*domain.StaffCall, error) {
	row := r.db.QueryRow(`
		UPDATE staff_calls
		SET status = 'cancelled'
		WHERE id = $1
		RETURNING `+staffCallColumns, id)
	return scanStaffCall(row)
}

// staffCallRowScanner abarca *sql.Row y *sql.Rows.
type staffCallRowScanner interface {
	Scan(dest ...any) error
}

// scanStaffCall lee una fila de staff_calls.
func scanStaffCall(s staffCallRowScanner) (*domain.StaffCall, error) {
	var c domain.StaffCall
	var toUserID, ackedBy sql.NullString
	var toRole, ackedByName sql.NullString
	var ackedAt sql.NullTime

	if err := s.Scan(
		&c.ID, &c.FromUserID, &c.FromName, &c.FromRole,
		&toUserID, &toRole, &c.Kind, &c.Message, &c.Status,
		&c.CreatedAt, &ackedAt, &ackedBy, &ackedByName,
	); err != nil {
		return nil, err
	}

	if toUserID.Valid {
		if id, err := uuid.Parse(toUserID.String); err == nil {
			c.ToUserID = &id
		}
	}
	if toRole.Valid {
		c.ToRole = toRole.String
	}
	if ackedAt.Valid {
		t := ackedAt.Time
		c.AckedAt = &t
	}
	if ackedBy.Valid {
		if id, err := uuid.Parse(ackedBy.String); err == nil {
			c.AckedBy = &id
		}
	}
	if ackedByName.Valid {
		c.AckedByName = ackedByName.String
	}
	return &c, nil
}

// EnsureStaffCallSchema crea la tabla si no existe (por si se usa fuera de las
// migraciones automáticas del arranque).
func EnsureStaffCallSchema(db *sql.DB) error {
	_, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS staff_calls (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			from_user_id uuid NOT NULL REFERENCES users(id),
			from_name varchar(255) NOT NULL DEFAULT '',
			from_role varchar(20) NOT NULL DEFAULT '',
			to_user_id uuid NULL REFERENCES users(id),
			to_role varchar(20) NULL,
			kind varchar(20) NOT NULL DEFAULT 'call',
			message varchar(255) NOT NULL,
			status varchar(20) NOT NULL DEFAULT 'pending',
			created_at timestamptz NOT NULL DEFAULT now(),
			acked_at timestamptz NULL,
			acked_by uuid NULL REFERENCES users(id),
			acked_by_name varchar(255) NULL
		)`)
	if err != nil {
		return fmt.Errorf("creando tabla staff_calls: %w", err)
	}
	_, err = db.Exec(`CREATE INDEX IF NOT EXISTS staff_calls_pending_idx ON staff_calls (status, to_user_id, to_role, created_at DESC)`)
	return err
}
