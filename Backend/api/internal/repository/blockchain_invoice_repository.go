package repository

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

// ErrNotFound indica que el registro buscado no existe en el cache. Se traduce
// desde sql.ErrNoRows para no acoplar las capas superiores a database/sql.
var ErrNotFound = errors.New("registro no encontrado")

// blockchainInvoiceColumns lista las columnas del cache de comandas notarizadas.
const blockchainInvoiceColumns = `tx_hash, order_id, block_number, block_hash, block_time,
	invoice_json, hash_verified, decrypt_error, encrypted_raw, total, table_number,
	waiter_name, source, discovered_at`

// BlockchainInvoiceRepository persiste el "backup vivo" de comandas notarizadas y
// el cursor del escaneo de la cadena.
//
// Todas sus operaciones son idempotentes: reinsertar el mismo registro nunca
// duplica filas (la llave es tx_hash).
type BlockchainInvoiceRepository interface {
	// UpsertBatch guarda/actualiza comandas cacheadas. Devuelve cuántas filas escribió.
	UpsertBatch(records []*domain.BlockchainInvoiceRecord) (int, error)
	// GetByOrderID devuelve el registro más reciente de una orden (puede haber
	// varios si la comanda se notarizó más de una vez).
	GetByOrderID(orderID uuid.UUID) (*domain.BlockchainInvoiceRecord, error)
	GetByTxHash(txHash string) (*domain.BlockchainInvoiceRecord, error)

	// Summary cuenta el estado global del cache frente a la BD local.
	Summary() (*domain.BlockchainBackupStatus, error)
	// List pagina el cache con filtros.
	List(filter domain.BlockchainInvoiceFilter) (*domain.BlockchainInvoicePage, error)

	// GetRecordsByTxHashes carga los registros completos (con payload) de las
	// transacciones indicadas, en orden cronológico.
	GetRecordsByTxHashes(txHashes []string) ([]*domain.BlockchainInvoiceRecord, error)
	// ListRestorableRecords carga registros legibles en orden cronológico para
	// restaurarlos. missingOnly acota a los que aún no existen en la BD local.
	ListRestorableRecords(missingOnly bool, limit, offset int) ([]*domain.BlockchainInvoiceRecord, error)
	// ListAllRecords pagina el cache completo (incluidos los ilegibles) para
	// exportarlo. El orden es estable para poder recorrerlo por lotes.
	ListAllRecords(limit, offset int) ([]*domain.BlockchainInvoiceRecord, error)
	// SetHashVerified corrige el flag de integridad de un registro cacheado.
	SetHashVerified(txHash string, verified bool) error
	// CountOrderItems cuenta los ítems actuales de una orden restaurada.
	CountOrderItems(orderID uuid.UUID) (int, error)

	// GetScanState devuelve el cursor del escaneo (o un estado idle si no existe).
	GetScanState() (*domain.BlockchainScanState, error)
	// SaveScanState guarda/actualiza el cursor del escaneo.
	SaveScanState(state *domain.BlockchainScanState) error
}

type blockchainInvoiceRepository struct {
	db *sql.DB
}

// NewBlockchainInvoiceRepository ensambla el repositorio.
func NewBlockchainInvoiceRepository(db *sql.DB) BlockchainInvoiceRepository {
	return &blockchainInvoiceRepository{db: db}
}

// rowScanner abarca *sql.Row y *sql.Rows (Information Expert sobre la lectura).
type rowScanner interface {
	Scan(dest ...any) error
}

// UpsertBatch escribe el lote en una única transacción corta: el trabajo del
// escaneo escribe de a cientos de registros y así la memoria queda acotada.
func (r *blockchainInvoiceRepository) UpsertBatch(records []*domain.BlockchainInvoiceRecord) (int, error) {
	if len(records) == 0 {
		return 0, nil
	}

	tx, err := r.db.Begin()
	if err != nil {
		return 0, err
	}
	rollback := func(cause error) (int, error) {
		_ = tx.Rollback()
		return 0, cause
	}

	stmt, err := tx.Prepare(`
		INSERT INTO blockchain_invoices (` + blockchainInvoiceColumns + `)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
		ON CONFLICT (tx_hash) DO UPDATE SET
			order_id       = EXCLUDED.order_id,
			block_number   = EXCLUDED.block_number,
			block_hash     = EXCLUDED.block_hash,
			block_time     = EXCLUDED.block_time,
			invoice_json   = EXCLUDED.invoice_json,
			hash_verified  = EXCLUDED.hash_verified,
			decrypt_error  = EXCLUDED.decrypt_error,
			encrypted_raw  = EXCLUDED.encrypted_raw,
			total          = EXCLUDED.total,
			table_number   = EXCLUDED.table_number,
			waiter_name    = EXCLUDED.waiter_name,
			source         = EXCLUDED.source`)
	if err != nil {
		return rollback(err)
	}
	defer stmt.Close()

	saved := 0
	for _, rec := range records {
		if rec == nil || strings.TrimSpace(rec.TxHash) == "" {
			continue
		}
		if _, err := stmt.Exec(
			rec.TxHash,
			rec.OrderID,
			rec.BlockNumber,
			rec.BlockHash,
			rec.BlockTime,
			nullableJSON(rec.InvoiceJSON),
			rec.HashVerified,
			rec.DecryptError,
			rec.EncryptedRaw,
			rec.Total,
			rec.TableNumber,
			rec.WaiterName,
			rec.Source,
			rec.DiscoveredAt,
		); err != nil {
			return rollback(fmt.Errorf("tx %s: %w", rec.TxHash, err))
		}
		saved++
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return saved, nil
}

// nullableJSON convierte un payload JSON vacío en NULL.
func nullableJSON(raw []byte) interface{} {
	if len(raw) == 0 {
		return nil
	}
	return raw
}

func (r *blockchainInvoiceRepository) GetByOrderID(orderID uuid.UUID) (*domain.BlockchainInvoiceRecord, error) {
	row := r.db.QueryRow(`
		SELECT `+blockchainInvoiceColumns+`
		FROM blockchain_invoices
		WHERE order_id = $1
		ORDER BY block_number DESC
		LIMIT 1`, orderID)
	return scanBlockchainInvoice(row)
}

func (r *blockchainInvoiceRepository) GetByTxHash(txHash string) (*domain.BlockchainInvoiceRecord, error) {
	row := r.db.QueryRow(`
		SELECT `+blockchainInvoiceColumns+`
		FROM blockchain_invoices
		WHERE tx_hash = $1`, strings.TrimSpace(txHash))
	return scanBlockchainInvoice(row)
}

// Summary resume el cache y lo cruza con las órdenes que ya existen en la BD.
func (r *blockchainInvoiceRepository) Summary() (*domain.BlockchainBackupStatus, error) {
	row := r.db.QueryRow(`
		SELECT
			COUNT(*),
			COUNT(*) FILTER (WHERE decrypt_error IS NULL AND invoice_json IS NOT NULL),
			COUNT(*) FILTER (WHERE hash_verified),
			COUNT(*) FILTER (WHERE decrypt_error IS NOT NULL),
			COUNT(*) FILTER (WHERE order_id IS NOT NULL
			                 AND EXISTS (SELECT 1 FROM orders o WHERE o.id = bi.order_id)),
			COUNT(*) FILTER (WHERE order_id IS NOT NULL
			                 AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = bi.order_id)),
			MIN(block_number),
			MAX(block_number),
			MAX(discovered_at)
		FROM blockchain_invoices bi`)

	var st domain.BlockchainBackupStatus
	var firstBlock, lastBlock sql.NullInt64
	var lastDiscovered sql.NullTime

	if err := row.Scan(
		&st.CachedInvoices,
		&st.ReadableInvoices,
		&st.VerifiedInvoices,
		&st.DecryptErrors,
		&st.ExistingInDB,
		&st.MissingInDB,
		&firstBlock,
		&lastBlock,
		&lastDiscovered,
	); err != nil {
		return nil, err
	}

	if firstBlock.Valid {
		v := uint64(firstBlock.Int64)
		st.FirstBlock = &v
	}
	if lastBlock.Valid {
		v := uint64(lastBlock.Int64)
		st.LastBlock = &v
	}
	if lastDiscovered.Valid {
		t := lastDiscovered.Time
		st.LastDiscoveredAt = &t
	}

	return &st, nil
}

// List pagina el cache. El filtro "status" permite ver solo lo que falta restaurar.
func (r *blockchainInvoiceRepository) List(filter domain.BlockchainInvoiceFilter) (*domain.BlockchainInvoicePage, error) {
	where, args := buildInvoiceFilter(filter)

	var total int
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM blockchain_invoices bi `+where, args...).Scan(&total); err != nil {
		return nil, err
	}

	limit := filter.PageSize
	if limit <= 0 {
		limit = 25
	}
	offset := (filter.Page - 1) * limit
	if offset < 0 {
		offset = 0
	}

	args = append(args, limit, offset)
	query := `
		SELECT
			bi.tx_hash, bi.order_id, bi.block_number, bi.block_time,
			bi.total, bi.table_number, bi.waiter_name,
			bi.hash_verified, bi.decrypt_error, bi.source, bi.discovered_at,
			EXISTS (SELECT 1 FROM orders o WHERE o.id = bi.order_id) AS exists_in_db
		FROM blockchain_invoices bi
		` + where + `
		ORDER BY bi.block_number DESC, bi.tx_hash
		LIMIT $` + fmt.Sprint(len(args)-1) + ` OFFSET $` + fmt.Sprint(len(args))

	rows, err := r.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]domain.BlockchainInvoiceSummary, 0, limit)
	for rows.Next() {
		var it domain.BlockchainInvoiceSummary
		var orderID sql.NullString
		var blockTime sql.NullTime
		var decryptError sql.NullString

		if err := rows.Scan(
			&it.TxHash, &orderID, &it.BlockNumber, &blockTime,
			&it.Total, &it.TableNumber, &it.WaiterName,
			&it.HashVerified, &decryptError, &it.Source, &it.DiscoveredAt,
			&it.ExistsInDB,
		); err != nil {
			return nil, err
		}
		if orderID.Valid {
			if id, parseErr := uuid.Parse(orderID.String); parseErr == nil {
				it.OrderID = &id
			}
		}
		if blockTime.Valid {
			t := blockTime.Time
			it.BlockTime = &t
		}
		if decryptError.Valid {
			msg := decryptError.String
			it.DecryptError = &msg
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	totalPages := 0
	if total > 0 {
		totalPages = (total + limit - 1) / limit
	}

	return &domain.BlockchainInvoicePage{
		Items:      items,
		Total:      total,
		Page:       filter.Page,
		PageSize:   limit,
		TotalPages: totalPages,
	}, nil
}

// GetRecordsByTxHashes carga los registros completos (con payload) de las
// transacciones indicadas, en orden cronológico de restauración.
func (r *blockchainInvoiceRepository) GetRecordsByTxHashes(txHashes []string) ([]*domain.BlockchainInvoiceRecord, error) {
	hashes := make([]string, 0, len(txHashes))
	for _, h := range txHashes {
		h = strings.TrimSpace(h)
		if h != "" {
			hashes = append(hashes, h)
		}
	}
	if len(hashes) == 0 {
		return []*domain.BlockchainInvoiceRecord{}, nil
	}

	rows, err := r.db.Query(`
		SELECT `+blockchainInvoiceColumns+`
		FROM blockchain_invoices
		WHERE tx_hash = ANY($1)
		ORDER BY block_number ASC, tx_hash ASC`, pq.Array(hashes))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return scanBlockchainInvoiceRows(rows)
}

// ListRestorableRecords carga los registros legibles, en orden cronológico, para
// restaurarlos en la BD local.
func (r *blockchainInvoiceRepository) ListRestorableRecords(missingOnly bool, limit, offset int) ([]*domain.BlockchainInvoiceRecord, error) {
	if limit <= 0 {
		limit = 200
	}
	if offset < 0 {
		offset = 0
	}

	query := `
		SELECT ` + blockchainInvoiceColumns + `
		FROM blockchain_invoices bi
		WHERE bi.decrypt_error IS NULL
		  AND bi.invoice_json IS NOT NULL`
	if missingOnly {
		query += `
		  AND bi.order_id IS NOT NULL
		  AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = bi.order_id)`
	}
	query += `
		ORDER BY bi.block_number ASC, bi.tx_hash ASC
		LIMIT $1 OFFSET $2`

	rows, err := r.db.Query(query, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return scanBlockchainInvoiceRows(rows)
}

// CountOrderItems cuenta los ítems actuales de una orden.
func (r *blockchainInvoiceRepository) CountOrderItems(orderID uuid.UUID) (int, error) {
	var n int
	err := r.db.QueryRow(`SELECT COUNT(*) FROM order_items WHERE order_id = $1`, orderID).Scan(&n)
	return n, err
}

// ListAllRecords pagina el cache completo para exportarlo sin cargarlo entero
// en memoria.
func (r *blockchainInvoiceRepository) ListAllRecords(limit, offset int) ([]*domain.BlockchainInvoiceRecord, error) {
	if limit <= 0 {
		limit = 200
	}
	if offset < 0 {
		offset = 0
	}

	rows, err := r.db.Query(`
		SELECT `+blockchainInvoiceColumns+`
		FROM blockchain_invoices
		ORDER BY block_number ASC, tx_hash ASC
		LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return scanBlockchainInvoiceRows(rows)
}

// SetHashVerified corrige el flag de integridad de un registro cacheado.
func (r *blockchainInvoiceRepository) SetHashVerified(txHash string, verified bool) error {
	_, err := r.db.Exec(
		`UPDATE blockchain_invoices SET hash_verified = $1 WHERE tx_hash = $2`,
		verified, strings.TrimSpace(txHash),
	)
	return err
}

// scanBlockchainInvoiceRows descarga todas las filas de un cursor de registros.
func scanBlockchainInvoiceRows(rows *sql.Rows) ([]*domain.BlockchainInvoiceRecord, error) {
	out := make([]*domain.BlockchainInvoiceRecord, 0, 64)
	for rows.Next() {
		rec, err := scanBlockchainInvoice(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

// buildInvoiceFilter arma el WHERE compartido por el conteo y el listado
// (Information Expert: la regla de filtrado vive en un solo lugar).
func buildInvoiceFilter(filter domain.BlockchainInvoiceFilter) (string, []interface{}) {
	conds := make([]string, 0, 2)
	args := make([]interface{}, 0, 3)

	q := strings.TrimSpace(filter.Query)
	if q != "" {
		conds = append(conds, `(
			bi.tx_hash ILIKE '%' || $1 || '%'
			OR bi.order_id::text ILIKE '%' || $1 || '%'
			OR bi.waiter_name ILIKE '%' || $1 || '%')`)
		args = append(args, q)
	}

	switch strings.TrimSpace(filter.Status) {
	case "missing":
		conds = append(conds, `bi.order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = bi.order_id)`)
	case "existing":
		conds = append(conds, `EXISTS (SELECT 1 FROM orders o WHERE o.id = bi.order_id)`)
	case "error":
		conds = append(conds, `bi.decrypt_error IS NOT NULL`)
	case "unverified":
		conds = append(conds, `NOT bi.hash_verified`)
	}

	where := ""
	if len(conds) > 0 {
		where = "WHERE " + strings.Join(conds, " AND ")
	}
	return where, args
}

// GetScanState devuelve el cursor del escaneo; si no hay fila devuelve un estado
// idle para que el llamador nunca tenga que lidiar con NULL.
func (r *blockchainInvoiceRepository) GetScanState() (*domain.BlockchainScanState, error) {
	row := r.db.QueryRow(`
		SELECT id, chain_id, contract_address, from_block, to_block, last_scanned_block,
		       status, logs_found, errors, started_at, updated_at
		FROM blockchain_scan_state
		WHERE id = $1`, domain.ScanStateIdle)

	var st domain.BlockchainScanState
	var chainID sql.NullInt64
	var contractAddr sql.NullString
	var fromBlock, toBlock, lastScanned sql.NullInt64
	var startedAt sql.NullTime

	err := row.Scan(
		&st.ID, &chainID, &contractAddr, &fromBlock, &toBlock, &lastScanned,
		&st.Status, &st.LogsFound, &st.Errors, &startedAt, &st.UpdatedAt,
	)
	if err == sql.ErrNoRows {
		return &domain.BlockchainScanState{
			ID:     domain.ScanStateIdle,
			Status: domain.ScanStatusIdle,
		}, nil
	}
	if err != nil {
		return nil, err
	}

	if chainID.Valid {
		v := chainID.Int64
		st.ChainID = &v
	}
	if contractAddr.Valid {
		v := contractAddr.String
		st.ContractAddress = &v
	}
	if fromBlock.Valid {
		v := uint64(fromBlock.Int64)
		st.FromBlock = &v
	}
	if toBlock.Valid {
		v := uint64(toBlock.Int64)
		st.ToBlock = &v
	}
	if lastScanned.Valid {
		v := uint64(lastScanned.Int64)
		st.LastScannedBlock = &v
	}
	if startedAt.Valid {
		t := startedAt.Time
		st.StartedAt = &t
	}

	return &st, nil
}

// SaveScanState guarda/actualiza el cursor del escaneo.
func (r *blockchainInvoiceRepository) SaveScanState(state *domain.BlockchainScanState) error {
	if state == nil {
		return fmt.Errorf("el estado del escaneo es obligatorio")
	}
	id := state.ID
	if id == "" {
		id = domain.ScanStateIdle
	}
	status := state.Status
	if status == "" {
		status = domain.ScanStatusIdle
	}

	_, err := r.db.Exec(`
		INSERT INTO blockchain_scan_state (
			id, chain_id, contract_address, from_block, to_block,
			last_scanned_block, status, logs_found, errors, started_at, updated_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
		ON CONFLICT (id) DO UPDATE SET
			chain_id           = EXCLUDED.chain_id,
			contract_address   = EXCLUDED.contract_address,
			from_block         = EXCLUDED.from_block,
			to_block           = EXCLUDED.to_block,
			last_scanned_block = EXCLUDED.last_scanned_block,
			status             = EXCLUDED.status,
			logs_found         = EXCLUDED.logs_found,
			errors             = EXCLUDED.errors,
			started_at         = EXCLUDED.started_at,
			updated_at         = now()`,
		id,
		state.ChainID,
		state.ContractAddress,
		state.FromBlock,
		state.ToBlock,
		state.LastScannedBlock,
		status,
		state.LogsFound,
		state.Errors,
		state.StartedAt,
	)
	return err
}

// scanBlockchainInvoice descarga una fila completa del cache.
func scanBlockchainInvoice(s rowScanner) (*domain.BlockchainInvoiceRecord, error) {
	var rec domain.BlockchainInvoiceRecord
	var orderID, blockHash, decryptError, encryptedRaw sql.NullString
	var blockTime sql.NullTime
	var invoiceJSON []byte

	if err := s.Scan(
		&rec.TxHash, &orderID, &rec.BlockNumber, &blockHash, &blockTime,
		&invoiceJSON, &rec.HashVerified, &decryptError, &encryptedRaw,
		&rec.Total, &rec.TableNumber, &rec.WaiterName, &rec.Source, &rec.DiscoveredAt,
	); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}

	if orderID.Valid {
		if id, parseErr := uuid.Parse(orderID.String); parseErr == nil {
			rec.OrderID = &id
		}
	}
	if blockHash.Valid {
		v := blockHash.String
		rec.BlockHash = &v
	}
	if blockTime.Valid {
		t := blockTime.Time
		rec.BlockTime = &t
	}
	if decryptError.Valid {
		v := decryptError.String
		rec.DecryptError = &v
	}
	if encryptedRaw.Valid {
		v := encryptedRaw.String
		rec.EncryptedRaw = &v
	}
	if len(invoiceJSON) > 0 {
		rec.InvoiceJSON = invoiceJSON
	}

	return &rec, nil
}
