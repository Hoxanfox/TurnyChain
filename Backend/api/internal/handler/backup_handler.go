package handler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"strconv"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	"github.com/gofiber/fiber/v2"
)

type BackupHandler struct {
	backupService service.BackupService
}

func NewBackupHandler(s service.BackupService) *BackupHandler {
	return &BackupHandler{backupService: s}
}

func (h *BackupHandler) ExportCatalogBackup(c *fiber.Ctx) error {
	userRole, ok := c.Locals("user_role").(string)
	if !ok || userRole != "admin" {
		log.Printf("[backup] export forbidden path=%s role=%v", c.Path(), c.Locals("user_role"))
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can export backups"})
	}

	log.Printf("[backup] export requested path=%s by role=%s", c.Path(), userRole)

	backup, err := h.backupService.ExportCatalogBackup()
	if err != nil {
		log.Printf("[backup] export failed: %v", err)
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Could not generate backup"})
	}

	filename := fmt.Sprintf("catalog_backup_%s.json", time.Now().Format("20060102_150405"))
	c.Set(fiber.HeaderContentType, "application/json; charset=utf-8")
	c.Set(fiber.HeaderContentDisposition, fmt.Sprintf("attachment; filename=%s", filename))

	return c.JSON(backup)
}

func (h *BackupHandler) ImportCatalogBackup(c *fiber.Ctx) error {
	userRole, ok := c.Locals("user_role").(string)
	if !ok || userRole != "admin" {
		log.Printf("[backup] import forbidden path=%s role=%v", c.Path(), c.Locals("user_role"))
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can import backups"})
	}

	log.Printf("[backup] import requested path=%s by role=%s", c.Path(), userRole)

	var backup domain.CatalogBackup

	file, err := c.FormFile("file")
	if err == nil && file != nil {
		log.Printf("[backup] import received multipart file name=%s size=%d", file.Filename, file.Size)
		openedFile, openErr := file.Open()
		if openErr != nil {
			log.Printf("[backup] import failed opening file: %v", openErr)
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Could not read uploaded backup file"})
		}
		defer openedFile.Close()

		body, readErr := io.ReadAll(openedFile)
		if readErr != nil {
			log.Printf("[backup] import failed reading file: %v", readErr)
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Could not parse uploaded backup file"})
		}

		if unmarshalErr := json.Unmarshal(body, &backup); unmarshalErr != nil {
			log.Printf("[backup] import invalid JSON file: %v", unmarshalErr)
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Backup file must be valid JSON"})
		}
	} else {
		if parseErr := c.BodyParser(&backup); parseErr != nil {
			log.Printf("[backup] import invalid body JSON: %v", parseErr)
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Request body must contain a valid backup payload"})
		}
	}

	result, importErr := h.backupService.ImportCatalogBackup(&backup)
	if importErr != nil {
		log.Printf("[backup] import failed in service: %v", importErr)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": importErr.Error()})
	}

	log.Printf("[backup] import success tables=%d stations=%d printers=%d categories=%d ingredients=%d accompaniments=%d menu=%d", result.TablesImported, result.StationsImported, result.PrintersImported, result.CategoriesImported, result.IngredientsImported, result.AccompanimentsImported, result.MenuItemsImported)

	return c.JSON(fiber.Map{
		"message": "Catalog backup imported successfully",
		"result":  result,
	})
}

// parseBlockQuery lee los parámetros opcionales from_block / to_block de la URL.
func parseBlockQuery(c *fiber.Ctx) (from, to *uint64, err error) {
	if v := c.Query("from_block"); v != "" {
		n, parseErr := strconv.ParseUint(v, 10, 64)
		if parseErr != nil {
			return nil, nil, fmt.Errorf("from_block inválido: %s", v)
		}
		from = &n
	}
	if v := c.Query("to_block"); v != "" {
		n, parseErr := strconv.ParseUint(v, 10, 64)
		if parseErr != nil {
			return nil, nil, fmt.Errorf("to_block inválido: %s", v)
		}
		to = &n
	}
	return from, to, nil
}

func requireAdmin(c *fiber.Ctx) bool {
	userRole, ok := c.Locals("user_role").(string)
	if !ok || userRole != "admin" {
		log.Printf("[backup] blockchain forbidden path=%s role=%v", c.Path(), c.Locals("user_role"))
		return false
	}
	return true
}

// PreviewBlockchainBackup escanea la blockchain y devuelve el resumen de comandas
// notarizadas: cuántas hay en el contrato, cuántas en la BD local y cuántas faltan.
func (h *BackupHandler) PreviewBlockchainBackup(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can preview blockchain backups"})
	}

	from, to, parseErr := parseBlockQuery(c)
	if parseErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": parseErr.Error()})
	}

	backup, err := h.backupService.PreviewBlockchainOrders(from, to)
	if err != nil {
		log.Printf("[backup] blockchain preview failed: %v", err)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	return c.JSON(backup)
}

// ExportBlockchainBackup descarga el respaldo completo en JSON (desde la blockchain).
func (h *BackupHandler) ExportBlockchainBackup(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can export blockchain backups"})
	}

	from, to, parseErr := parseBlockQuery(c)
	if parseErr != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": parseErr.Error()})
	}

	backup, err := h.backupService.PreviewBlockchainOrders(from, to)
	if err != nil {
		log.Printf("[backup] blockchain export failed: %v", err)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	filename := fmt.Sprintf("blockchain_orders_backup_%s.json", time.Now().Format("20060102_150405"))
	c.Set(fiber.HeaderContentType, "application/json; charset=utf-8")
	c.Set(fiber.HeaderContentDisposition, fmt.Sprintf("attachment; filename=%s", filename))

	return c.JSON(backup)
}

// RestoreBlockchainBackup restaura comandas a la BD local. Si se envía el JSON de un
// backup descargado (body o archivo), usa ese; si no, vuelve a leer la blockchain.
func (h *BackupHandler) RestoreBlockchainBackup(c *fiber.Ctx) error {
	if !requireAdmin(c) {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Only admin can restore blockchain backups"})
	}

	var backup domain.BlockchainOrdersBackup
	hasPayload := false

	if file, err := c.FormFile("file"); err == nil && file != nil {
		openedFile, openErr := file.Open()
		if openErr != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "No se pudo leer el archivo subido"})
		}
		defer openedFile.Close()

		body, readErr := io.ReadAll(openedFile)
		if readErr != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "No se pudo leer el archivo subido"})
		}
		// Windows guarda archivos con BOM UTF-8: lo eliminamos antes de parsear
		body = bytes.TrimPrefix(body, []byte{0xEF, 0xBB, 0xBF})
		if unmarshalErr := json.Unmarshal(body, &backup); unmarshalErr != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "El archivo debe ser un backup JSON válido"})
		}
		hasPayload = len(backup.Invoices) > 0
	} else if body := c.Body(); len(body) > 0 {
		if unmarshalErr := json.Unmarshal(body, &backup); unmarshalErr != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "El cuerpo debe ser un backup JSON válido"})
		}
		hasPayload = len(backup.Invoices) > 0
	}

	if !hasPayload {
		// Sin payload: leer directamente desde la blockchain
		from, to, parseErr := parseBlockQuery(c)
		if parseErr != nil {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": parseErr.Error()})
		}
		fetched, fetchErr := h.backupService.PreviewBlockchainOrders(from, to)
		if fetchErr != nil {
			log.Printf("[backup] blockchain restore fetch failed: %v", fetchErr)
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": fetchErr.Error()})
		}
		backup = *fetched
	}

	result, err := h.backupService.RestoreBlockchainOrders(&backup)
	if err != nil {
		log.Printf("[backup] blockchain restore failed: %v", err)
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}

	log.Printf("[backup] blockchain restore ok processed=%d restored=%d items=%d skipped=%d decrypt_failed=%d",
		result.TotalProcessed, result.OrdersRestored, result.ItemsRestored, result.OrdersSkipped, result.DecryptFailed)

	return c.JSON(fiber.Map{
		"message": "Restauración desde blockchain completada",
		"result":  result,
	})
}
