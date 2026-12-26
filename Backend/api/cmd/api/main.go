// =================================================================
// ARCHIVO 2: /cmd/api/main.go (FINAL)
// =================================================================
package main

import (
	"database/sql"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	_ "time/tzdata"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/handler"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/middleware"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/router"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	wshub "github.com/Hoxanfox/TurnyChain/Backend/api/internal/websocket"
	"github.com/ansrivas/fiberprometheus/v2"
	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/recover"
	_ "github.com/lib/pq"
	"github.com/prometheus/client_golang/prometheus"
)

func main() {
	connStr := os.Getenv("DATABASE_URL")
	if connStr == "" {
		connStr = "user=postgres password=1234 dbname=restaurant_db host=localhost sslmode=disable"
	}

	db, err := sql.Open("postgres", connStr)
	if err != nil {
		log.Fatalf("Error al conectar a la base de datos: %v", err)
	}
	defer db.Close()

	if err := applyStockReservationMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de reservas de items: %v", err)
	}
	if err := applyCashRegisterMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de caja: %v", err)
	}
	if err := applyOrderTimestampTriggerMigration(db); err != nil {
		log.Fatalf("Error aplicando trigger de updated_at de órdenes: %v", err)
	}
	if err := applyOrderSchemaMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de órdenes: %v", err)
	}
	if err := applyBlockchainColumnsMigration(db); err != nil {
		log.Fatalf("Error aplicando migraciones de columnas blockchain: %v", err)
	}
	if err := applyAuthSessionMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de sesiones: %v", err)
	}
	if err := applyOrderPaymentsMigration(db); err != nil {
		log.Fatalf("Error aplicando migraciones de order_payments: %v", err)
	}
	if err := applyOrderUpdatedAtRepairMigration(db); err != nil {
		log.Fatalf("Error aplicando reparación de updated_at de órdenes: %v", err)
	}
	if err := applyEmployeeAttendanceMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de asistencia: %v", err)
	}
	if err := applyInventoryReceiptMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de recepciones: %v", err)
	}
	if err := applySupplierInvoiceMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de cuentas por pagar: %v", err)
	}
	if err := applyBlockchainBackupMigrations(db); err != nil {
		log.Fatalf("Error aplicando migraciones de respaldo blockchain: %v", err)
	}
	if err := repository.EnsureStaffCallSchema(db); err != nil {
		log.Fatalf("Error aplicando migración de llamados entre personal: %v", err)
	}

	wsHub := wshub.NewHub()
	go wsHub.Run()

	// --- INICIALIZAR BLOCKCHAIN ---
	rpcURL := os.Getenv("BLOCKCHAIN_RPC_URL")
	privateKey := os.Getenv("WALLET_PRIVATE_KEY")
	contractAddr := os.Getenv("CONTRACT_ADDRESS")

	// Creamos el servicio (si faltan variables, devolverá nil y logs de advertencia, pero no crashea)
	blockchainService := service.NewBlockchainService(rpcURL, privateKey, contractAddr)
	// -----------------------------

	// Repositorios
	userRepo := repository.NewUserRepository(db)
	sessionRepo := repository.NewSessionRepository(db)
	menuRepo := repository.NewMenuRepository(db)
	orderRepo := repository.NewOrderRepository(db)
	inventoryReceiptRepo := repository.NewInventoryReceiptRepository(db)
	supplierInvoiceRepo := repository.NewSupplierInvoiceRepository(db)

	// Iniciar worker de Blockchain en segundo plano
	StartBlockchainWorker(orderRepo, blockchainService)
	tableRepo := repository.NewTableRepository(db)
	categoryRepo := repository.NewCategoryRepository(db)
	receptionRepo := repository.NewReceptionRepository(db)
	ingredientRepo := repository.NewIngredientRepository(db)
	accompanimentRepo := repository.NewAccompanimentRepository(db)
	stationRepo := repository.NewStationRepository(db)
	printerRepo := repository.NewPrinterRepository(db)
	cashRegisterRepo := repository.NewCashRegisterRepository(db)
	settingRepo := repository.NewSettingRepository(db)
	bankTransferRepo := repository.NewBankTransferRepository(db)
	employeeRepo := repository.NewEmployeeRepository(db)
	attendanceRepo := repository.NewAttendanceRepository(db)
	stockRepo := repository.NewStockRepository(db)
	staffCallRepo := repository.NewStaffCallRepository(db)

	// Servicios
	userService := service.NewUserService(userRepo, sessionRepo)
	authService := service.NewAuthService(userRepo, sessionRepo)
	menuService := service.NewMenuService(menuRepo, wsHub)

	settingService := service.NewSettingService(settingRepo, wsHub)
	// Migracion de arranque: si hay master key (SETTINGS_ENCRYPTION_KEY), los
	// secretos guardados en texto plano pasan a formato cifrado.
	if err := settingService.UpgradePlaintextSecrets(); err != nil {
		log.Printf("[settings] No se pudieron cifrar los secretos existentes: %v", err)
	}
	// Estado de seguridad al arrancar (Fase 3/4): avisos de configuración.
	if os.Getenv("BREB_WEBHOOK_SECRET") == "" {
		log.Println("[security] BREB_WEBHOOK_SECRET sin configurar: /api/webhooks/breb acepta peticiones sin secreto (revisar env.prueba)")
	}
	kitchenTicketService := service.NewKitchenTicketService(orderRepo, printerRepo, stationRepo, wsHub, menuRepo, settingService)
	orderService := service.NewOrderService(orderRepo, tableRepo, menuRepo, ingredientRepo, accompanimentRepo, wsHub, blockchainService, kitchenTicketService, cashRegisterRepo, stockRepo)
	invoiceService := service.NewInvoiceService(orderRepo)
	inventoryReceiptService := service.NewInventoryReceiptService(inventoryReceiptRepo, wsHub)
	supplierInvoiceService := service.NewSupplierInvoiceService(supplierInvoiceRepo)
	tableService := service.NewTableService(tableRepo)
	categoryService := service.NewCategoryService(categoryRepo)
	receptionService := service.NewReceptionService(receptionRepo)
	visionService := service.NewVisionService(settingService)
	ingredientService := service.NewIngredientService(ingredientRepo)
	accompanimentService := service.NewAccompanimentService(accompanimentRepo)
	stationService := service.NewStationService(stationRepo)
	printerService := service.NewPrinterService(printerRepo)
	backupService := service.NewBackupService(db, blockchainService)
	cashRegisterService := service.NewCashRegisterService(cashRegisterRepo)
	bankTransferService := service.NewBankTransferService(bankTransferRepo)
	employeeService := service.NewEmployeeService(employeeRepo)
	attendanceService := service.NewAttendanceService(attendanceRepo, employeeRepo)
	stockService := service.NewStockService(stockRepo, wsHub)
	staffCallService := service.NewStaffCallService(staffCallRepo, wsHub)

	// Iniciar worker de reinicio diario: libera las reservas de items al cambiar el día.
	StartDayResetWorker(stockService)

	// Handlers
	userHandler := handler.NewUserHandler(userService)
	authHandler := handler.NewAuthHandler(authService)
	menuHandler := handler.NewMenuHandler(menuService)
	orderHandler := handler.NewOrderHandler(orderService)
	invoiceHandler := handler.NewInvoiceHandler(invoiceService)
	inventoryReceiptHandler := handler.NewInventoryReceiptHandler(inventoryReceiptService)
	supplierInvoiceHandler := handler.NewSupplierInvoiceHandler(supplierInvoiceService)
	tableHandler := handler.NewTableHandler(tableService)
	categoryHandler := handler.NewCategoryHandler(categoryService)
	receptionHandler := handler.NewReceptionHandler(receptionService, visionService)
	ingredientHandler := handler.NewIngredientHandler(ingredientService)
	accompanimentHandler := handler.NewAccompanimentHandler(accompanimentService)
	wsHandler := handler.NewWebSocketHandler(wsHub, sessionRepo)
	stationHandler := handler.NewStationHandler(stationService)
	printerHandler := handler.NewPrinterHandler(printerService)
	kitchenTicketHandler := handler.NewKitchenTicketHandler(kitchenTicketService)
	backupHandler := handler.NewBackupHandler(backupService)
	// Respaldo/recuperación de comandas desde blockchain: reconocimiento (Fase 0),
	// "backup vivo" cacheado en la BD (Fase 1) y barrido de la cadena (Fase 2).
	blockchainInvoiceRepo := repository.NewBlockchainInvoiceRepository(db)
	blockchainBackupService := service.NewBlockchainBackupService(blockchainInvoiceRepo)

	// API de Arbiscan: fuente ÚNICA para leer lo que hay en la dirección del
	// contrato inteligente. Con ARBISCAN_API_KEY y CONTRACT_ADDRESS alcanza:
	// no se recorre la cadena de bloques.
	arbiscanAPI := service.NewArbiscanAPI(service.LoadArbiscanConfigFromEnv())
	if !arbiscanAPI.Configured() {
		log.Printf("⚠️ Falta ARBISCAN_API_KEY en el entorno: no se podrán cargar comandas desde la blockchain.")
	}

	blockchainProbeService := service.NewBlockchainProbeService(arbiscanAPI, os.Getenv("CONTRACT_ADDRESS"))
	blockchainScanService := service.NewBlockchainScanService(arbiscanAPI, os.Getenv("CONTRACT_ADDRESS"), blockchainBackupService, wsHub)
	blockchainRestoreService := service.NewBlockchainRestoreService(db, blockchainInvoiceRepo)
	blockchainBackupHandler := handler.NewBlockchainBackupHandler(blockchainProbeService, blockchainBackupService, blockchainScanService, blockchainRestoreService)
	cashRegisterHandler := handler.NewCashRegisterHandler(cashRegisterService)
	settingHandler := handler.NewSettingHandler(settingService)
	bankTransferHandler := handler.NewBankTransferHandler(bankTransferService, wsHub)
	employeeHandler := handler.NewEmployeeHandler(employeeService)
	attendanceHandler := handler.NewAttendanceHandler(attendanceService, wsHub)
	stockHandler := handler.NewStockHandler(stockService)
	staffCallHandler := handler.NewStaffCallHandler(staffCallService, userRepo)

	// Iniciar IMAP Service en background
	imapService := service.NewImapService(settingService, bankTransferHandler)
	imapService.Start()

	app := fiber.New(fiber.Config{
		BodyLimit: 20 * 1024 * 1024, // 20 MB max file size
		ErrorHandler: func(c *fiber.Ctx, err error) error {
			code := fiber.StatusInternalServerError
			if e, ok := err.(*fiber.Error); ok {
				code = e.Code
			}

			if code >= fiber.StatusInternalServerError {
				wsHub.BroadcastToRole("admin", "BACKEND_ERROR_LOG", fiber.Map{
					"timestamp": time.Now().UTC().Format(time.RFC3339),
					"path":      c.Path(),
					"method":    c.Method(),
					"status":    code,
					"message":   err.Error(),
				})
			}

			return c.Status(code).JSON(fiber.Map{"error": err.Error()})
		},
	})

	// fiberprometheus.NewWithRegistry usa el registro global que ya tiene los GoCollectors por defecto
	prom := fiberprometheus.NewWithRegistry(prometheus.DefaultRegisterer, "restaurant_backend", "http", "", nil)
	prom.RegisterAt(app, "/metrics")
	app.Use(prom.Middleware)

	app.Use(cors.New())
	app.Use(recover.New(recover.Config{
		EnableStackTrace: true,
		StackTraceHandler: func(c *fiber.Ctx, e interface{}) {
			panicText := fmt.Sprintf("panic recovered: %v", e)
			wsHub.BroadcastToRole("admin", "BACKEND_ERROR_LOG", fiber.Map{
				"timestamp": time.Now().UTC().Format(time.RFC3339),
				"path":      c.Path(),
				"method":    c.Method(),
				"status":    fiber.StatusInternalServerError,
				"message":   panicText,
			})
		},
	}))
	app.Use(middleware.BackendErrorNotifier(wsHub))

	// Servir archivos estáticos de uploads en /api/static (SIN autenticación)
	uploadsDir := "./uploads"
	if err := os.MkdirAll(uploadsDir, os.ModePerm); err != nil {
		log.Fatalf("No se pudo crear carpeta uploads: %v", err)
	}
	app.Static("/api/static", uploadsDir)

	// Setup router and pass the cash register repository to setup the middleware
	router.SetupRoutes(app, authHandler, userHandler, menuHandler, orderHandler, invoiceHandler, inventoryReceiptHandler, supplierInvoiceHandler, tableHandler, categoryHandler, ingredientHandler, accompanimentHandler, wsHandler, stationHandler, printerHandler, kitchenTicketHandler, backupHandler, cashRegisterHandler, settingHandler, bankTransferHandler, sessionRepo, cashRegisterRepo, employeeHandler, attendanceHandler, stockHandler, receptionHandler)

	// Alias explícitos para compatibilidad de rutas de impresión de cocina.
	app.Post("/api/orders/:orderId/kitchen-tickets/print/caja", middleware.Protected(sessionRepo), kitchenTicketHandler.PrintGlobalCashTicket)
	app.Post("/api/orders/:orderId/kitchen-tickets/retry", middleware.Protected(sessionRepo), kitchenTicketHandler.RetryKitchenTicketsPrint)
	app.Post("/api/orders/kitchen-tickets/retry-failed-recent", middleware.Protected(sessionRepo), kitchenTicketHandler.RetryRecentFailedKitchenTickets)

	// Alias explícitos para compatibilidad de rutas de backup.
	app.Get("/api/backups/catalog", middleware.Protected(sessionRepo), backupHandler.ExportCatalogBackup)
	app.Post("/api/backups/catalog/import", middleware.Protected(sessionRepo), backupHandler.ImportCatalogBackup)
	app.Post("/api/backup/catalog/import", middleware.Protected(sessionRepo), backupHandler.ImportCatalogBackup)
	app.Post("/api/backup/catalog", middleware.Protected(sessionRepo), backupHandler.ImportCatalogBackup)

	// Alias de respaldo de comandas en blockchain
	app.Get("/api/backups/blockchain/preview", middleware.Protected(sessionRepo), backupHandler.PreviewBlockchainBackup)
	app.Get("/api/backups/blockchain/export", middleware.Protected(sessionRepo), backupHandler.ExportBlockchainBackup)
	app.Post("/api/backups/blockchain/restore", middleware.Protected(sessionRepo), backupHandler.RestoreBlockchainBackup)

	// Fase 0 del plan de recuperación: reconocimiento (límites del RPC, ventana de
	// actividad del contrato y plan de barrido estimado).
	app.Get("/api/blockchain/backup/probe", middleware.Protected(sessionRepo), blockchainBackupHandler.Probe)
	app.Post("/api/blockchain/backup/probe", middleware.Protected(sessionRepo), blockchainBackupHandler.Probe)

	// Fase 1: estado y contenido del "backup vivo" de comandas notarizadas.
	app.Get("/api/blockchain/backup/status", middleware.Protected(sessionRepo), blockchainBackupHandler.Status)
	app.Get("/api/blockchain/backup/invoices", middleware.Protected(sessionRepo), blockchainBackupHandler.ListInvoices)
	app.Get("/api/blockchain/backup/invoices/:orderId", middleware.Protected(sessionRepo), blockchainBackupHandler.GetInvoice)

	// Fase 2: barrido de la cadena (multi-proveedor, reanudable, con progreso).
	app.Post("/api/blockchain/backup/scan", middleware.Protected(sessionRepo), blockchainBackupHandler.StartScan)
	app.Post("/api/blockchain/backup/scan/pause", middleware.Protected(sessionRepo), blockchainBackupHandler.PauseScan)
	app.Post("/api/blockchain/backup/scan/resume", middleware.Protected(sessionRepo), blockchainBackupHandler.ResumeScan)
	app.Post("/api/blockchain/backup/scan/cancel", middleware.Protected(sessionRepo), blockchainBackupHandler.CancelScan)
	app.Get("/api/blockchain/backup/scan/progress", middleware.Protected(sessionRepo), blockchainBackupHandler.ScanProgress)

	// Fase 3: restauración idempotente desde el cache de respaldo.
	app.Post("/api/blockchain/backup/restore", middleware.Protected(sessionRepo), blockchainBackupHandler.Restore)

	// Fase 5: exportación/importación de respaldo y verificación de integridad.
	app.Get("/api/blockchain/backup/export", middleware.Protected(sessionRepo), blockchainBackupHandler.ExportInvoices)
	app.Post("/api/blockchain/backup/import", middleware.Protected(sessionRepo), blockchainBackupHandler.ImportInvoices)
	app.Post("/api/blockchain/backup/verify", middleware.Protected(sessionRepo), blockchainBackupHandler.VerifyInvoices)

	// Fase 7: lo que hay en la dirección del contrato (transacciones y comandas).
	app.Get("/api/blockchain/backup/contract/transactions", middleware.Protected(sessionRepo), blockchainBackupHandler.ListContractTransactions)
	app.Get("/api/blockchain/backup/contract/events", middleware.Protected(sessionRepo), blockchainBackupHandler.ListContractEvents)

	// Llamados rápidos entre meseros y cajeros (vibración + sonido en tiempo real).
	app.Post("/api/calls", middleware.Protected(sessionRepo), staffCallHandler.CreateCall)
	app.Get("/api/calls/mine", middleware.Protected(sessionRepo), staffCallHandler.ListPending)
	app.Post("/api/calls/:id/ack", middleware.Protected(sessionRepo), staffCallHandler.Acknowledge)
	app.Post("/api/calls/:id/cancel", middleware.Protected(sessionRepo), staffCallHandler.Cancel)

	for _, route := range app.GetRoutes() {
		if strings.Contains(route.Path, "backup") {
			log.Printf("[route] %s %s", route.Method, route.Path)
		}
	}

	log.Println("Iniciando servidor en el puerto 8080...")
	if err := app.Listen(":8080"); err != nil {
		log.Fatalf("Error al iniciar el servidor: %v", err)
	}
}

func applyOrderSchemaMigrations(db *sql.DB) error {
	statements := []string{
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS parent_order_id uuid REFERENCES orders(id) ON DELETE SET NULL`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_name varchar(255) NULL`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS blockchain_tx_hash text NULL`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS print_status varchar(20) NOT NULL DEFAULT 'queued'`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS print_attempts integer NOT NULL DEFAULT 0`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS last_print_error text NULL`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS printed_at timestamptz NULL`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS last_print_attempt_at timestamptz NULL`,
		`UPDATE orders SET print_status = 'queued' WHERE print_status IS NULL`,
		`UPDATE orders SET print_status = 'queued' WHERE print_status = 'pending'`,
		`UPDATE orders SET print_status = 'printing' WHERE print_status = 'processing'`,
		`CREATE INDEX IF NOT EXISTS orders_parent_order_id_idx ON orders (parent_order_id)`,
		`CREATE INDEX IF NOT EXISTS orders_print_status_idx ON orders (print_status)`,
		`CREATE INDEX IF NOT EXISTS orders_blockchain_tx_hash_idx ON orders (blockchain_tx_hash)`,
		`CREATE INDEX IF NOT EXISTS orders_updated_at_idx ON orders (updated_at)`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS edit_history jsonb NULL`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS cash_session_id uuid REFERENCES cash_register_sessions(id) ON DELETE SET NULL`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de órdenes verificadas: parent_order_id/customer_name/print_status")
	return nil
}

func applyAuthSessionMigrations(db *sql.DB) error {
	statements := []string{
		`ALTER TABLE users ALTER COLUMN role TYPE varchar(255)`,
		`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`,
		`CREATE TABLE IF NOT EXISTS user_sessions (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			device_id varchar(100) NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			expires_at timestamptz NOT NULL,
			revoked_at timestamptz NULL,
			revoked_reason text NULL
		)`,
		`CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx ON user_sessions (user_id)`,
		`CREATE INDEX IF NOT EXISTS user_sessions_expires_at_idx ON user_sessions (expires_at)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS user_sessions_user_id_active_idx ON user_sessions (user_id) WHERE revoked_at IS NULL`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de sesiones verificadas: user_sessions")
	return nil
}

func applyOrderPaymentsMigration(db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS order_payments (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
			amount numeric(10, 2) NOT NULL,
			payment_method varchar(20) NOT NULL CHECK (payment_method IN ('efectivo', 'transferencia')),
			payment_proof_path text NULL,
			cash_session_id uuid REFERENCES cash_register_sessions(id) ON DELETE SET NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE INDEX IF NOT EXISTS order_payments_order_id_idx ON order_payments (order_id)`,
		`ALTER TABLE order_payments ADD COLUMN IF NOT EXISTS cash_session_id uuid REFERENCES cash_register_sessions(id) ON DELETE SET NULL`,
		`ALTER TABLE order_payments ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de pagos divididos verificadas: order_payments")
	return nil
}

// applyOrderTimestampTriggerMigration define/reemplaza el trigger set_timestamp
// de orders (se aplica ANTES que las demás migraciones de órdenes para que
// ninguna de ellas mueva updated_at por error):
//
//   - Si cambia una columna comercial/operativa (estado, total, mesa, mesero,
//     pago, edición, etc.) → updated_at = NOW().
//   - Si solo cambian columnas técnicas (notarización blockchain e impresión
//     de cocina) → se conserva OLD.updated_at.
//
// Así, notarizar, fallar un intento o reimprimir una comanda vieja nunca la
// convierte en "venta de hoy" en los reportes del gerente ni en el cierre de
// caja, y tampoco reinicia la hora de gracia de notarización.
func applyOrderTimestampTriggerMigration(db *sql.DB) error {
	statements := []string{
		`CREATE OR REPLACE FUNCTION trigger_set_timestamp()
		RETURNS TRIGGER AS $$
		DECLARE
		  old_json jsonb;
		  new_json jsonb;
		  col text;
		  technical_columns text[] := ARRAY[
		    'updated_at',
		    'blockchain_tx_hash', 'blockchain_attempts', 'blockchain_last_error',
		    'blockchain_last_attempt_at',
		    'print_status', 'print_attempts', 'last_print_error', 'printed_at',
		    'last_print_attempt_at'
		  ];
		BEGIN
		  old_json := to_jsonb(OLD);
		  new_json := to_jsonb(NEW);

		  -- Si el UPDATE fija updated_at explícitamente (migraciones/reparaciones), respetarlo.
		  IF (old_json ->> 'updated_at') IS DISTINCT FROM (new_json ->> 'updated_at') THEN
		    RETURN NEW;
		  END IF;

		  -- ¿Cambió alguna columna no técnica (comercial/operativa)?
		  FOR col IN SELECT k FROM jsonb_object_keys(old_json) AS t(k) LOOP
		    IF NOT (col = ANY(technical_columns))
		       AND (old_json ->> col) IS DISTINCT FROM (new_json ->> col) THEN
		      NEW.updated_at = NOW();
		      RETURN NEW;
		    END IF;
		  END LOOP;

		  -- Solo cambiaron columnas técnicas: conservar la fecha de venta original.
		  NEW.updated_at = OLD.updated_at;
		  RETURN NEW;
		END;
		$$ LANGUAGE plpgsql`,
		`DO $$
		BEGIN
		  IF NOT EXISTS (
		    SELECT 1 FROM pg_trigger
		    WHERE tgrelid = 'orders'::regclass
		      AND tgname = 'set_timestamp'
		      AND NOT tgisinternal
		  ) THEN
		    EXECUTE 'CREATE TRIGGER set_timestamp BEFORE UPDATE ON orders FOR EACH ROW EXECUTE PROCEDURE trigger_set_timestamp()';
		  END IF;
		END $$`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Trigger de updated_at de orders verificado (no se mueve con notarización/impresión)")
	return nil
}

// applyOrderUpdatedAtRepairMigration repara las órdenes cuyo updated_at quedó
// desplazado por la versión anterior del trigger al notarizar o reimprimir
// comandas viejas. Es idempotente y distingue corrupción técnica de pagos
// legítimos tardíos:
//
//   - (1) Con pagos en order_payments: si updated_at quedó más de 5 minutos
//     después del último pago registrado (MAX(order_payments.created_at)),
//     se restaura a la fecha exacta de ese último pago.
//   - (2) Sin filas en order_payments: solo se restaura a created_at si la
//     orden fue tocada en otro día Y presenta evidencia de actualización
//     técnica tardía (notarización/intentos de blockchain o reimpresión en un
//     día posterior a created_at, o desfase > 18 horas).
func applyOrderUpdatedAtRepairMigration(db *sql.DB) error {
	statements := []string{
		`UPDATE orders o
		 SET updated_at = pago.last_payment
		 FROM (
		   SELECT order_id, MAX(created_at) AS last_payment
		   FROM order_payments
		   GROUP BY order_id
		 ) pago
		 WHERE o.id = pago.order_id
		   AND o.status = 'pagado'
		   AND (o.updated_at AT TIME ZONE 'America/Bogota')::date
		       > (pago.last_payment AT TIME ZONE 'America/Bogota')::date
		   AND o.updated_at > pago.last_payment + INTERVAL '5 minutes'`,
		`UPDATE orders o
		 SET updated_at = o.created_at
		 WHERE o.status = 'pagado'
		   AND NOT EXISTS (SELECT 1 FROM order_payments p WHERE p.order_id = o.id)
		   AND (o.updated_at AT TIME ZONE 'America/Bogota')::date
		       > (o.created_at AT TIME ZONE 'America/Bogota')::date
		   AND (
		     o.blockchain_tx_hash IS NOT NULL
		     OR COALESCE(o.blockchain_attempts, 0) > 0
		     OR o.blockchain_last_attempt_at IS NOT NULL
		     OR (o.last_print_attempt_at IS NOT NULL
		         AND (o.last_print_attempt_at AT TIME ZONE 'America/Bogota')::date
		             > (o.created_at AT TIME ZONE 'America/Bogota')::date)
		     OR o.updated_at > o.created_at + INTERVAL '18 hours'
		   )`,
	}

	repaired := int64(0)
	for _, stmt := range statements {
		res, err := db.Exec(stmt)
		if err != nil {
			return err
		}
		if n, nErr := res.RowsAffected(); nErr == nil {
			repaired += n
		}
	}

	log.Printf("Reparación de fechas de venta (orders.updated_at): %d orden(es) restaurada(s)", repaired)
	return nil
}

func applyBlockchainColumnsMigration(db *sql.DB) error {
	statements := []string{
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS blockchain_attempts integer NOT NULL DEFAULT 0`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS blockchain_last_error text NULL`,
		`ALTER TABLE orders ADD COLUMN IF NOT EXISTS blockchain_last_attempt_at timestamptz NULL`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de blockchain verificadas: orders(blockchain_attempts, blockchain_last_error, blockchain_last_attempt_at)")
	return nil
}

func applyCashRegisterMigrations(db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS cash_register_sessions (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			status varchar(20) NOT NULL CHECK (status IN ('open', 'closed')),
			open_time timestamptz NOT NULL DEFAULT now(),
			close_time timestamptz NULL,
			initial_cash numeric(12, 2) NOT NULL DEFAULT 0,
			final_cash_expected numeric(12, 2) NULL,
			final_cash_actual numeric(12, 2) NULL,
			discrepancy numeric(12, 2) NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE TABLE IF NOT EXISTS cash_register_expenses (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			session_id uuid NOT NULL REFERENCES cash_register_sessions(id) ON DELETE CASCADE,
			amount numeric(12, 2) NOT NULL,
			description text NOT NULL,
			image_path text NULL,
			created_at timestamptz NOT NULL DEFAULT now()
		)`,
		`ALTER TABLE cash_register_expenses ADD COLUMN IF NOT EXISTS payment_method varchar(20) NOT NULL DEFAULT 'efectivo'`,
		`ALTER TABLE cash_register_sessions ADD COLUMN IF NOT EXISTS final_transfer_expected numeric(12, 2) NULL`,
		`ALTER TABLE cash_register_sessions ADD COLUMN IF NOT EXISTS final_transfer_actual numeric(12, 2) NULL`,
		`ALTER TABLE cash_register_sessions ADD COLUMN IF NOT EXISTS transfer_discrepancy numeric(12, 2) NULL`,
		`ALTER TABLE cash_register_sessions ADD COLUMN IF NOT EXISTS initial_transfer numeric(12, 2) NOT NULL DEFAULT 0`,
		`ALTER TABLE cash_register_sessions ADD COLUMN IF NOT EXISTS justification text NULL`,
		`ALTER TABLE cash_register_sessions DROP CONSTRAINT IF EXISTS cash_register_sessions_status_check`,
		`ALTER TABLE cash_register_sessions ADD CONSTRAINT cash_register_sessions_status_check CHECK (status IN ('open', 'closed', 'pending_close'))`,
		`CREATE INDEX IF NOT EXISTS cash_register_sessions_status_idx ON cash_register_sessions (status)`,
		`CREATE INDEX IF NOT EXISTS cash_register_expenses_session_id_idx ON cash_register_expenses (session_id)`,
		`CREATE TABLE IF NOT EXISTS settings (
			key varchar(50) PRIMARY KEY,
			value jsonb NOT NULL,
			updated_at timestamptz NOT NULL DEFAULT now()
		)`,
		`DO $$
		BEGIN
			IF EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_name = 'settings' AND column_name = 'value' AND data_type = 'text'
			) THEN
				ALTER TABLE settings ALTER COLUMN value TYPE jsonb USING to_jsonb(value);
			END IF;
		END $$`,
		`ALTER TABLE categories ADD COLUMN IF NOT EXISTS tracks_stock boolean NOT NULL DEFAULT false`,
		`ALTER TABLE categories ADD COLUMN IF NOT EXISTS image_url text NOT NULL DEFAULT ''`,
		`DO $$
		DECLARE item_stock_column_exists boolean;
		BEGIN
			SELECT EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_name = 'menu_items' AND column_name = 'tracks_stock'
			) INTO item_stock_column_exists;
			IF NOT item_stock_column_exists THEN
				ALTER TABLE menu_items ADD COLUMN tracks_stock boolean NOT NULL DEFAULT false;
				UPDATE menu_items m SET tracks_stock = c.tracks_stock
					FROM categories c WHERE c.id = m.category_id;
			END IF;
		END $$`,
		`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS stock_quantity numeric(14, 3) NOT NULL DEFAULT 0`,
		`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS warehouse_quantity numeric(14, 3) NOT NULL DEFAULT 0`,
		`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS display_quantity numeric(14, 3) NOT NULL DEFAULT 0`,
		`ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS image_url text NOT NULL DEFAULT ''`,
		`UPDATE menu_items SET warehouse_quantity = stock_quantity
			WHERE warehouse_quantity = 0 AND display_quantity = 0 AND stock_quantity > 0`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de caja verificadas: cash_register_sessions, cash_register_expenses")
	return nil
}

func applyEmployeeAttendanceMigrations(db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS employees (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			name varchar(255) NOT NULL,
			role varchar(100) NOT NULL,
			is_active boolean NOT NULL DEFAULT true,
			created_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE TABLE IF NOT EXISTS attendance_records (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
			action varchar(50) NOT NULL,
			timestamp timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE INDEX IF NOT EXISTS attendance_employee_id_idx ON attendance_records (employee_id)`,
		`CREATE INDEX IF NOT EXISTS attendance_timestamp_idx ON attendance_records (timestamp)`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de asistencia verificadas: employees, attendance_records")
	return nil
}

func applyInventoryReceiptMigrations(db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS inventory_receipts (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			receipt_number varchar(40) UNIQUE NOT NULL,
			received_by uuid NOT NULL REFERENCES users(id),
			supplier_name varchar(255) NOT NULL DEFAULT '',
			notes text NULL,
			status varchar(20) NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'cancelled')),
			total numeric(14, 2) NOT NULL DEFAULT 0,
			created_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE TABLE IF NOT EXISTS inventory_receipt_lines (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			receipt_id uuid NOT NULL REFERENCES inventory_receipts(id) ON DELETE CASCADE,
			item_name varchar(255) NOT NULL,
			quantity numeric(14, 3) NOT NULL CHECK (quantity > 0),
			unit varchar(10) NOT NULL CHECK (unit IN ('kg', 'g', 'lb', 'unidad', 'caja')),
			unit_cost numeric(14, 2) NOT NULL CHECK (unit_cost >= 0),
			line_total numeric(14, 2) NOT NULL CHECK (line_total >= 0)
		)`,
		`ALTER TABLE inventory_receipt_lines ADD COLUMN IF NOT EXISTS menu_item_id uuid REFERENCES menu_items(id)`,
		`CREATE TABLE IF NOT EXISTS inventory_stock (
			item_name varchar(255) NOT NULL,
			unit varchar(10) NOT NULL CHECK (unit IN ('kg', 'g', 'lb', 'unidad', 'caja')),
			quantity numeric(14, 3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
			total_cost numeric(14, 2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
			updated_at timestamptz NOT NULL DEFAULT now(),
			PRIMARY KEY (item_name, unit)
		)`,
		`CREATE TABLE IF NOT EXISTS receptions (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			folio varchar(20) UNIQUE NOT NULL,
			status varchar(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'cancelled')),
			received_by uuid NOT NULL REFERENCES users(id),
			supplier_name varchar(255) NOT NULL DEFAULT '',
			temperature_c numeric(5, 2) NULL,
			photo_url text NOT NULL DEFAULT '',
			notes text NULL,
			created_at timestamptz NOT NULL DEFAULT now(),
			confirmed_at timestamptz NULL
		)`,
		`CREATE TABLE IF NOT EXISTS reception_items (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			reception_id uuid NOT NULL REFERENCES receptions(id) ON DELETE CASCADE,
			item_name varchar(255) NOT NULL,
			item_type varchar(30) NOT NULL DEFAULT 'otro',
			bag_count integer NOT NULL DEFAULT 0 CHECK (bag_count >= 0),
			total_weight_kg numeric(12, 3) NOT NULL DEFAULT 0 CHECK (total_weight_kg >= 0),
			notes text NULL
		)`,
		`CREATE TABLE IF NOT EXISTS reception_weighings (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			item_id uuid NOT NULL REFERENCES reception_items(id) ON DELETE CASCADE,
			seq integer NOT NULL,
			weight_kg numeric(10, 3) NOT NULL CHECK (weight_kg > 0),
			label varchar(60) NOT NULL DEFAULT ''
		)`,
		`CREATE TABLE IF NOT EXISTS stock_bags (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			reception_id uuid NULL REFERENCES receptions(id) ON DELETE SET NULL,
			item_name varchar(255) NOT NULL,
			item_type varchar(30) NOT NULL DEFAULT 'otro',
			weight_kg numeric(10, 3) NOT NULL CHECK (weight_kg > 0),
			lot varchar(60) NOT NULL DEFAULT '',
			status varchar(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'used', 'waste')),
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE TABLE IF NOT EXISTS stock_movements (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			bag_id uuid NULL REFERENCES stock_bags(id) ON DELETE SET NULL,
			movement varchar(20) NOT NULL CHECK (movement IN ('in', 'out', 'waste', 'adjust')),
			weight_kg numeric(10, 3) NOT NULL,
			reason varchar(255) NOT NULL DEFAULT '',
			created_by uuid NULL REFERENCES users(id),
			created_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE INDEX IF NOT EXISTS inventory_receipts_created_at_idx ON inventory_receipts (created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS inventory_receipt_lines_receipt_id_idx ON inventory_receipt_lines (receipt_id)`,
		`CREATE INDEX IF NOT EXISTS reception_items_reception_id_idx ON reception_items (reception_id)`,
		`CREATE INDEX IF NOT EXISTS reception_weighings_item_id_idx ON reception_weighings (item_id)`,
		`CREATE INDEX IF NOT EXISTS stock_bags_status_idx ON stock_bags (status)`,
		`DO $$
		DECLARE
			column_exists boolean;
		BEGIN
			SELECT EXISTS (
				SELECT 1
				FROM information_schema.columns
				WHERE table_schema = current_schema()
				  AND table_name = 'inventory_receipt_lines'
				  AND column_name = 'portion_quantities'
			) INTO column_exists;

			IF column_exists THEN
				ALTER TABLE inventory_receipt_lines
					ALTER COLUMN portion_quantities SET DEFAULT '{}';
			END IF;
		END $$`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de recepciones verificadas: inventory_receipts, inventory_receipt_lines")
	return nil
}

func applySupplierInvoiceMigrations(db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS supplier_invoices (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			invoice_number varchar(120) NOT NULL,
			supplier_name varchar(255) NOT NULL,
			issue_date date NOT NULL,
			due_date date NULL,
			total numeric(14,2) NOT NULL CHECK (total > 0),
			notes text NULL,
			attachment_path text NULL,
			created_by uuid NOT NULL REFERENCES users(id),
			created_at timestamptz NOT NULL DEFAULT now(),
			updated_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE UNIQUE INDEX IF NOT EXISTS supplier_invoices_number_idx ON supplier_invoices (invoice_number)`,
		`CREATE TABLE IF NOT EXISTS supplier_invoice_payments (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			invoice_id uuid NOT NULL REFERENCES supplier_invoices(id) ON DELETE CASCADE,
			amount numeric(14,2) NOT NULL CHECK (amount > 0),
			payment_method varchar(30) NOT NULL,
			payment_date date NOT NULL,
			reference varchar(180) NULL,
			notes text NULL,
			created_by uuid NOT NULL REFERENCES users(id),
			created_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE INDEX IF NOT EXISTS supplier_invoice_payments_invoice_idx ON supplier_invoice_payments (invoice_id, payment_date)`,
	}
	for _, statement := range statements {
		if _, err := db.Exec(statement); err != nil { return err }
	}
	log.Println("Migraciones verificadas: supplier_invoices, supplier_invoice_payments")
	return nil
}

// applyBlockchainBackupMigrations crea el "backup vivo" de comandas notarizadas
// (blockchain_invoices) y el cursor del escaneo de la cadena
// (blockchain_scan_state). Ambas tablas son aditivas y no alteran ninguna
// funcionalidad existente.
func applyBlockchainBackupMigrations(db *sql.DB) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS blockchain_invoices (
			tx_hash text PRIMARY KEY,
			order_id uuid NULL,
			block_number bigint NOT NULL DEFAULT 0,
			block_hash text NULL,
			block_time timestamptz NULL,
			invoice_json jsonb NULL,
			hash_verified boolean NOT NULL DEFAULT false,
			decrypt_error text NULL,
			encrypted_raw text NULL,
			total numeric(12, 2) NOT NULL DEFAULT 0,
			table_number integer NOT NULL DEFAULT 0,
			waiter_name text NOT NULL DEFAULT '',
			source varchar(20) NOT NULL DEFAULT 'scan',
			discovered_at timestamptz NOT NULL DEFAULT now()
		)`,
		`CREATE INDEX IF NOT EXISTS blockchain_invoices_order_idx ON blockchain_invoices (order_id)`,
		`CREATE INDEX IF NOT EXISTS blockchain_invoices_block_idx ON blockchain_invoices (block_number)`,
		`CREATE INDEX IF NOT EXISTS blockchain_invoices_discovered_idx ON blockchain_invoices (discovered_at DESC)`,
		`CREATE TABLE IF NOT EXISTS blockchain_scan_state (
			id varchar(40) PRIMARY KEY,
			chain_id bigint NULL,
			contract_address text NULL,
			from_block bigint NULL,
			to_block bigint NULL,
			last_scanned_block bigint NULL,
			status varchar(20) NOT NULL DEFAULT 'idle',
			logs_found integer NOT NULL DEFAULT 0,
			errors integer NOT NULL DEFAULT 0,
			started_at timestamptz NULL,
			updated_at timestamptz NOT NULL DEFAULT now()
		)`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de respaldo blockchain verificadas: blockchain_invoices, blockchain_scan_state")
	return nil
}

func applyStockReservationMigrations(db *sql.DB) error {
	statements := []string{
		// Tabla de reservas de items del menú. Las reservas viven durante el
		// día de trabajo: se eliminan al cambiar el día (reinicio automático)
		// en lugar de expirar por tiempo.
		`CREATE TABLE IF NOT EXISTS stock_reservations (
			id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
			waiter_id uuid NOT NULL,
			menu_item_id uuid NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
			quantity numeric(14, 3) NOT NULL CHECK (quantity >= 0),
			updated_at timestamptz NOT NULL DEFAULT now(),
			business_date date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')::date
		)`,
		// Migración única desde el modelo anterior (expiración de 30 minutos):
		// sus filas ya no representan reservas del día, se limpian una sola vez.
		`DO $$
		BEGIN
			IF EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_schema = current_schema()
				  AND table_name = 'stock_reservations'
				  AND column_name = 'expires_at'
			) THEN
				DELETE FROM stock_reservations;
			END IF;
		END $$`,
		`ALTER TABLE stock_reservations ADD COLUMN IF NOT EXISTS business_date date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Bogota')::date`,
		`DROP INDEX IF EXISTS stock_reservations_expiry_idx`,
		`ALTER TABLE stock_reservations DROP COLUMN IF EXISTS expires_at`,
		`CREATE UNIQUE INDEX IF NOT EXISTS stock_reservations_waiter_item_idx ON stock_reservations(waiter_id, menu_item_id)`,
		`CREATE INDEX IF NOT EXISTS stock_reservations_business_date_idx ON stock_reservations(business_date)`,
	}

	for _, stmt := range statements {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}

	log.Println("Migraciones de reservas verificadas: stock_reservations (business_date)")
	return nil
}
