package domain

import (
	"time"

	"github.com/google/uuid"
)

// BackupUser evita exponer password_hash en exportaciones de respaldo.
type BackupUser struct {
	ID       uuid.UUID `json:"id"`
	Username string    `json:"username"`
	Role     string    `json:"role"`
	IsActive bool      `json:"is_active"`
}

// BackupMenuItem conserva las relaciones por IDs para facilitar restauraciones.
type BackupMenuItem struct {
	ID               uuid.UUID   `json:"id"`
	Name             string      `json:"name"`
	Description      string      `json:"description"`
	Price            float64     `json:"price"`
	CategoryID       uuid.UUID   `json:"category_id"`
	IsAvailable      bool        `json:"is_available"`
	OrderCount       int         `json:"order_count"`
	IngredientIDs    []uuid.UUID `json:"ingredient_ids"`
	AccompanimentIDs []uuid.UUID `json:"accompaniment_ids"`
}

type CatalogBackup struct {
	Version        string           `json:"version"`
	GeneratedAt    time.Time        `json:"generated_at"`
	Users          []BackupUser     `json:"users"`
	Tables         []Table          `json:"tables"`
	Stations       []Station        `json:"stations"`
	Printers       []Printer        `json:"printers"`
	Categories     []Category       `json:"categories"`
	Ingredients    []Ingredient     `json:"ingredients"`
	Accompaniments []Accompaniment  `json:"accompaniments"`
	MenuItems      []BackupMenuItem `json:"menu_items"`
}

type CatalogRestoreResult struct {
	TablesImported              int    `json:"tables_imported"`
	StationsImported            int    `json:"stations_imported"`
	PrintersImported            int    `json:"printers_imported"`
	CategoriesImported          int    `json:"categories_imported"`
	IngredientsImported         int    `json:"ingredients_imported"`
	AccompanimentsImported      int    `json:"accompaniments_imported"`
	MenuItemsImported           int    `json:"menu_items_imported"`
	MenuIngredientLinksImported int    `json:"menu_ingredient_links_imported"`
	MenuAccompanimentLinksCount int    `json:"menu_accompaniment_links_imported"`
	UsersSkipped                int    `json:"users_skipped"`
	Warning                     string `json:"warning,omitempty"`
}

// BlockchainOrdersBackup estructura el archivo JSON de respaldo de comandas notarizadas en blockchain.
type BlockchainOrdersBackup struct {
	Version         string                   `json:"version"`
	GeneratedAt     time.Time                `json:"generated_at"`
	ContractAddress string                   `json:"contract_address"`
	ChainID         int64                    `json:"chain_id"`
	TotalOnChain    int                      `json:"total_on_chain"`
	ExistingInDB    int                      `json:"existing_in_db"`
	MissingInDB     int                      `json:"missing_in_db"`
	DecryptErrors   int                      `json:"decrypt_errors"`
	// KnownOrdersSkipped es el número de comandas ya notarizadas que quedaron
	// fuera del tope de lectura por transacción (se muestran las más recientes).
	KnownOrdersSkipped int                      `json:"known_orders_skipped"`
	Invoices           []NotarizedBlockchainLog `json:"invoices"`
}

// BlockchainOrdersRestoreResult resume la restauración de comandas desde blockchain a la BD local.
type BlockchainOrdersRestoreResult struct {
	TotalProcessed int      `json:"total_processed"`
	OrdersRestored int      `json:"orders_restored"`
	ItemsRestored  int      `json:"items_restored"`
	OrdersSkipped  int      `json:"orders_skipped"`
	DecryptFailed  int      `json:"decrypt_failed"`
	Warnings       []string `json:"warnings,omitempty"`
}
