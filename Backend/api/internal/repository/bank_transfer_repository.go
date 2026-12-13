package repository

import (
	"database/sql"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

type BankTransferRepository interface {
	Create(transfer *domain.BankTransfer) error
	GetPaginatedRecent(offset, limit int) ([]domain.BankTransfer, int, error)
	MarkAsUsed(transferID string, orderID string) error
	GetUnusedByAmount(amount float64) ([]domain.BankTransfer, error)
	SearchTransfers(startTime, endTime time.Time, amount *float64, offset, limit int) ([]domain.BankTransfer, int, error)
}

type bankTransferRepository struct {
	db *sql.DB
}

func NewBankTransferRepository(db *sql.DB) BankTransferRepository {
	// Create table if it doesn't exist
	_, _ = db.Exec(`
		CREATE TABLE IF NOT EXISTS bank_transfers (
			id UUID PRIMARY KEY,
			sender VARCHAR(255) NOT NULL,
			amount NUMERIC(10,2) NOT NULL,
			bank_name VARCHAR(100),
			timestamp TIMESTAMPTZ NOT NULL,
			is_used BOOLEAN DEFAULT FALSE,
			order_id UUID,
			raw_text TEXT
		)
	`)
	_, _ = db.Exec(`ALTER TABLE bank_transfers ALTER COLUMN timestamp TYPE TIMESTAMPTZ;`)
	// Columnas nuevas del formato Bancolombia "Alertas y Notificaciones" (Bre-B).
	_, _ = db.Exec(`ALTER TABLE bank_transfers ADD COLUMN IF NOT EXISTS account_tail VARCHAR(10)`)
	_, _ = db.Exec(`ALTER TABLE bank_transfers ADD COLUMN IF NOT EXISTS payment_key VARCHAR(255)`)
	return &bankTransferRepository{db: db}
}

func (r *bankTransferRepository) Create(t *domain.BankTransfer) error {
	query := `
		INSERT INTO bank_transfers (id, sender, amount, bank_name, timestamp, is_used, raw_text, account_tail, payment_key)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`
	_, err := r.db.Exec(query, t.ID, t.Sender, t.Amount, t.BankName, t.Timestamp, t.IsUsed, t.RawText, t.AccountTail, t.PaymentKey)
	return err
}

func (r *bankTransferRepository) GetPaginatedRecent(offset, limit int) ([]domain.BankTransfer, int, error) {
	colombiaZone := time.FixedZone("UTC-5", -5*3600)
	now := time.Now().In(colombiaZone)
	startOfDay := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, colombiaZone)

	// Query to get total count
	var total int
	countQuery := `SELECT COUNT(*) FROM bank_transfers WHERE timestamp >= $1`
	err := r.db.QueryRow(countQuery, startOfDay).Scan(&total)
	if err != nil {
		return nil, 0, err
	}

	query := `
		SELECT id, sender, amount, bank_name, timestamp, is_used, order_id, raw_text,
			COALESCE(account_tail, ''), COALESCE(payment_key, '')
		FROM bank_transfers
		WHERE timestamp >= $1
		ORDER BY timestamp DESC
		LIMIT $2 OFFSET $3
	`
	rows, err := r.db.Query(query, startOfDay, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	transfers := make([]domain.BankTransfer, 0)
	for rows.Next() {
		var t domain.BankTransfer
		var orderID sql.NullString
		if err := rows.Scan(&t.ID, &t.Sender, &t.Amount, &t.BankName, &t.Timestamp, &t.IsUsed, &orderID, &t.RawText, &t.AccountTail, &t.PaymentKey); err != nil {
			return nil, 0, err
		}
		
		// Force Colombia timezone (UTC-5) to prevent JSON marshalling it as UTC 
		colombiaZone := time.FixedZone("UTC-5", -5*3600)
		t.Timestamp = t.Timestamp.In(colombiaZone)

		if orderID.Valid {
			t.OrderID = &orderID.String
		}
		transfers = append(transfers, t)
	}
	return transfers, total, nil
}

func (r *bankTransferRepository) MarkAsUsed(transferID string, orderID string) error {
	query := `UPDATE bank_transfers SET is_used = true, order_id = $1 WHERE id = $2`
	_, err := r.db.Exec(query, orderID, transferID)
	return err
}

func (r *bankTransferRepository) GetUnusedByAmount(amount float64) ([]domain.BankTransfer, error) {
	query := `
		SELECT id, sender, amount, bank_name, timestamp, is_used, raw_text,
			COALESCE(account_tail, ''), COALESCE(payment_key, '')
		FROM bank_transfers
		WHERE amount = $1 AND is_used = false
		ORDER BY timestamp DESC
	`
	rows, err := r.db.Query(query, amount)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	transfers := make([]domain.BankTransfer, 0)
	for rows.Next() {
		var t domain.BankTransfer
		if err := rows.Scan(&t.ID, &t.Sender, &t.Amount, &t.BankName, &t.Timestamp, &t.IsUsed, &t.RawText, &t.AccountTail, &t.PaymentKey); err != nil {
			return nil, err
		}
		
		// Force Colombia timezone (UTC-5)
		colombiaZone := time.FixedZone("UTC-5", -5*3600)
		t.Timestamp = t.Timestamp.In(colombiaZone)

		transfers = append(transfers, t)
	}
	return transfers, nil
}

func (r *bankTransferRepository) SearchTransfers(startTime, endTime time.Time, amount *float64, offset, limit int) ([]domain.BankTransfer, int, error) {
	var total int
	var countQuery string
	var countArgs []interface{}

	if amount != nil {
		countQuery = `SELECT COUNT(*) FROM bank_transfers WHERE timestamp >= $1 AND timestamp <= $2 AND amount = $3`
		countArgs = []interface{}{startTime, endTime, *amount}
	} else {
		countQuery = `SELECT COUNT(*) FROM bank_transfers WHERE timestamp >= $1 AND timestamp <= $2`
		countArgs = []interface{}{startTime, endTime}
	}

	if err := r.db.QueryRow(countQuery, countArgs...).Scan(&total); err != nil {
		return nil, 0, err
	}

	var query string
	var queryArgs []interface{}

	if amount != nil {
		query = `
			SELECT id, sender, amount, bank_name, timestamp, is_used, order_id, raw_text,
				COALESCE(account_tail, ''), COALESCE(payment_key, '')
			FROM bank_transfers
			WHERE timestamp >= $1 AND timestamp <= $2 AND amount = $3
			ORDER BY timestamp DESC
			LIMIT $4 OFFSET $5
		`
		queryArgs = []interface{}{startTime, endTime, *amount, limit, offset}
	} else {
		query = `
			SELECT id, sender, amount, bank_name, timestamp, is_used, order_id, raw_text,
				COALESCE(account_tail, ''), COALESCE(payment_key, '')
			FROM bank_transfers
			WHERE timestamp >= $1 AND timestamp <= $2
			ORDER BY timestamp DESC
			LIMIT $3 OFFSET $4
		`
		queryArgs = []interface{}{startTime, endTime, limit, offset}
	}

	rows, err := r.db.Query(query, queryArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	transfers := make([]domain.BankTransfer, 0)
	for rows.Next() {
		var t domain.BankTransfer
		var orderID sql.NullString
		if err := rows.Scan(&t.ID, &t.Sender, &t.Amount, &t.BankName, &t.Timestamp, &t.IsUsed, &orderID, &t.RawText, &t.AccountTail, &t.PaymentKey); err != nil {
			return nil, 0, err
		}
		
		colombiaZone := time.FixedZone("UTC-5", -5*3600)
		t.Timestamp = t.Timestamp.In(colombiaZone)

		if orderID.Valid {
			t.OrderID = &orderID.String
		}
		transfers = append(transfers, t)
	}

	return transfers, total, nil
}
