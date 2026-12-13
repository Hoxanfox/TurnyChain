package service

import (
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

type BackupService interface {
	ExportCatalogBackup() (*domain.CatalogBackup, error)
	ImportCatalogBackup(backup *domain.CatalogBackup) (*domain.CatalogRestoreResult, error)
	// PreviewBlockchainOrders escanea los eventos del contrato, desencripta las facturas
	// y las compara contra la BD local (existen / faltan).
	PreviewBlockchainOrders(fromBlock, toBlock *uint64) (*domain.BlockchainOrdersBackup, error)
	// RestoreBlockchainOrders inserta en la BD local las comandas que están en el
	// backup (leído de la blockchain o subido como archivo JSON).
	RestoreBlockchainOrders(backup *domain.BlockchainOrdersBackup) (*domain.BlockchainOrdersRestoreResult, error)
}

type backupService struct {
	db         *sql.DB
	blockchain BlockchainService
}

func NewBackupService(db *sql.DB, blockchain BlockchainService) BackupService {
	return &backupService{db: db, blockchain: blockchain}
}

func (s *backupService) ExportCatalogBackup() (*domain.CatalogBackup, error) {
	users, err := s.getUsers()
	if err != nil {
		return nil, err
	}

	tables, err := s.getTables()
	if err != nil {
		return nil, err
	}

	stations, err := s.getStations()
	if err != nil {
		return nil, err
	}

	printers, err := s.getPrinters()
	if err != nil {
		return nil, err
	}

	categories, err := s.getCategories()
	if err != nil {
		return nil, err
	}

	ingredients, err := s.getIngredients()
	if err != nil {
		return nil, err
	}

	accompaniments, err := s.getAccompaniments()
	if err != nil {
		return nil, err
	}

	menuItems, err := s.getMenuItems()
	if err != nil {
		return nil, err
	}

	ingByMenu, err := s.getIngredientIDsByMenuItem()
	if err != nil {
		return nil, err
	}

	accByMenu, err := s.getAccompanimentIDsByMenuItem()
	if err != nil {
		return nil, err
	}

	for i := range menuItems {
		menuID := menuItems[i].ID
		menuItems[i].IngredientIDs = ingByMenu[menuID]
		menuItems[i].AccompanimentIDs = accByMenu[menuID]
	}

	backup := &domain.CatalogBackup{
		Version:        "catalog-backup-v1",
		GeneratedAt:    time.Now().UTC(),
		Users:          users,
		Tables:         tables,
		Stations:       stations,
		Printers:       printers,
		Categories:     categories,
		Ingredients:    ingredients,
		Accompaniments: accompaniments,
		MenuItems:      menuItems,
	}

	return backup, nil
}

func (s *backupService) ImportCatalogBackup(backup *domain.CatalogBackup) (*domain.CatalogRestoreResult, error) {
	if backup == nil {
		return nil, errors.New("backup payload is required")
	}

	if strings.TrimSpace(backup.Version) == "" {
		return nil, errors.New("backup version is required")
	}

	if !strings.HasPrefix(backup.Version, "catalog-backup-v") {
		return nil, fmt.Errorf("unsupported backup version: %s", backup.Version)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}

	rollback := func(cause error) (*domain.CatalogRestoreResult, error) {
		_ = tx.Rollback()
		return nil, cause
	}

	cleanupStatements := []string{
		`DELETE FROM order_items`,
		`DELETE FROM orders`,
		`DELETE FROM menu_item_ingredients`,
		`DELETE FROM menu_item_accompaniments`,
		`DELETE FROM menu_items`,
		`DELETE FROM categories`,
		`DELETE FROM printers`,
		`DELETE FROM stations`,
		`DELETE FROM ingredients`,
		`DELETE FROM accompaniments`,
		`DELETE FROM tables`,
	}

	for _, stmt := range cleanupStatements {
		if _, err := tx.Exec(stmt); err != nil {
			return rollback(err)
		}
	}

	result := &domain.CatalogRestoreResult{
		UsersSkipped: len(backup.Users),
		Warning:      "Users were skipped during restore because password hashes are not included in exported backups.",
	}

	for _, t := range backup.Tables {
		if _, err := tx.Exec(
			`INSERT INTO tables (id, table_number, is_active) VALUES ($1, $2, $3)`,
			t.ID,
			t.TableNumber,
			t.IsActive,
		); err != nil {
			return rollback(err)
		}
		result.TablesImported++
	}

	now := time.Now().UTC()
	for _, st := range backup.Stations {
		createdAt := st.CreatedAt
		if createdAt.IsZero() {
			createdAt = now
		}

		if _, err := tx.Exec(
			`INSERT INTO stations (id, name, description, is_active, created_at) VALUES ($1, $2, $3, $4, $5)`,
			st.ID,
			st.Name,
			st.Description,
			st.IsActive,
			createdAt,
		); err != nil {
			return rollback(err)
		}
		result.StationsImported++
	}

	for _, p := range backup.Printers {
		createdAt := p.CreatedAt
		if createdAt.IsZero() {
			createdAt = now
		}

		if _, err := tx.Exec(
			`INSERT INTO printers (id, name, ip_address, port, printer_type, station_id, is_active, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			p.ID,
			p.Name,
			p.IPAddress,
			p.Port,
			p.PrinterType,
			p.StationID,
			p.IsActive,
			createdAt,
		); err != nil {
			return rollback(err)
		}
		result.PrintersImported++
	}

	for _, c := range backup.Categories {
		if _, err := tx.Exec(
			`INSERT INTO categories (id, name, station_id) VALUES ($1, $2, $3)`,
			c.ID,
			c.Name,
			c.StationID,
		); err != nil {
			return rollback(err)
		}
		result.CategoriesImported++
	}

	for _, ing := range backup.Ingredients {
		if _, err := tx.Exec(
			`INSERT INTO ingredients (id, name) VALUES ($1, $2)`,
			ing.ID,
			ing.Name,
		); err != nil {
			return rollback(err)
		}
		result.IngredientsImported++
	}

	for _, acc := range backup.Accompaniments {
		if _, err := tx.Exec(
			`INSERT INTO accompaniments (id, name, price) VALUES ($1, $2, $3)`,
			acc.ID,
			acc.Name,
			acc.Price,
		); err != nil {
			return rollback(err)
		}
		result.AccompanimentsImported++
	}

	for _, item := range backup.MenuItems {
		if _, err := tx.Exec(
			`INSERT INTO menu_items (id, name, description, price, category_id, is_available, order_count) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			item.ID,
			item.Name,
			item.Description,
			item.Price,
			item.CategoryID,
			item.IsAvailable,
			item.OrderCount,
		); err != nil {
			return rollback(err)
		}
		result.MenuItemsImported++

		for _, ingID := range item.IngredientIDs {
			if _, err := tx.Exec(
				`INSERT INTO menu_item_ingredients (menu_item_id, ingredient_id) VALUES ($1, $2)`,
				item.ID,
				ingID,
			); err != nil {
				return rollback(err)
			}
			result.MenuIngredientLinksImported++
		}

		for _, accID := range item.AccompanimentIDs {
			if _, err := tx.Exec(
				`INSERT INTO menu_item_accompaniments (menu_item_id, accompaniment_id) VALUES ($1, $2)`,
				item.ID,
				accID,
			); err != nil {
				return rollback(err)
			}
			result.MenuAccompanimentLinksCount++
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return result, nil
}

func (s *backupService) getUsers() ([]domain.BackupUser, error) {
	rows, err := s.db.Query(`SELECT id, username, role, is_active FROM users ORDER BY username`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	users := make([]domain.BackupUser, 0)
	for rows.Next() {
		var u domain.BackupUser
		if err := rows.Scan(&u.ID, &u.Username, &u.Role, &u.IsActive); err != nil {
			return nil, err
		}
		users = append(users, u)
	}

	return users, nil
}

func (s *backupService) getTables() ([]domain.Table, error) {
	rows, err := s.db.Query(`SELECT id, table_number, is_active FROM tables ORDER BY table_number`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	tables := make([]domain.Table, 0)
	for rows.Next() {
		var t domain.Table
		if err := rows.Scan(&t.ID, &t.TableNumber, &t.IsActive); err != nil {
			return nil, err
		}
		tables = append(tables, t)
	}

	return tables, nil
}

func (s *backupService) getStations() ([]domain.Station, error) {
	rows, err := s.db.Query(`SELECT id, name, description, is_active, created_at FROM stations ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	stations := make([]domain.Station, 0)
	for rows.Next() {
		var st domain.Station
		var description sql.NullString
		if err := rows.Scan(&st.ID, &st.Name, &description, &st.IsActive, &st.CreatedAt); err != nil {
			return nil, err
		}
		if description.Valid {
			st.Description = description.String
		}
		stations = append(stations, st)
	}

	return stations, nil
}

func (s *backupService) getPrinters() ([]domain.Printer, error) {
	rows, err := s.db.Query(`
		SELECT id, name, ip_address, port, printer_type, station_id, is_active, created_at
		FROM printers
		ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	printers := make([]domain.Printer, 0)
	for rows.Next() {
		var p domain.Printer
		if err := rows.Scan(&p.ID, &p.Name, &p.IPAddress, &p.Port, &p.PrinterType, &p.StationID, &p.IsActive, &p.CreatedAt); err != nil {
			return nil, err
		}
		printers = append(printers, p)
	}

	return printers, nil
}

func (s *backupService) getCategories() ([]domain.Category, error) {
	rows, err := s.db.Query(`SELECT id, name, station_id FROM categories ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	categories := make([]domain.Category, 0)
	for rows.Next() {
		var c domain.Category
		if err := rows.Scan(&c.ID, &c.Name, &c.StationID); err != nil {
			return nil, err
		}
		categories = append(categories, c)
	}

	return categories, nil
}

func (s *backupService) getIngredients() ([]domain.Ingredient, error) {
	rows, err := s.db.Query(`SELECT id, name FROM ingredients ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ingredients := make([]domain.Ingredient, 0)
	for rows.Next() {
		var ing domain.Ingredient
		if err := rows.Scan(&ing.ID, &ing.Name); err != nil {
			return nil, err
		}
		ingredients = append(ingredients, ing)
	}

	return ingredients, nil
}

func (s *backupService) getAccompaniments() ([]domain.Accompaniment, error) {
	rows, err := s.db.Query(`SELECT id, name, price FROM accompaniments ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	accompaniments := make([]domain.Accompaniment, 0)
	for rows.Next() {
		var acc domain.Accompaniment
		if err := rows.Scan(&acc.ID, &acc.Name, &acc.Price); err != nil {
			return nil, err
		}
		accompaniments = append(accompaniments, acc)
	}

	return accompaniments, nil
}

func (s *backupService) getMenuItems() ([]domain.BackupMenuItem, error) {
	rows, err := s.db.Query(`
		SELECT id, name, description, price, category_id, is_available, order_count
		FROM menu_items
		ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]domain.BackupMenuItem, 0)
	for rows.Next() {
		var item domain.BackupMenuItem
		if err := rows.Scan(&item.ID, &item.Name, &item.Description, &item.Price, &item.CategoryID, &item.IsAvailable, &item.OrderCount); err != nil {
			return nil, err
		}
		item.IngredientIDs = make([]uuid.UUID, 0)
		item.AccompanimentIDs = make([]uuid.UUID, 0)
		items = append(items, item)
	}

	return items, nil
}

func (s *backupService) getIngredientIDsByMenuItem() (map[uuid.UUID][]uuid.UUID, error) {
	rows, err := s.db.Query(`SELECT menu_item_id, ingredient_id FROM menu_item_ingredients`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	rel := make(map[uuid.UUID][]uuid.UUID)
	for rows.Next() {
		var menuItemID uuid.UUID
		var ingredientID uuid.UUID
		if err := rows.Scan(&menuItemID, &ingredientID); err != nil {
			return nil, err
		}
		rel[menuItemID] = append(rel[menuItemID], ingredientID)
	}

	for menuID := range rel {
		sort.Slice(rel[menuID], func(i, j int) bool {
			return rel[menuID][i].String() < rel[menuID][j].String()
		})
	}

	return rel, nil
}

func (s *backupService) getAccompanimentIDsByMenuItem() (map[uuid.UUID][]uuid.UUID, error) {
	rows, err := s.db.Query(`SELECT menu_item_id, accompaniment_id FROM menu_item_accompaniments`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	rel := make(map[uuid.UUID][]uuid.UUID)
	for rows.Next() {
		var menuItemID uuid.UUID
		var accompanimentID uuid.UUID
		if err := rows.Scan(&menuItemID, &accompanimentID); err != nil {
			return nil, err
		}
		rel[menuItemID] = append(rel[menuItemID], accompanimentID)
	}

	for menuID := range rel {
		sort.Slice(rel[menuID], func(i, j int) bool {
			return rel[menuID][i].String() < rel[menuID][j].String()
		})
	}

	return rel, nil
}

// ============================================================
// Respaldo y recuperación de comandas desde Blockchain
// ============================================================

// blockchainRpcMaxBlockSpan es el rango máximo de bloques por llamada a eth_getLogs.
// Los nodos RPC gratuitos (Alchemy/QuickNode/Infura, etc.) rechazan rangos mayores a
// ~10 bloques, así que paginamos en ventanas de 10 bloques inclusivos.
const (
	blockchainRpcMaxBlockSpan = uint64(10)
	// Si el usuario no especifica from_block, solo escaneamos los últimos 100 bloques
	// (10 peticiones de 10 bloques) y complementamos con los tx_hash de la BD local.
	blockchainDefaultLookbackBlocks = uint64(100)
	// Tope de seguridad de bloques a escanear en una sola petición HTTP para no
	// saturar el RPC ni dejar el request colgado.
	blockchainMaxTotalBlocksPerScan = uint64(1000)
	// Máximo de receipts a leer por consulta (los hashes registrados en la BD que
	// no estaban dentro del rango escaneado). Se leen los más recientes primero.
	blockchainKnownTxMaxFetch = 200
	// Lecturas de receipts en paralelo: una BD con miles de órdenes notarizadas
	// no debe tardar minutos en armar el preview.
	blockchainKnownTxConcurrency = 8
)

// isBlockRangeLimitError detecta cuando el nodo RPC rechaza eth_getLogs por
// rango de bloques excesivo (mensaje típico: "block range is too large",
// "up to a 10 block range", "max results", etc.).
func isBlockRangeLimitError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "block range") ||
		strings.Contains(msg, "range is too large") ||
		strings.Contains(msg, "10 block") ||
		strings.Contains(msg, "max results") ||
		strings.Contains(msg, "query returned more than") ||
		strings.Contains(msg, "too many results")
}

// getKnownBlockchainTxHashes obtiene los blockchain_tx_hash registrados en la BD
// local, del más reciente al más antiguo. limit <= 0 significa sin límite.
// Devuelve también el total de hashes existentes para poder reportar cuántos
// quedaron fuera del tope.
func (s *backupService) getKnownBlockchainTxHashes(limit int) ([]string, int, error) {
	var total int
	if err := s.db.QueryRow(`
		SELECT COUNT(DISTINCT TRIM(blockchain_tx_hash))
		FROM orders
		WHERE blockchain_tx_hash IS NOT NULL AND TRIM(blockchain_tx_hash) <> ''`).Scan(&total); err != nil {
		return nil, 0, err
	}
	if total == 0 {
		return []string{}, 0, nil
	}

	query := `
		SELECT TRIM(blockchain_tx_hash)
		FROM orders
		WHERE blockchain_tx_hash IS NOT NULL AND TRIM(blockchain_tx_hash) <> ''
		GROUP BY 1
		ORDER BY MAX(updated_at) DESC`
	args := []interface{}{}
	if limit > 0 {
		query += ` LIMIT $1::int`
		args = append(args, limit)
	}

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	hashes := make([]string, 0)
	for rows.Next() {
		var h string
		if err := rows.Scan(&h); err != nil {
			return nil, 0, err
		}
		hashes = append(hashes, h)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	return hashes, total, nil
}

// PreviewBlockchainOrders obtiene las comandas notarizadas combinando dos fuentes:
//
//  1) Escaneo por bloques en ventanas de máximo 10 bloques (compatible con RPC
//     gratuitos que limitan eth_getLogs). Si el RPC aún rechaza el rango, se
//     reduce la ventana a la mitad automáticamente (hasta 1 bloque).
//  2) Lectura directa por eth_getTransactionReceipt de los blockchain_tx_hash
//     guardados en la BD local, que no sufre el límite de rango de bloques y
//     permite recuperar comandas notarizadas en bloques antiguos.
//
// Se deduplica por tx_hash y se respeta el rango [from_block, to_block] si el
// usuario lo indicó explícitamente.
func (s *backupService) PreviewBlockchainOrders(fromBlock, toBlock *uint64) (*domain.BlockchainOrdersBackup, error) {
	if s.blockchain == nil {
		return nil, errors.New("servicio de blockchain no disponible (falta configurar RPC, wallet o contrato)")
	}

	contractAddr, chainID := s.blockchain.ChainInfo()

	latest, err := s.blockchain.LatestBlockNumber()
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer el último bloque de la red: %w", err)
	}

	end := latest
	if toBlock != nil && *toBlock < latest {
		end = *toBlock
	}

	var start uint64
	if fromBlock != nil {
		start = *fromBlock
	} else if end > blockchainDefaultLookbackBlocks {
		// Por defecto: últimos 100 bloques (10 llamadas de 10 bloques).
		start = end - blockchainDefaultLookbackBlocks + 1
	} else {
		start = 0
	}

	if start > end {
		return nil, errors.New("el bloque inicial es mayor al bloque final")
	}

	// Con un tope de 1000 bloques por consulta se hacen como máximo 100 llamadas
	// al RPC; más allá de eso, el usuario debe acotar el rango explícitamente.
	if end-start+1 > blockchainMaxTotalBlocksPerScan {
		return nil, fmt.Errorf(
			"el rango solicitado (%d bloques, de %d a %d) supera el máximo permitido por consulta (%d bloques) por el límite de 10 bloques por petición del nodo RPC. Acota el rango de bloques",
			end-start+1, start, end, blockchainMaxTotalBlocksPerScan,
		)
	}

	seenTx := make(map[string]bool)
	all := make([]domain.NotarizedBlockchainLog, 0)

	// 1) Escaneo por bloques en ventanas de máximo 10 bloques (adaptativo).
	step := blockchainRpcMaxBlockSpan
	for cursor := start; cursor <= end; {
		pageEnd := cursor + step - 1
		if pageEnd > end {
			pageEnd = end
		}

		logs, pageErr := s.blockchain.FetchNotarizedInvoices(
			new(big.Int).SetUint64(cursor),
			new(big.Int).SetUint64(pageEnd),
		)
		if pageErr != nil {
			// Si el RPC rechaza el tamaño del rango y aún podemos reducirlo,
			// probamos con la mitad de la ventana.
			if isBlockRangeLimitError(pageErr) && step > 1 {
				step = step / 2
				continue
			}
			return nil, fmt.Errorf("error leyendo bloques %d-%d: %w", cursor, pageEnd, pageErr)
		}

		for _, entry := range logs {
			key := strings.ToLower(entry.TxHash)
			if !seenTx[key] {
				seenTx[key] = true
				all = append(all, entry)
			}
		}
		cursor = pageEnd + 1
	}

	// 2) Complementar con los tx_hash conocidos en la BD local vía
	//    eth_getTransactionReceipt (sin límite de rango de bloques). Se leen en
	//    paralelo y con tope para no saturar el RPC ni colgar la petición HTTP.
	knownTotal := 0
	knownFetched := 0
	if knownHashes, total, hErr := s.getKnownBlockchainTxHashes(blockchainKnownTxMaxFetch); hErr == nil {
		knownTotal = total
		knownFetched = len(knownHashes)

		entries := make([]*domain.NotarizedBlockchainLog, len(knownHashes))
		sem := make(chan struct{}, blockchainKnownTxConcurrency)
		var wg sync.WaitGroup
		for i, txHash := range knownHashes {
			wg.Add(1)
			go func(idx int, hash string) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()

				entry, recErr := s.blockchain.FetchNotarizedInvoiceByTxHash(hash)
				if recErr == nil && entry != nil {
					entries[idx] = entry
				}
			}(i, txHash)
		}
		wg.Wait()

		for _, entry := range entries {
			if entry == nil {
				continue
			}
			key := strings.ToLower(entry.TxHash)
			if seenTx[key] {
				continue
			}
			// Si el usuario filtró explícitamente por rango, respetar ese filtro.
			if fromBlock != nil && entry.BlockNumber < *fromBlock {
				continue
			}
			if toBlock != nil && entry.BlockNumber > *toBlock {
				continue
			}
			seenTx[key] = true
			all = append(all, *entry)
		}
	}
	knownOrdersSkipped := knownTotal - knownFetched
	if knownOrdersSkipped < 0 {
		knownOrdersSkipped = 0
	}

	// Ordenar por bloque descendente (más recientes primero).
	sort.Slice(all, func(i, j int) bool {
		return all[i].BlockNumber > all[j].BlockNumber
	})

	// Cruzar contra la BD local para saber cuáles existen y cuáles faltan
	orderIDs := make([]string, 0, len(all))
	for _, entry := range all {
		if entry.Invoice != nil {
			orderIDs = append(orderIDs, entry.Invoice.OrderID.String())
		}
	}
	existing, err := s.getExistingOrderIDs(orderIDs)
	if err != nil {
		return nil, fmt.Errorf("error consultando órdenes existentes: %w", err)
	}

	backup := &domain.BlockchainOrdersBackup{
		Version:            "blockchain-orders-backup-v1",
		GeneratedAt:        time.Now().UTC(),
		ContractAddress:    contractAddr,
		ChainID:            chainID,
		TotalOnChain:       len(all),
		Invoices:           all,
		KnownOrdersSkipped: knownOrdersSkipped,
	}

	for i := range all {
		if all[i].DecryptError != "" || all[i].Invoice == nil {
			backup.DecryptErrors++
			continue
		}
		if existing[all[i].Invoice.OrderID] {
			all[i].ExistsInDB = true
			backup.ExistingInDB++
		} else {
			backup.MissingInDB++
		}
	}

	return backup, nil
}

func (s *backupService) getExistingOrderIDs(ids []string) (map[uuid.UUID]bool, error) {
	existing := make(map[uuid.UUID]bool)
	if len(ids) == 0 {
		return existing, nil
	}

	rows, err := s.db.Query(`SELECT id FROM orders WHERE id = ANY($1)`, pq.Array(ids))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		existing[id] = true
	}
	return existing, nil
}

// RestoreBlockchainOrders reconstruye en la BD local las comandas que están en el backup
// (de la blockchain o de un archivo JSON) y aún no existen. Nunca duplica: usa ON CONFLICT.
func (s *backupService) RestoreBlockchainOrders(backup *domain.BlockchainOrdersBackup) (*domain.BlockchainOrdersRestoreResult, error) {
	if backup == nil || len(backup.Invoices) == 0 {
		return nil, errors.New("no hay comandas para restaurar")
	}

	result := &domain.BlockchainOrdersRestoreResult{
		TotalProcessed: len(backup.Invoices),
		Warnings:       make([]string, 0),
	}

	// Determinar cuáles ya existen en la BD local
	orderIDs := make([]string, 0, len(backup.Invoices))
	for _, entry := range backup.Invoices {
		if entry.Invoice != nil {
			orderIDs = append(orderIDs, entry.Invoice.OrderID.String())
		}
	}
	existing, err := s.getExistingOrderIDs(orderIDs)
	if err != nil {
		return nil, err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	rollback := func(cause error) (*domain.BlockchainOrdersRestoreResult, error) {
		_ = tx.Rollback()
		return nil, cause
	}

	recoveredCategoryID, err := ensureRecoveredCategory(tx)
	if err != nil {
		return rollback(err)
	}

	for _, entry := range backup.Invoices {
		if entry.Invoice == nil || entry.DecryptError != "" {
			result.DecryptFailed++
			result.Warnings = append(result.Warnings, fmt.Sprintf("Tx %s: no se pudo leer la factura (%s)", entry.TxHash, entry.DecryptError))
			continue
		}
		invoice := entry.Invoice

		// La integridad SIEMPRE se verifica en el servidor: no confiamos en el campo
		// hash_verified que viaja en el archivo.
		if !invoice.VerifyHash() {
			result.Warnings = append(result.Warnings, fmt.Sprintf("Comanda %s: el hash de integridad NO coincide, se omite por seguridad", invoice.OrderID))
			continue
		}

		if existing[invoice.OrderID] {
			result.OrdersSkipped++
			continue
		}

		// 1. Asegurar usuarios (mesero y cajero) — sin ellos la FK de orders fallaría
		if err := ensureUser(tx, invoice.WaiterID, invoice.WaiterName, "mesero"); err != nil {
			return rollback(fmt.Errorf("comanda %s: error creando mesero: %w", invoice.OrderID, err))
		}
		if invoice.CashierID != nil {
			if err := ensureUser(tx, *invoice.CashierID, "cajero_restaurado", "cajero"); err != nil {
				return rollback(fmt.Errorf("comanda %s: error creando cajero: %w", invoice.OrderID, err))
			}
		}

		// 2. Asegurar la mesa
		tableID, err := ensureTable(tx, invoice.TableNumber)
		if err != nil {
			return rollback(fmt.Errorf("comanda %s: error creando mesa %d: %w", invoice.OrderID, invoice.TableNumber, err))
		}

		// 3. Insertar la orden (nunca duplica)
		var cashierID interface{}
		if invoice.CashierID != nil {
			cashierID = *invoice.CashierID
		}
		ts := invoice.Timestamp
		if ts.IsZero() {
			ts = time.Now().UTC()
		}
		insertResult, err := tx.Exec(`
			INSERT INTO orders (id, waiter_id, cashier_id, table_id, table_number, status, total, order_type, created_at, updated_at, blockchain_tx_hash, blockchain_attempts)
			VALUES ($1, $2, $3, $4, $5, 'pagado', $6, 'mesa', $7, $8, $9, 1)
			ON CONFLICT (id) DO NOTHING`,
			invoice.OrderID, invoice.WaiterID, cashierID, tableID, invoice.TableNumber, invoice.Total, ts, ts, entry.TxHash,
		)
		if err != nil {
			return rollback(fmt.Errorf("comanda %s: error insertando orden: %w", invoice.OrderID, err))
		}
		if affected, _ := insertResult.RowsAffected(); affected == 0 {
			result.OrdersSkipped++
			continue
		}

		// 4. Insertar los items de la comanda
		for _, item := range invoice.Items {
			if err := ensureMenuItem(tx, item.MenuItemID, item.MenuItemName, item.PriceAtOrder, recoveredCategoryID); err != nil {
				return rollback(fmt.Errorf("comanda %s: error creando plato %s: %w", invoice.OrderID, item.MenuItemID, err))
			}

			customizations, err := buildCustomizations(tx, item)
			if err != nil {
				return rollback(fmt.Errorf("comanda %s: error reconstruyendo personalización: %w", invoice.OrderID, err))
			}

			_, err = tx.Exec(
				`INSERT INTO order_items (order_id, menu_item_id, quantity, price_at_order, notes, customizations, is_takeout) VALUES ($1, $2, $3, $4, $5, $6, false)`,
				invoice.OrderID, item.MenuItemID, item.Quantity, item.PriceAtOrder, item.Notes, customizations,
			)
			if err != nil {
				return rollback(fmt.Errorf("comanda %s: error insertando item %s: %w", invoice.OrderID, item.MenuItemID, err))
			}
			result.ItemsRestored++
		}

		result.OrdersRestored++
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	return result, nil
}

func ensureRecoveredCategory(tx *sql.Tx) (uuid.UUID, error) {
	const name = "Recuperado (Blockchain)"
	var id uuid.UUID

	err := tx.QueryRow(`SELECT id FROM categories WHERE name = $1`, name).Scan(&id)
	if err == nil {
		return id, nil
	}
	if err != sql.ErrNoRows {
		return uuid.Nil, err
	}

	err = tx.QueryRow(`INSERT INTO categories (name, station_id) VALUES ($1, NULL) RETURNING id`, name).Scan(&id)
	return id, err
}

// ensureUser crea un usuario placeholder si el ID no existe (para no violar las FK de orders).
// El password_hash no corresponde a ninguna contraseña real: ese usuario no podrá iniciar sesión.
func ensureUser(tx *sql.Tx, id uuid.UUID, name, role string) error {
	var foundID uuid.UUID
	if err := tx.QueryRow(`SELECT id FROM users WHERE id = $1`, id).Scan(&foundID); err == nil {
		return nil
	} else if err != sql.ErrNoRows {
		return err
	}

	username := strings.TrimSpace(name)
	if username == "" {
		username = "restaurado_" + id.String()[:8]
	} else {
		// Evitar colisión de username único con otro usuario distinto
		var clashID uuid.UUID
		if err := tx.QueryRow(`SELECT id FROM users WHERE username = $1`, username).Scan(&clashID); err == nil && clashID != id {
			username = username + "_" + id.String()[:8]
		} else if err != nil && err != sql.ErrNoRows {
			return err
		}
	}

	_, err := tx.Exec(
		`INSERT INTO users (id, username, password_hash, role, is_active) VALUES ($1, $2, '`+domain.PlaceholderUserPasswordHash+`', $3, true) ON CONFLICT (id) DO NOTHING`,
		id, username, role,
	)
	return err
}

func ensureTable(tx *sql.Tx, tableNumber int) (uuid.UUID, error) {
	var id uuid.UUID
	err := tx.QueryRow(`SELECT id FROM tables WHERE table_number = $1`, tableNumber).Scan(&id)
	if err == nil {
		return id, nil
	}
	if err != sql.ErrNoRows {
		return uuid.Nil, err
	}
	err = tx.QueryRow(`INSERT INTO tables (table_number, is_active) VALUES ($1, true) RETURNING id`, tableNumber).Scan(&id)
	return id, err
}

func ensureMenuItem(tx *sql.Tx, id uuid.UUID, name string, price float64, categoryID uuid.UUID) error {
	var foundID uuid.UUID
	if err := tx.QueryRow(`SELECT id FROM menu_items WHERE id = $1`, id).Scan(&foundID); err == nil {
		return nil
	} else if err != sql.ErrNoRows {
		return err
	}

	if strings.TrimSpace(name) == "" {
		name = "Plato restaurado"
	}
	_, err := tx.Exec(
		`INSERT INTO menu_items (id, name, description, price, category_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
		id, name, "Restaurado desde blockchain", price, categoryID,
	)
	return err
}

// buildCustomizations reconstruye los ingredientes/acompañamientos del item, creando
// registros placeholder solo si no existen en la BD local.
func buildCustomizations(tx *sql.Tx, item domain.BlockchainItem) (domain.Customizations, error) {
	custom := domain.Customizations{
		ActiveIngredients:      make([]domain.Ingredient, 0, len(item.ActiveIngredientsIDs)),
		SelectedAccompaniments: make([]domain.Accompaniment, 0, len(item.SelectedAccompanimentsIDs)),
	}

	for _, ingID := range item.ActiveIngredientsIDs {
		name, err := ensureIngredient(tx, ingID)
		if err != nil {
			return custom, err
		}
		custom.ActiveIngredients = append(custom.ActiveIngredients, domain.Ingredient{ID: ingID, Name: name})
	}

	for _, accID := range item.SelectedAccompanimentsIDs {
		name, price, err := ensureAccompaniment(tx, accID)
		if err != nil {
			return custom, err
		}
		custom.SelectedAccompaniments = append(custom.SelectedAccompaniments, domain.Accompaniment{ID: accID, Name: name, Price: price})
	}

	return custom, nil
}

func ensureIngredient(tx *sql.Tx, id uuid.UUID) (string, error) {
	var name string
	err := tx.QueryRow(`SELECT name FROM ingredients WHERE id = $1`, id).Scan(&name)
	if err == nil {
		return name, nil
	}
	if err != sql.ErrNoRows {
		return "", err
	}

	name = "Recuperado (" + id.String()[:8] + ")"
	if _, err := tx.Exec(`INSERT INTO ingredients (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, id, name); err != nil {
		return "", err
	}
	return name, nil
}

func ensureAccompaniment(tx *sql.Tx, id uuid.UUID) (string, float64, error) {
	var name string
	var price float64
	err := tx.QueryRow(`SELECT name, price FROM accompaniments WHERE id = $1`, id).Scan(&name, &price)
	if err == nil {
		return name, price, nil
	}
	if err != sql.ErrNoRows {
		return "", 0, err
	}

	name = "Recuperado (" + id.String()[:8] + ")"
	if _, err := tx.Exec(`INSERT INTO accompaniments (id, name, price) VALUES ($1, $2, 0) ON CONFLICT (id) DO NOTHING`, id, name); err != nil {
		return "", 0, err
	}
	return name, 0, nil
}
