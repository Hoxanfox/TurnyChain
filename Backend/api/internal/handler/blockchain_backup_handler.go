package handler

import (
	"context"
	"log"
	"strconv"
	"strings"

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
	probeService  service.BlockchainProbeService
	backupService service.BlockchainBackupService
}

func NewBlockchainBackupHandler(
	probeService service.BlockchainProbeService,
	backupService service.BlockchainBackupService,
) *BlockchainBackupHandler {
	return &BlockchainBackupHandler{probeService: probeService, backupService: backupService}
}

// ---------------------------------------------------------------------------
// Fase 0: reconocimiento
// ---------------------------------------------------------------------------

// Probe devuelve el informe de reconocimiento: límites reales del nodo RPC,
// ventana de actividad del contrato y plan estimado de barrido.
//
// Acepta por query (todas opcionales):
//   - sample_depth: niveles de refinamiento del muestreo (más = más preciso).
//   - parallelism:  consultas simultáneas al RPC.
//   - window:       bloques por ventana de muestreo (0 = límite medido).
//
// Responde a GET y POST para poder probarlo también desde el navegador.
func (h *BlockchainBackupHandler) Probe(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can probe blockchain backups"})
	}

	opts := service.ProbeOptions{
		SampleDepth: probeQueryInt(c, "sample_depth"),
		Parallelism: probeQueryInt(c, "parallelism"),
		Window:      probeQueryInt(c, "window"),
	}

	result, err := h.probeService.Probe(context.Background(), opts)
	if err != nil {
		log.Printf("[blockchain-probe] reconocimiento fallido: %v", err)
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}

	log.Printf("[blockchain-probe] ok network=%s provider=%s blocks=%d calls=%d regions=%d eta=%ds",
		result.Network, result.Provider, result.LatestBlock, result.RPCCallsUsed,
		len(result.Regions), result.ScanPlan.ETASeconds)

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
