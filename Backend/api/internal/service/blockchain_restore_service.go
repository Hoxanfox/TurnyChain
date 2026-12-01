package service

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/google/uuid"
)

// Errores de dominio de la restauración.
var (
	ErrRestoreEmpty = errors.New("no hay comandas para restaurar con esos criterios")
)

// Constantes de operación de la restauración.
const (
	restoreDefaultLimit = 5000
	restoreMaxLimit     = 50000
	restorePageSize     = 200
	restoreMaxWarnings  = 200
)

// Resultados posibles por comanda.
const (
	outcomeCreated     = "created"
	outcomeRepaired    = "repaired"
	outcomeSkipped     = "skipped"
	outcomeUnreadable  = "unreadable"
	outcomeHashInvalid = "hash_invalid"
	outcomeFailed      = "failed"
)

// BlockchainRestoreService restaura comandas del cache local a la base de datos
// de forma idempotente: nunca duplica órdenes ni ítems.
type BlockchainRestoreService interface {
	// Restore crea/repone las comandas indicadas. Con DryRun solo informa qué haría.
	Restore(req domain.BlockchainRestoreRequest) (*domain.BlockchainRestoreResult, error)
}

type blockchainRestoreService struct {
	db   *sql.DB
	repo repository.BlockchainInvoiceRepository
	now  func() time.Time
}

// NewBlockchainRestoreService ensambla el servicio (Creator).
func NewBlockchainRestoreService(db *sql.DB, repo repository.BlockchainInvoiceRepository) BlockchainRestoreService {
	return &blockchainRestoreService{db: db, repo: repo, now: time.Now}
}

// restoreOutcome resume qué pasó con una comanda.
type restoreOutcome struct {
	kind    string
	items   int
	warning string
}

// Restore recorre las comandas seleccionadas (o todas las que faltan) y crea o
// repara cada una en su propia transacción: si una falla, las demás siguen.
func (s *blockchainRestoreService) Restore(req domain.BlockchainRestoreRequest) (*domain.BlockchainRestoreResult, error) {
	started := s.now().UTC()
	mode := normalizeRestoreMode(req.Mode)
	limit := req.Limit
	if limit <= 0 {
		limit = restoreDefaultLimit
	}
	if limit > restoreMaxLimit {
		limit = restoreMaxLimit
	}

	records, err := s.loadRecords(req, mode, limit)
	if err != nil {
		return nil, err
	}
	if len(records) == 0 {
		return nil, ErrRestoreEmpty
	}

	result := &domain.BlockchainRestoreResult{
		DryRun:    req.DryRun,
		Mode:      mode,
		StartedAt: started,
		Warnings:  make([]string, 0),
	}

	for _, rec := range records {
		out := s.restoreOne(rec, mode, req.DryRun)
		result.Processed++

		switch out.kind {
		case outcomeCreated:
			result.OrdersCreated++
			result.ItemsRestored += out.items
		case outcomeRepaired:
			result.OrdersRepaired++
			result.ItemsRestored += out.items
		case outcomeSkipped:
			result.OrdersSkipped++
		case outcomeUnreadable:
			result.Unreadable++
		case outcomeHashInvalid:
			result.HashInvalid++
		default:
			result.Failed++
		}

		if out.warning != "" {
			if len(result.Warnings) < restoreMaxWarnings {
				result.Warnings = append(result.Warnings, out.warning)
			}
		}
	}

	result.FinishedAt = s.now().UTC()
	result.Seconds = result.FinishedAt.Sub(started).Seconds()
	if result.Seconds < 0 {
		result.Seconds = 0
	}

	log.Printf("[blockchain-restore] modo=%s dry_run=%v procesadas=%d creadas=%d reparadas=%d omitidas=%d ilegibles=%d hash_invalido=%d fallidas=%d",
		mode, req.DryRun, result.Processed, result.OrdersCreated, result.OrdersRepaired,
		result.OrdersSkipped, result.Unreadable, result.HashInvalid, result.Failed)

	return result, nil
}

// ---------------------------------------------------------------------------
// Selección de comandas
// ---------------------------------------------------------------------------

// loadRecords resuelve qué comandas procesar. Si el usuario eligió transacciones
// concretas se respetan; si no, se toma todo lo que falta restaurar.
func (s *blockchainRestoreService) loadRecords(req domain.BlockchainRestoreRequest, mode string, limit int) ([]*domain.BlockchainInvoiceRecord, error) {
	if len(req.TxHashes) > 0 {
		records, err := s.repo.GetRecordsByTxHashes(req.TxHashes)
		if err != nil {
			return nil, err
		}
		if len(records) > limit {
			records = records[:limit]
		}
		return records, nil
	}

	missingOnly := mode == domain.RestoreModeMissingOnly
	out := make([]*domain.BlockchainInvoiceRecord, 0, restorePageSize)
	offset := 0

	for len(out) < limit {
		batch, err := s.repo.ListRestorableRecords(missingOnly, restorePageSize, offset)
		if err != nil {
			return nil, err
		}
		if len(batch) == 0 {
			break
		}
		out = append(out, batch...)
		offset += len(batch)
		if len(batch) < restorePageSize {
			break
		}
	}

	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// Restauración de una comanda
// ---------------------------------------------------------------------------

// restoreOne aplica la política del modo pedido a una sola comanda.
func (s *blockchainRestoreService) restoreOne(rec *domain.BlockchainInvoiceRecord, mode string, dryRun bool) restoreOutcome {
	if rec == nil || rec.DecryptError != nil || len(rec.InvoiceJSON) == 0 {
		txHash := ""
		if rec != nil {
			txHash = rec.TxHash
		}
		return restoreOutcome{
			kind:    outcomeUnreadable,
			warning: fmt.Sprintf("Tx %s: la factura no se pudo leer, se omite", truncateForLog(txHash)),
		}
	}

	var invoice domain.BlockchainInvoice
	if err := json.Unmarshal(rec.InvoiceJSON, &invoice); err != nil {
		return restoreOutcome{
			kind:    outcomeUnreadable,
			warning: fmt.Sprintf("Tx %s: payload inválido (%s)", truncateForLog(rec.TxHash), err.Error()),
		}
	}

	// La integridad SIEMPRE se verifica en el servidor: no confiamos en el
	// campo cacheado.
	if !invoice.VerifyHash() {
		return restoreOutcome{
			kind:    outcomeHashInvalid,
			warning: fmt.Sprintf("Comanda %s: el hash de integridad no coincide, se omite por seguridad", invoice.OrderID),
		}
	}

	exists, err := s.orderExists(invoice.OrderID)
	if err != nil {
		return restoreOutcome{kind: outcomeFailed, warning: fmt.Sprintf("Comanda %s: %s", invoice.OrderID, err.Error())}
	}

	if exists {
		if mode != domain.RestoreModeDeepRepair {
			return restoreOutcome{kind: outcomeSkipped}
		}

		current, err := s.repo.CountOrderItems(invoice.OrderID)
		if err != nil {
			return restoreOutcome{kind: outcomeFailed, warning: fmt.Sprintf("Comanda %s: %s", invoice.OrderID, err.Error())}
		}
		if current == len(invoice.Items) {
			return restoreOutcome{kind: outcomeSkipped}
		}

		if dryRun {
			return restoreOutcome{kind: outcomeRepaired, items: len(invoice.Items)}
		}
		n, err := s.rebuildItems(&invoice)
		if err != nil {
			return restoreOutcome{kind: outcomeFailed, warning: fmt.Sprintf("Comanda %s: %s", invoice.OrderID, err.Error())}
		}
		return restoreOutcome{kind: outcomeRepaired, items: n}
	}

	if dryRun {
		return restoreOutcome{kind: outcomeCreated, items: len(invoice.Items)}
	}

	n, err := s.createOrder(&invoice, rec.TxHash)
	if err != nil {
		return restoreOutcome{kind: outcomeFailed, warning: fmt.Sprintf("Comanda %s: %s", invoice.OrderID, err.Error())}
	}
	return restoreOutcome{kind: outcomeCreated, items: n}
}

// createOrder inserta la orden y sus ítems. Nunca duplica: la llave es el ID.
func (s *blockchainRestoreService) createOrder(invoice *domain.BlockchainInvoice, txHash string) (int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	rollback := func(cause error) (int, error) {
		_ = tx.Rollback()
		return 0, cause
	}

	categoryID, err := ensureRecoveredCategory(tx)
	if err != nil {
		return rollback(err)
	}

	// Sin estos registros la FK de orders fallaría.
	if err := ensureUser(tx, invoice.WaiterID, invoice.WaiterName, "mesero"); err != nil {
		return rollback(fmt.Errorf("error asegurando mesero: %w", err))
	}
	if invoice.CashierID != nil {
		if err := ensureUser(tx, *invoice.CashierID, "cajero_restaurado", "cajero"); err != nil {
			return rollback(fmt.Errorf("error asegurando cajero: %w", err))
		}
	}

	tableID, err := ensureTable(tx, invoice.TableNumber)
	if err != nil {
		return rollback(fmt.Errorf("error asegurando mesa: %w", err))
	}

	ts := invoice.Timestamp
	if ts.IsZero() {
		ts = s.now().UTC()
	}

	var cashierID interface{}
	if invoice.CashierID != nil {
		cashierID = *invoice.CashierID
	}

	insertResult, err := tx.Exec(`
		INSERT INTO orders (
			id, waiter_id, cashier_id, table_id, table_number,
			status, total, order_type, created_at, updated_at,
			blockchain_tx_hash, blockchain_attempts
		) VALUES ($1, $2, $3, $4, $5, 'pagado', $6, $7, $8, $8, $9, 1)
		ON CONFLICT (id) DO NOTHING`,
		invoice.OrderID,
		invoice.WaiterID,
		cashierID,
		tableID,
		invoice.TableNumber,
		invoice.Total,
		orderTypeForTable(invoice.TableNumber),
		ts,
		txHash,
	)
	if err != nil {
		return rollback(fmt.Errorf("error insertando orden: %w", err))
	}
	if affected, _ := insertResult.RowsAffected(); affected == 0 {
		return rollback(errors.New("la orden ya existía (insertada en paralelo)"))
	}

	items, err := s.insertItems(tx, invoice, categoryID)
	if err != nil {
		return rollback(err)
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return items, nil
}

// rebuildItems reconstruye los ítems de una orden existente que quedó incompleta.
// Borra y vuelve a insertar dentro de la misma transacción: el resultado es
// exacto y no puede quedar duplicado.
func (s *blockchainRestoreService) rebuildItems(invoice *domain.BlockchainInvoice) (int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	rollback := func(cause error) (int, error) {
		_ = tx.Rollback()
		return 0, cause
	}

	categoryID, err := ensureRecoveredCategory(tx)
	if err != nil {
		return rollback(err)
	}

	if _, err := tx.Exec(`DELETE FROM order_items WHERE order_id = $1`, invoice.OrderID); err != nil {
		return rollback(fmt.Errorf("error limpiando ítems: %w", err))
	}

	items, err := s.insertItems(tx, invoice, categoryID)
	if err != nil {
		return rollback(err)
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return items, nil
}

// insertItems crea los ítems de la comanda, asegurando antes los platos,
// ingredientes y acompañamientos (creando placeholders solo si faltan).
func (s *blockchainRestoreService) insertItems(tx *sql.Tx, invoice *domain.BlockchainInvoice, categoryID uuid.UUID) (int, error) {
	count := 0
	for _, item := range invoice.Items {
		if err := ensureMenuItem(tx, item.MenuItemID, item.MenuItemName, item.PriceAtOrder, categoryID); err != nil {
			return count, fmt.Errorf("error asegurando plato %s: %w", item.MenuItemName, err)
		}

		customizations, err := buildCustomizations(tx, item)
		if err != nil {
			return count, fmt.Errorf("error reconstruyendo personalización de %s: %w", item.MenuItemName, err)
		}

		if _, err := tx.Exec(
			`INSERT INTO order_items (order_id, menu_item_id, quantity, price_at_order, notes, customizations, is_takeout)
			 VALUES ($1, $2, $3, $4, $5, $6, false)`,
			invoice.OrderID, item.MenuItemID, item.Quantity, item.PriceAtOrder, item.Notes, customizations,
		); err != nil {
			return count, fmt.Errorf("error insertando ítem %s: %w", item.MenuItemName, err)
		}
		count++
	}
	return count, nil
}

// orderExists evita duplicar órdenes ya presentes en la BD local.
func (s *blockchainRestoreService) orderExists(orderID uuid.UUID) (bool, error) {
	var exists bool
	err := s.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM orders WHERE id = $1)`, orderID).Scan(&exists)
	return exists, err
}

// orderTypeForTable deduce el tipo de orden por las mesas virtuales del esquema:
// 9999 es la mesa virtual de LLEVAR y 9998 la de DOMICILIOS.
func orderTypeForTable(tableNumber int) string {
	switch tableNumber {
	case domain.VirtualTableTakeout:
		return "llevar"
	case domain.VirtualTableDelivery:
		return "domicilio"
	default:
		return "mesa"
	}
}

// normalizeRestoreMode acota el modo pedido a los valores soportados.
func normalizeRestoreMode(mode string) string {
	switch strings.TrimSpace(mode) {
	case domain.RestoreModeDeepRepair:
		return domain.RestoreModeDeepRepair
	default:
		return domain.RestoreModeMissingOnly
	}
}

// truncateForLog acorta identificadores para los mensajes de advertencia.
func truncateForLog(value string) string {
	if len(value) > 18 {
		return value[:18] + "…"
	}
	return value
}
