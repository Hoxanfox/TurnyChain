// =================================================================
// ARCHIVO 1: /internal/router/router.go (FINAL)
// =================================================================
package router

import (
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/handler"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/middleware"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
)

func SetupRoutes(app *fiber.App, authHandler *handler.AuthHandler, userHandler *handler.UserHandler, menuHandler *handler.MenuHandler, orderHandler *handler.OrderHandler, invoiceHandler *handler.InvoiceHandler, inventoryReceiptHandler *handler.InventoryReceiptHandler, supplierInvoiceHandler *handler.SupplierInvoiceHandler, tableHandler *handler.TableHandler, categoryHandler *handler.CategoryHandler, ingredientHandler *handler.IngredientHandler, accompanimentHandler *handler.AccompanimentHandler, wsHandler *handler.WebSocketHandler, stationHandler *handler.StationHandler, printerHandler *handler.PrinterHandler, kitchenTicketHandler *handler.KitchenTicketHandler, backupHandler *handler.BackupHandler, cashRegisterHandler *handler.CashRegisterHandler, settingHandler *handler.SettingHandler, bankTransferHandler *handler.BankTransferHandler, sessionRepo repository.SessionRepository, cashRegisterRepo repository.CashRegisterRepository, employeeHandler *handler.EmployeeHandler, attendanceHandler *handler.AttendanceHandler, stockHandler *handler.StockHandler, receptionHandler *handler.ReceptionHandler) {
	// Ruta pública para WebSockets
	app.Get("/ws", websocket.New(wsHandler.HandleConnection))

	// Grupo principal de la API
	api := app.Group("/api")

	// Webhook para transferencias (abierto para recibir llamadas externas)
	api.Post("/webhooks/breb", bankTransferHandler.HandleWebhook)

	// Rutas públicas de autenticación y settings
	auth := api.Group("/auth")
	auth.Post("/login", authHandler.Login)

	settingsPub := api.Group("/settings")
	settingsPub.Get("/", settingHandler.GetAllSettings)
	settingsPub.Get("/:key", settingHandler.GetSetting)

	// A partir de aquí, todas las rutas requieren un token JWT válido.
	protected := api.Group("/")
	protected.Use(middleware.Protected(sessionRepo))

	// Rutas de autenticación protegidas
	authProtected := protected.Group("/auth")
	authProtected.Post("/verify-password", authHandler.VerifyPassword)

	// Rutas de Settings protegidas
	settingsProtected := protected.Group("/settings")
	settingsProtected.Post("/", settingHandler.UpsertSetting)
	settingsProtected.Post("/upload-image", settingHandler.UploadSettingImage)

	// Rutas de Usuarios
	users := protected.Group("/users")
	users.Post("/", userHandler.CreateUser)
	users.Get("/", userHandler.GetUsers)
	users.Put("/:id", userHandler.UpdateUser)
	users.Put("/:id/password", userHandler.UpdateUserPassword)
	users.Delete("/:id", userHandler.DeleteUser)

	// Rutas de Empleados
	employees := protected.Group("/employees")
	employees.Post("/", employeeHandler.CreateEmployee)
	employees.Get("/", employeeHandler.GetEmployees)
	employees.Put("/:id", employeeHandler.UpdateEmployee)
	employees.Delete("/:id", employeeHandler.DeleteEmployee)

	// Rutas de Asistencia
	attendance := protected.Group("/attendance")
	attendance.Post("/", attendanceHandler.RegisterAttendance)
	attendance.Put("/status", attendanceHandler.SetAttendanceStatus)
	attendance.Get("/today", attendanceHandler.GetTodayAttendanceStatus)
	attendance.Put("/today", attendanceHandler.UpdateTodayArrival)
	attendance.Get("/report", attendanceHandler.GetAttendanceReport)

	// Rutas de Menú
	menu := protected.Group("/menu")
	menu.Get("/", menuHandler.GetMenuItems)
	menu.Post("/", middleware.RequireRole("cajero", "gerente", "admin"), menuHandler.CreateMenuItem)
	menu.Put("/:id", middleware.RequireRole("cajero", "gerente", "admin"), menuHandler.UpdateMenuItem)
	menu.Post("/:id/image", middleware.RequireRole("cajero", "gerente", "admin"), menuHandler.UploadMenuItemImage)
	menu.Delete("/:id", middleware.RequireRole("cajero", "gerente", "admin"), menuHandler.DeleteMenuItem)
	menu.Post("/items/:id/increment-order-count", menuHandler.IncrementOrderCount)

	// Rutas de Órdenes
	orders := protected.Group("/orders")
	orders.Post("/", middleware.CashSessionMiddleware(cashRegisterRepo), orderHandler.CreateOrder)
	orders.Post("/with-payment", middleware.CashSessionMiddleware(cashRegisterRepo), orderHandler.CreateOrderWithPayment) // Nueva ruta para orden con pago
	orders.Get("/", orderHandler.GetOrders)
	orders.Get("/today", orderHandler.GetOrdersToday)
	orders.Get("/waiter-approved-stats", orderHandler.GetWaiterApprovedStats) // Nueva ruta para estadísticas de meseros
	orders.Get("/product-stats", orderHandler.GetProductSalesStats)           // Nueva ruta para métricas de productos
	orders.Get("/:id", orderHandler.GetOrderByID)
	orders.Put("/:id/status", middleware.CashSessionMiddleware(cashRegisterRepo), orderHandler.UpdateOrderStatus)
	orders.Put("/:id/manage", orderHandler.ManageOrder)
	orders.Put("/:id/items", orderHandler.UpdateOrderItems)
	orders.Put("/:id/edit", orderHandler.EditOrder)                                                                          // Nueva ruta para edición granular
	orders.Post("/:id/notarize-now", orderHandler.NotarizeOrderNow)                                                          // Ruta para notarización inmediata
	orders.Get("/blockchain/pending-count", orderHandler.GetPendingBlockchainOrderCount)                                     // Conteo de órdenes por notarizar
	orders.Get("/blockchain/status", orderHandler.GetBlockchainDashboard)                                                    // Wallet/gas + cola de comandas por notarizar
	orders.Post("/blockchain/notarize-batch", orderHandler.NotarizeBatch)                                                    // Notarización en lote
	orders.Post("/:id/link", orderHandler.LinkOrder)                                                                         // Nueva ruta para vincular órdenes
	orders.Post("/:id/proof", middleware.CashSessionMiddleware(cashRegisterRepo), orderHandler.UploadPaymentProof)           // Ruta existente para 1 solo pago
	orders.Post("/:id/split-payments", middleware.CashSessionMiddleware(cashRegisterRepo), orderHandler.UploadSplitPayments) // Nueva ruta para multiples pagos

	// Rutas de Facturas
	invoices := protected.Group("/invoices")
	invoices.Get("/history", invoiceHandler.GetInvoiceHistory)
	invoices.Get("/daily-sales", invoiceHandler.GetDailySales)
	invoices.Get("/monthly-sales", invoiceHandler.GetMonthlySales)
	invoices.Get("/yearly-sales", invoiceHandler.GetYearlySales)

	// Recepciones internas de mercancía. El mesero solo puede registrar recepciones.
	inventory := protected.Group("/inventory")
	inventory.Get("/stock", inventoryReceiptHandler.GetStock)
	inventory.Get("/managed-stock", stockHandler.GetItems)
	inventory.Put("/cart-reservations", stockHandler.SyncCartReservations)
	inventory.Delete("/cart-reservations", stockHandler.ReleaseCartReservations)
	inventory.Put("/managed-stock/:id", middleware.RequireRole("cajero", "gerente", "admin"), stockHandler.SetQuantity)
	inventory.Put("/managed-stock/:id/locations", middleware.RequireRole("cajero", "gerente", "admin"), stockHandler.UpdateLocations)
	inventory.Delete("/managed-stock/:id", middleware.RequireRole("cajero", "gerente", "admin"), stockHandler.DeleteQuantity)
	inventory.Post("/managed-stock/receipts", middleware.RequireRole("cajero", "gerente", "admin"), stockHandler.Receive)
	inventoryReceipts := inventory.Group("/receipts")
	inventoryReceipts.Get("/", inventoryReceiptHandler.GetAll)
	inventoryReceipts.Post("/", middleware.RequireRole("mesero", "cajero", "gerente", "admin"), inventoryReceiptHandler.Create)

	// Recepción de mercancía (pesajes, bolsas y existencias de bodega)
	receptions := protected.Group("/receptions")
	receptions.Post("/", middleware.RequireRole("cajero", "gerente", "admin"), receptionHandler.Create)
	receptions.Get("/", receptionHandler.List)
	receptions.Get("/folio/:folio", receptionHandler.GetByFolio)
	receptions.Get("/:id", receptionHandler.Get)
	receptions.Put("/:id", middleware.RequireRole("cajero", "gerente", "admin"), receptionHandler.Update)
	receptions.Post("/:id/confirm", middleware.RequireRole("cajero", "gerente", "admin"), receptionHandler.Confirm)
	receptions.Post("/:id/cancel", middleware.RequireRole("cajero", "gerente", "admin"), receptionHandler.Cancel)
	receptions.Post("/analyze-photo", middleware.RequireRole("cajero", "gerente", "admin"), receptionHandler.AnalyzePhoto)
	receptions.Post("/analyze-photo/compare", middleware.RequireRole("admin"), receptionHandler.ComparePhoto)
	inventory.Get("/bags", receptionHandler.ListBags)
	inventory.Get("/bags/names", receptionHandler.ListBagNames)
	inventory.Post("/bags/:id/movement", middleware.RequireRole("cajero", "gerente", "admin"), receptionHandler.BagMovement)

	// Cuentas por pagar: gestión exclusiva de gerente y administración.
	supplierInvoices := protected.Group("/supplier-invoices", middleware.RequireRole("gerente", "admin"))
	supplierInvoices.Get("/", supplierInvoiceHandler.GetAll)
	supplierInvoices.Get("/:id", supplierInvoiceHandler.GetOne)
	supplierInvoices.Post("/", supplierInvoiceHandler.Create)
	supplierInvoices.Put("/:id", supplierInvoiceHandler.Update)
	supplierInvoices.Delete("/:id", supplierInvoiceHandler.Delete)
	supplierInvoices.Post("/:id/payments", supplierInvoiceHandler.AddPayment)

	// Rutas de Mesas
	tables := protected.Group("/tables")
	tables.Post("/", tableHandler.Create)
	tables.Get("/", tableHandler.GetAll)

	// Rutas de Categorías
	categories := protected.Group("/categories")
	categories.Post("/", middleware.RequireRole("cajero", "gerente", "admin"), categoryHandler.Create)
	categories.Get("/", categoryHandler.GetAll)
	categories.Put("/:id", middleware.RequireRole("cajero", "gerente", "admin"), categoryHandler.Update)
	categories.Post("/:id/image", middleware.RequireRole("cajero", "gerente", "admin"), categoryHandler.UploadImage)
	categories.Delete("/:id", middleware.RequireRole("cajero", "gerente", "admin"), categoryHandler.Delete)

	// Rutas de Ingredientes
	ingredients := protected.Group("/ingredients")
	ingredients.Post("/", middleware.RequireRole("cajero", "gerente", "admin"), ingredientHandler.Create)
	ingredients.Get("/", ingredientHandler.GetAll)
	ingredients.Put("/:id", middleware.RequireRole("cajero", "gerente", "admin"), ingredientHandler.Update)
	ingredients.Delete("/:id", middleware.RequireRole("cajero", "gerente", "admin"), ingredientHandler.Delete)

	// Rutas de Acompañantes
	accompaniments := protected.Group("/accompaniments")
	accompaniments.Post("/", middleware.RequireRole("cajero", "gerente", "admin"), accompanimentHandler.Create)
	accompaniments.Get("/", accompanimentHandler.GetAll)
	accompaniments.Put("/:id", middleware.RequireRole("cajero", "gerente", "admin"), accompanimentHandler.Update)
	accompaniments.Delete("/:id", middleware.RequireRole("cajero", "gerente", "admin"), accompanimentHandler.Delete)

	// Rutas de Estaciones
	stations := protected.Group("/stations")
	stations.Get("/", stationHandler.GetAll)
	stations.Get("/active", stationHandler.GetAllActive)
	stations.Get("/:id", stationHandler.GetByID)
	stations.Post("/", middleware.RequireRole("cajero", "gerente", "admin"), stationHandler.Create)
	stations.Put("/:id", middleware.RequireRole("cajero", "gerente", "admin"), stationHandler.Update)
	stations.Delete("/:id", middleware.RequireRole("cajero", "gerente", "admin"), stationHandler.Delete)
	// Impresoras de una estación
	stations.Get("/:stationId/printers", printerHandler.GetByStationID)

	// Rutas de Impresoras
	printers := protected.Group("/printers")
	printers.Get("/", printerHandler.GetAll)
	printers.Get("/active", printerHandler.GetAllActive)
	printers.Get("/:id", printerHandler.GetByID)
	printers.Post("/", middleware.RequireRole("cajero", "gerente", "admin"), printerHandler.Create)
	printers.Put("/:id", middleware.RequireRole("cajero", "gerente", "admin"), printerHandler.Update)
	printers.Delete("/:id", middleware.RequireRole("cajero", "gerente", "admin"), printerHandler.Delete)
	printers.Post("/:id/test", printerHandler.TestConnection) // Nueva ruta para probar conexión

	// Rutas de Tickets de Cocina (anidadas bajo orders)
	orders.Get("/:orderId/kitchen-tickets/preview", kitchenTicketHandler.GetTicketsPreview)
	orders.Get("/:orderId/kitchen-tickets/preview/station/:stationId", kitchenTicketHandler.GetTicketsPreviewByStation)
	orders.Post("/:orderId/kitchen-tickets/print", kitchenTicketHandler.PrintKitchenTickets)
	orders.Post("/:orderId/kitchen-tickets/print/station/:stationId", kitchenTicketHandler.PrintKitchenTicketsByStation)
	orders.Post("/:orderId/kitchen-tickets/print-selected", kitchenTicketHandler.PrintSelectedDestinations)

	// Rutas de Backup (sin incluir órdenes)
	backup := protected.Group("/backup")
	backup.Get("/catalog", backupHandler.ExportCatalogBackup)
	// Respaldo y recuperación de comandas notarizadas en blockchain (admin)
	backup.Get("/blockchain/preview", backupHandler.PreviewBlockchainBackup)
	backup.Get("/blockchain/export", backupHandler.ExportBlockchainBackup)
	backup.Post("/blockchain/restore", backupHandler.RestoreBlockchainBackup)

	// Rutas de Control de Caja
	cashRegister := protected.Group("/cash-register")
	cashRegister.Post("/open", cashRegisterHandler.OpenSession)
	cashRegister.Get("/current", cashRegisterHandler.GetCurrentSession)
	cashRegister.Get("/closing-details", cashRegisterHandler.GetClosingDetails)
	cashRegister.Post("/expenses", middleware.CashSessionMiddleware(cashRegisterRepo), cashRegisterHandler.AddExpense)
	cashRegister.Post("/close", cashRegisterHandler.CloseSession)

	// Rutas de Transferencias Bancarias / BREB
	bankTransfers := protected.Group("/bank-transfers")
	bankTransfers.Get("/recent", bankTransferHandler.GetRecent)
	bankTransfers.Get("/search", bankTransferHandler.SearchTransfers)
	bankTransfers.Post("/link", bankTransferHandler.LinkToOrder)
}
