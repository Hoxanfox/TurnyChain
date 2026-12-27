package repository

import (
	"database/sql"
	"fmt"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/google/uuid"
)

type ReceptionRepository interface {
	NextFolio() (string, error)
	Create(r *domain.Reception) error
	Update(r *domain.Reception) error
	GetByID(id uuid.UUID) (*domain.Reception, error)
	GetByFolio(folio string) (*domain.Reception, error)
	List(limit, offset int) ([]domain.Reception, int, error)
	SetStatus(id uuid.UUID, status string) error
	Confirm(id uuid.UUID) error
	ListBags(status, itemType, itemName string, limit, offset int) ([]domain.StockBag, int, error)
	ListBagItemNames() ([]string, error)
	SetBagStatus(bagID uuid.UUID, status string, movement domain.StockMovement) error
}

type receptionRepository struct{ db *sql.DB }

func NewReceptionRepository(db *sql.DB) ReceptionRepository { return &receptionRepository{db: db} }

// NextFolio genera el consecutivo "REC-<anio>-<consecutivo>".
func (r *receptionRepository) NextFolio() (string, error) {
	var folio string
	err := r.db.QueryRow(`
		SELECT 'REC-' || to_char(NOW(), 'YYYY') || '-' ||
			lpad((COALESCE((SELECT MAX(substring(folio from 10)::int) FROM receptions
				WHERE folio LIKE 'REC-' || to_char(NOW(), 'YYYY') || '-%'), 0) + 1)::text, 6, '0')
	`).Scan(&folio)
	return folio, err
}

func (r *receptionRepository) Create(rec *domain.Reception) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	err = tx.QueryRow(`
		INSERT INTO receptions (id, folio, status, received_by, supplier_name, temperature_c, photo_url, notes, created_at, confirmed_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		RETURNING id
	`, rec.ID, rec.Folio, rec.Status, rec.ReceivedBy, rec.SupplierName, rec.TemperatureC, rec.PhotoURL, rec.Notes, rec.CreatedAt, rec.ConfirmedAt).Scan(&rec.ID)
	if err != nil {
		return err
	}

	for i := range rec.Items {
		item := &rec.Items[i]
		item.ReceptionID = rec.ID
		if item.ID == uuid.Nil {
			item.ID = uuid.New()
		}
		_, err = tx.Exec(`
			INSERT INTO reception_items (id, reception_id, item_name, item_type, bag_count, total_weight_kg, notes)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
		`, item.ID, item.ReceptionID, item.ItemName, item.ItemType, item.BagCount, item.TotalWeightKg, item.Notes)
		if err != nil {
			return err
		}
		for j := range item.Weighings {
			w := &item.Weighings[j]
			w.ItemID = item.ID
			if w.ID == uuid.Nil {
				w.ID = uuid.New()
			}
			if w.Seq == 0 {
				w.Seq = j + 1
			}
			_, err = tx.Exec(`
				INSERT INTO reception_weighings (id, item_id, seq, weight_kg, label)
				VALUES ($1, $2, $3, $4, $5)
			`, w.ID, w.ItemID, w.Seq, w.WeightKg, w.Label)
			if err != nil {
				return err
			}
		}
	}

	return tx.Commit()
}

// Update reemplaza ítems y pesajes de una recepción en borrador.
func (r *receptionRepository) Update(rec *domain.Reception) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	result, err := tx.Exec(`
		UPDATE receptions
		SET supplier_name = $1, temperature_c = $2, photo_url = $3, notes = $4
		WHERE id = $5 AND status = $6
	`, rec.SupplierName, rec.TemperatureC, rec.PhotoURL, rec.Notes, rec.ID, domain.ReceptionStatusDraft)
	if err != nil {
		return err
	}
	updatedRows, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if updatedRows == 0 {
		return fmt.Errorf("la recepción no existe o ya no está en borrador")
	}

	if _, err = tx.Exec(`DELETE FROM reception_items WHERE reception_id = $1`, rec.ID); err != nil {
		return err
	}
	for i := range rec.Items {
		item := &rec.Items[i]
		item.ReceptionID = rec.ID
		item.ID = uuid.New()
		_, err = tx.Exec(`
			INSERT INTO reception_items (id, reception_id, item_name, item_type, bag_count, total_weight_kg, notes)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
		`, item.ID, item.ReceptionID, item.ItemName, item.ItemType, item.BagCount, item.TotalWeightKg, item.Notes)
		if err != nil {
			return err
		}
		for j := range item.Weighings {
			w := &item.Weighings[j]
			w.ItemID = item.ID
			w.ID = uuid.New()
			w.Seq = j + 1
			_, err = tx.Exec(`
				INSERT INTO reception_weighings (id, item_id, seq, weight_kg, label)
				VALUES ($1, $2, $3, $4, $5)
			`, w.ID, w.ItemID, w.Seq, w.WeightKg, w.Label)
			if err != nil {
				return err
			}
		}
	}

	return tx.Commit()
}

func scanReception(row interface{ Scan(...interface{}) error }, rec *domain.Reception) error {
	return row.Scan(&rec.ID, &rec.Folio, &rec.Status, &rec.ReceivedBy, &rec.ReceivedByName,
		&rec.SupplierName, &rec.TemperatureC, &rec.PhotoURL, &rec.Notes, &rec.CreatedAt, &rec.ConfirmedAt)
}

const receptionSelect = `
	SELECT r.id, r.folio, r.status, r.received_by, COALESCE(u.username, ''),
		r.supplier_name, r.temperature_c, COALESCE(r.photo_url, ''), COALESCE(r.notes, ''),
		r.created_at, r.confirmed_at
	FROM receptions r
	LEFT JOIN users u ON u.id = r.received_by
`

func (r *receptionRepository) GetByID(id uuid.UUID) (*domain.Reception, error) {
	return r.getBy("r.id", id)
}

func (r *receptionRepository) GetByFolio(folio string) (*domain.Reception, error) {
	return r.getBy("r.folio", folio)
}

func (r *receptionRepository) getBy(column string, value interface{}) (*domain.Reception, error) {
	rec := &domain.Reception{}
	if err := scanReception(r.db.QueryRow(receptionSelect+" WHERE "+column+" = $1", value), rec); err != nil {
		return nil, err
	}

	itemRows, err := r.db.Query(`
		SELECT id, reception_id, item_name, item_type, bag_count, total_weight_kg, COALESCE(notes, '')
		FROM reception_items WHERE reception_id = $1 ORDER BY item_name
	`, rec.ID)
	if err != nil {
		return nil, err
	}
	defer itemRows.Close()

	items := make([]domain.ReceptionItem, 0)
	for itemRows.Next() {
		var item domain.ReceptionItem
		if err := itemRows.Scan(&item.ID, &item.ReceptionID, &item.ItemName, &item.ItemType,
			&item.BagCount, &item.TotalWeightKg, &item.Notes); err != nil {
			return nil, err
		}
		items = append(items, item)
	}

	for i := range items {
		wRows, err := r.db.Query(`
			SELECT id, item_id, seq, weight_kg, COALESCE(label, '')
			FROM reception_weighings WHERE item_id = $1 ORDER BY seq
		`, items[i].ID)
		if err != nil {
			return nil, err
		}
		weighings := make([]domain.ReceptionWeighing, 0)
		for wRows.Next() {
			var w domain.ReceptionWeighing
			if err := wRows.Scan(&w.ID, &w.ItemID, &w.Seq, &w.WeightKg, &w.Label); err != nil {
				wRows.Close()
				return nil, err
			}
			weighings = append(weighings, w)
		}
		wRows.Close()
		items[i].Weighings = weighings
	}

	rec.Items = items
	return rec, nil
}

func (r *receptionRepository) List(limit, offset int) ([]domain.Reception, int, error) {
	var total int
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM receptions`).Scan(&total); err != nil {
		return nil, 0, err
	}

	rows, err := r.db.Query(receptionSelect+` ORDER BY r.created_at DESC LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]domain.Reception, 0)
	for rows.Next() {
		var rec domain.Reception
		if err := scanReception(rows, &rec); err != nil {
			return nil, 0, err
		}
		list = append(list, rec)
	}
	return list, total, nil
}

func (r *receptionRepository) SetStatus(id uuid.UUID, status string) error {
	_, err := r.db.Exec(`UPDATE receptions SET status = $1 WHERE id = $2`, status, id)
	return err
}

// Confirm marca la recepción como confirmada: cada pesaje se convierte en una
// bolsa/pieza del inventario (entrada) lista para usar.
func (r *receptionRepository) Confirm(id uuid.UUID) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	res, err := tx.Exec(`
		UPDATE receptions
		SET status = $1, confirmed_at = $2
		WHERE id = $3 AND status = $4
	`, domain.ReceptionStatusConfirmed, time.Now(), id, domain.ReceptionStatusDraft)
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return fmt.Errorf("la recepción no existe o ya fue confirmada")
	}

	rows, err := tx.Query(`
		SELECT i.item_name, i.item_type, w.weight_kg
		FROM reception_weighings w
		JOIN reception_items i ON i.id = w.item_id
		WHERE i.reception_id = $1
		ORDER BY i.item_name, w.seq
	`, id)
	if err != nil {
		return err
	}

	type bagRow struct {
		name, itemType string
		weight         float64
	}
	bags := make([]bagRow, 0)
	for rows.Next() {
		var b bagRow
		if err := rows.Scan(&b.name, &b.itemType, &b.weight); err != nil {
			rows.Close()
			return err
		}
		bags = append(bags, b)
	}
	rows.Close()

	for _, b := range bags {
		bagID := uuid.New()
		_, err = tx.Exec(`
			INSERT INTO stock_bags (id, reception_id, item_name, item_type, weight_kg, status, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, now(), now())
		`, bagID, id, b.name, b.itemType, b.weight, domain.BagStatusAvailable)
		if err != nil {
			return err
		}
		_, err = tx.Exec(`
			INSERT INTO stock_movements (id, bag_id, movement, weight_kg, reason, created_at)
			VALUES ($1, $2, 'in', $3, 'recepción confirmada', now())
		`, uuid.New(), bagID, b.weight)
		if err != nil {
			return err
		}
	}

	return tx.Commit()
}

func (r *receptionRepository) ListBags(status, itemType, itemName string, limit, offset int) ([]domain.StockBag, int, error) {
	where := `WHERE 1=1`
	args := []interface{}{}
	argPos := 1
	if status != "" {
		where += fmt.Sprintf(` AND status = $%d`, argPos)
		args = append(args, status)
		argPos++
	}
	if itemType != "" {
		where += fmt.Sprintf(` AND item_type = $%d`, argPos)
		args = append(args, itemType)
		argPos++
	}
	if itemName != "" {
		// Filtro por producto/corte real (COSTILLA, PANCETA...), no por tipo.
		where += fmt.Sprintf(` AND b.item_name = $%d`, argPos)
		args = append(args, itemName)
		argPos++
	}

	var total int
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM stock_bags b `+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	args = append(args, limit, offset)
	rows, err := r.db.Query(fmt.Sprintf(`
		SELECT b.id, b.reception_id, COALESCE(r.folio, ''), b.item_name, b.item_type,
			b.weight_kg, COALESCE(b.lot, ''), b.status, b.created_at
		FROM stock_bags b
		LEFT JOIN receptions r ON r.id = b.reception_id
		%s
		ORDER BY b.created_at DESC
		LIMIT $%d OFFSET $%d
	`, where, argPos, argPos+1), args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	list := make([]domain.StockBag, 0)
	for rows.Next() {
		var bag domain.StockBag
		if err := rows.Scan(&bag.ID, &bag.ReceptionID, &bag.Folio, &bag.ItemName, &bag.ItemType,
			&bag.WeightKg, &bag.Lot, &bag.Status, &bag.CreatedAt); err != nil {
			return nil, 0, err
		}
		list = append(list, bag)
	}
	return list, total, nil
}

// ListBagItemNames devuelve los productos/cortes distintos que hay en bodega
// (para el filtro por producto del panel).
func (r *receptionRepository) ListBagItemNames() ([]string, error) {
	rows, err := r.db.Query(`SELECT DISTINCT item_name FROM stock_bags WHERE item_name <> '' ORDER BY item_name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	names := make([]string, 0)
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, nil
}

// SetBagStatus cambia el estado de una bolsa y registra el movimiento.
func (r *receptionRepository) SetBagStatus(bagID uuid.UUID, status string, movement domain.StockMovement) error {
	tx, err := r.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	res, err := tx.Exec(`UPDATE stock_bags SET status = $1, updated_at = now() WHERE id = $2`, status, bagID)
	if err != nil {
		return err
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		return fmt.Errorf("la bolsa no existe")
	}

	// El peso del movimiento es el peso de la bolsa salvo que se indique otro.
	if movement.WeightKg <= 0 {
		if err := tx.QueryRow(`SELECT weight_kg FROM stock_bags WHERE id = $1`, bagID).Scan(&movement.WeightKg); err != nil {
			return err
		}
	}

	movement.ID = uuid.New()
	movement.BagID = &bagID
	movement.CreatedAt = time.Now()
	_, err = tx.Exec(`
		INSERT INTO stock_movements (id, bag_id, movement, weight_kg, reason, created_by, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, movement.ID, movement.BagID, movement.Movement, movement.WeightKg, movement.Reason, movement.CreatedBy, movement.CreatedAt)
	if err != nil {
		return err
	}

	return tx.Commit()
}
