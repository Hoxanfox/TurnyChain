package handler

import (
	"context"
	"log"
	"strconv"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	"github.com/gofiber/fiber/v2"
)

// BlockchainBackupHandler expone el reconocimiento previo a la recuperación de
// comandas desde la blockchain (Fase 0 del plan de respaldo/restauración).
//
// Es un controller delgado (GRASP: Controller + Low Coupling): solo traduce la
// petición HTTP a opciones, delega en el servicio y serializa el resultado.
type BlockchainBackupHandler struct {
	probeService service.BlockchainProbeService
}

func NewBlockchainBackupHandler(probeService service.BlockchainProbeService) *BlockchainBackupHandler {
	return &BlockchainBackupHandler{probeService: probeService}
}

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
