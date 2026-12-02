package handler

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
)

// BlockchainBackupHandler expone la recuperación de comandas desde la blockchain:
// primero el reconocimiento (Fase 0) y luego el estado y contenido del "backup
// vivo" cacheado en la BD (Fase 1).
//
// Es un controller delgado (GRASP: Controller + Low Coupling): solo traduce la
// petición HTTP a entradas de servicio y serializa el resultado. No contiene
// reglas de negocio ni acceso a datos.
type BlockchainBackupHandler struct {
	probeService   service.BlockchainProbeService
	backupService  service.BlockchainBackupService
	scanService    service.BlockchainScanService
	restoreService service.BlockchainRestoreService
}

func NewBlockchainBackupHandler(
	probeService service.BlockchainProbeService,
	backupService service.BlockchainBackupService,
	scanService service.BlockchainScanService,
	restoreService service.BlockchainRestoreService,
) *BlockchainBackupHandler {
	return &BlockchainBackupHandler{
		probeService:   probeService,
		backupService:  backupService,
		scanService:    scanService,
		restoreService: restoreService,
	}
}

// ---------------------------------------------------------------------------
// Fase 0: reconocimiento
// ---------------------------------------------------------------------------

// Probe devuelve el informe de reconocimiento: conexión con Arbiscan y qué hay
// en la dirección del contrato.
func (h *BlockchainBackupHandler) Probe(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can probe blockchain backups"})
	}

	result, err := h.probeService.Probe(context.Background())
	if err != nil {
		log.Printf("[blockchain-probe] reconocimiento fallido: %v", err)
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}

	log.Printf("[blockchain-probe] ok provider=%s configurada=%v muestra=%d tx=%d en %.2fs",
		result.Provider, result.Configured, result.SampleEvents, result.TotalTx, result.ProbeSeconds)

	return c.JSON(result)
}

// ---------------------------------------------------------------------------
// Fase 1: estado y contenido del backup vivo
// ---------------------------------------------------------------------------

// Status resume cuántas comandas hay cacheadas, cuáles faltan por restaurar y
// cómo va el escaneo de la cadena.
func (h *BlockchainBackupHandler) Status(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can read blockchain backups"})
	}

	status, err := h.backupService.Status()
	if err != nil {
		log.Printf("[blockchain-backup] status fallido: %v", err)
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudo leer el estado del respaldo"})
	}

	return c.JSON(status)
}

// ListInvoices pagina el cache de comandas notarizadas.
//
// Query: status (all|missing|existing|error|unverified), q, page, page_size.
func (h *BlockchainBackupHandler) ListInvoices(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can read blockchain backups"})
	}

	filter := domain.BlockchainInvoiceFilter{
		Status:   strings.TrimSpace(c.Query("status")),
		Query:    c.Query("q"),
		Page:     probeQueryInt(c, "page"),
		PageSize: probeQueryInt(c, "page_size"),
	}

	page, err := h.backupService.ListInvoices(filter)
	if err != nil {
		log.Printf("[blockchain-backup] listado fallido: %v", err)
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudo leer el respaldo de comandas"})
	}

	return c.JSON(page)
}

// GetInvoice devuelve una comanda cacheada por el ID de la orden.
func (h *BlockchainBackupHandler) GetInvoice(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can read blockchain backups"})
	}

	orderID, err := uuid.Parse(c.Params("orderId"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "orderId inválido"})
	}

	rec, err := h.backupService.GetInvoice(orderID)
	if err != nil {
		if err == service.ErrInvoiceNotFound {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Comanda no encontrada en el respaldo"})
		}
		log.Printf("[blockchain-backup] lectura de %s fallida: %v", orderID, err)
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudo leer la comanda"})
	}

	return c.JSON(rec)
}

// ---------------------------------------------------------------------------
// Fase 2: barrido de la cadena
// ---------------------------------------------------------------------------

// StartScan lanza el barrido de la cadena para poblar el cache de comandas.
//
// Body (JSON, todo opcional):
//   - mode: "all" (descubre la ventana de actividad) o "range" (bloques explícitos)
//   - from_block / to_block: solo con mode = "range"
//   - window, parallelism: ajuste fino
//   - resume: continúa desde el cursor guardado si el rango coincide
func (h *BlockchainBackupHandler) StartScan(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can scan blockchain backups"})
	}

	var req domain.BlockchainScanRequest
	if len(c.Body()) > 0 {
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Body inválido: " + err.Error()})
		}
	}

	progress, err := h.scanService.StartScan(req)
	if err != nil {
		return scanErrorResponse(c, err)
	}

	return c.Status(fiber.StatusAccepted).JSON(progress)
}

// PauseScan detiene el barrido al terminar la ventana actual y guarda el cursor.
func (h *BlockchainBackupHandler) PauseScan(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can control blockchain scans"})
	}
	progress, err := h.scanService.PauseScan()
	if err != nil {
		return scanErrorResponse(c, err)
	}
	return c.JSON(progress)
}

// ResumeScan continúa un barrido en pausa.
func (h *BlockchainBackupHandler) ResumeScan(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can control blockchain scans"})
	}
	progress, err := h.scanService.ResumeScan()
	if err != nil {
		return scanErrorResponse(c, err)
	}
	return c.JSON(progress)
}

// CancelScan detiene el barrido conservando el cursor para poder reanudarlo.
func (h *BlockchainBackupHandler) CancelScan(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can control blockchain scans"})
	}
	progress, err := h.scanService.CancelScan()
	if err != nil {
		return scanErrorResponse(c, err)
	}
	return c.JSON(progress)
}

// ScanProgress devuelve el estado actual del barrido (fallback si no hay WS).
func (h *BlockchainBackupHandler) ScanProgress(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can read blockchain scans"})
	}
	return c.JSON(h.scanService.Progress())
}

// scanErrorResponse traduce los errores de dominio de la carga a HTTP.
func scanErrorResponse(c *fiber.Ctx, err error) error {
	switch {
	case errors.Is(err, service.ErrScanAlreadyRunning), errors.Is(err, service.ErrScanNotRunning):
		return c.Status(fiber.StatusConflict).JSON(fiber.Map{"error": err.Error()})
	case errors.Is(err, service.ErrArbiscanNotConfigured):
		return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"error": err.Error()})
	default:
		log.Printf("[blockchain-scan] error de API: %v", err)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
}

// ---------------------------------------------------------------------------
// Fase 3: restauración idempotente
// ---------------------------------------------------------------------------

// Restore crea (o repone) en la BD local las comandas del cache de respaldo.
//
// Body (JSON, todo opcional):
//   - mode: "missing_only" (solo crea lo que falta) o "deep_repair"
//     (además reconstruye los ítems de órdenes incompletas)
//   - dry_run: true para ver el resultado sin escribir nada
//   - tx_hashes: acota la restauración a comandas concretas (selección del usuario)
//   - limit: máximo de comandas a procesar
func (h *BlockchainBackupHandler) Restore(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can restore blockchain backups"})
	}

	var req domain.BlockchainRestoreRequest
	if len(c.Body()) > 0 {
		if err := c.BodyParser(&req); err != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Body inválido: " + err.Error()})
		}
	}

	result, err := h.restoreService.Restore(req)
	if err != nil {
		if errors.Is(err, service.ErrRestoreEmpty) {
			return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": err.Error()})
		}
		log.Printf("[blockchain-restore] error de API: %v", err)
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": err.Error()})
	}

	message := "Restauración completada"
	if result.DryRun {
		message = "Simulación de restauración (no se escribió nada)"
	}

	return c.JSON(fiber.Map{"message": message, "result": result})
}

// ---------------------------------------------------------------------------
// Fase 5: exportación, importación y verificación del respaldo
// ---------------------------------------------------------------------------

// ExportInvoices descarga todo el cache como respaldo comprimido (.json.gz).
//
// El contenido se genera en streaming: sirve igual con cientos o con miles de
// comandas, sin cargar el archivo entero en memoria.
func (h *BlockchainBackupHandler) ExportInvoices(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can export blockchain backups"})
	}

	filename := fmt.Sprintf("blockchain_invoices_%s.json.gz", time.Now().Format("20060102_150405"))
	c.Set(fiber.HeaderContentType, "application/gzip")
	c.Set(fiber.HeaderContentDisposition, fmt.Sprintf(`attachment; filename="%s"`, filename))

	c.Context().SetBodyStreamWriter(func(w *bufio.Writer) {
		written, err := h.backupService.WriteBackup(w)
		if err != nil {
			log.Printf("[blockchain-backup] export fallido tras %d registro(s): %v", written, err)
		} else {
			log.Printf("[blockchain-backup] export ok: %d registro(s)", written)
		}
		_ = w.Flush()
	})

	return nil
}

// ImportInvoices carga un respaldo exportado (.json.gz o JSON plano) al cache.
//
// Es idempotente: reimportar el mismo archivo no duplica comandas. El límite de
// tamaño depende de la configuración del servidor (BodyLimit).
func (h *BlockchainBackupHandler) ImportInvoices(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can import blockchain backups"})
	}

	file, err := c.FormFile("file")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Adjunta el archivo con el campo 'file'"})
	}
	opened, err := file.Open()
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "No se pudo abrir el archivo subido"})
	}
	defer opened.Close()

	result, err := h.backupService.ImportBackupStream(opened)
	if err != nil {
		log.Printf("[blockchain-backup] import fallido: %v", err)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	log.Printf("[blockchain-backup] import ok leidas=%d guardadas=%d invalidas=%d gz=%v",
		result.RecordsRead, result.RecordsSaved, result.InvalidLines, result.Gzipped)

	return c.JSON(fiber.Map{"message": "Respaldo importado al cache local", "result": result})
}

// VerifyInvoices re-verifica el hash de integridad de cada comanda cacheada y
// corrige el flag cacheado si estaba desactualizado.
func (h *BlockchainBackupHandler) VerifyInvoices(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can verify blockchain backups"})
	}

	result, err := h.backupService.VerifyInvoices()
	if err != nil {
		log.Printf("[blockchain-backup] verificación fallida: %v", err)
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudo verificar el respaldo"})
	}

	return c.JSON(result)
}

// ListContractTransactions muestra las transacciones hechas al contrato
// inteligente: cada notarización de comanda es una de esas transacciones.
func (h *BlockchainBackupHandler) ListContractTransactions(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can read blockchain backups"})
	}

	limit := probeQueryInt(c, "limit")
	if limit <= 0 {
		limit = 50
	}

	page, err := h.scanService.ListContractTransactions(limit)
	if err != nil {
		log.Printf("[blockchain-backup] transacciones del contrato fallidas: %v", err)
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}

	return c.JSON(page)
}

// ListContractEvents muestra las comandas notarizadas del contrato, ya
// decodificadas: es el "qué hay en esta dirección" antes de restaurar.
func (h *BlockchainBackupHandler) ListContractEvents(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can read blockchain backups"})
	}

	limit := probeQueryInt(c, "limit")
	if limit <= 0 {
		limit = 50
	}

	page, err := h.scanService.ListContractEvents(limit)
	if err != nil {
		log.Printf("[blockchain-backup] eventos del contrato fallidos: %v", err)
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}

	return c.JSON(page)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// probeQueryInt lee un entero opcional de la query; valores inválidos se ignoran.
func probeQueryInt(c *fiber.Ctx, name string) int {
	raw := c.Query(name)
	if raw == "" {
		return 0
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 0 {
		return 0
	}
	return n
}
