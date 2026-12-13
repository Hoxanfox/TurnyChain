package handler

import (
	"log"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/utils"
	"github.com/gofiber/fiber/v2"
)

type SettingHandler struct {
	Service service.SettingService
}

func NewSettingHandler(s service.SettingService) *SettingHandler {
	return &SettingHandler{Service: s}
}

func (h *SettingHandler) GetAllSettings(c *fiber.Ctx) error {
	settings, err := h.Service.GetAllSettings()
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": err.Error()})
	}
	// Los secretos (App Password del correo, tokens...) nunca salen en texto
	// plano por HTTP: se devuelven enmascarados. "" = sin configurar.
	for i := range settings {
		if utils.IsSecretSettingKey(settings[i].Key) {
			settings[i].Value = utils.MaskSecretValue(settings[i].Value)
		}
	}
	return c.JSON(settings)
}

func (h *SettingHandler) GetSetting(c *fiber.Ctx) error {
	key := c.Params("key")
	setting, err := h.Service.GetSetting(key)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": err.Error()})
	}
	if setting == nil {
		// El setting puede no existir aun (p. ej. table_layout sin configurar):
		// se responde 200 con valor nulo en vez de 404 para no ensuciar la consola
		// de los clientes con errores falsos.
		return c.JSON(fiber.Map{"key": key, "value": nil})
	}
	if utils.IsSecretSettingKey(setting.Key) {
		setting.Value = utils.MaskSecretValue(setting.Value)
	}
	return c.JSON(setting)
}

func (h *SettingHandler) UpsertSetting(c *fiber.Ctx) error {
	var payload struct {
		Key   string `json:"key"`
		Value string `json:"value"`
	}
	if err := c.BodyParser(&payload); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request payload"})
	}

	// Solo admin puede modificar credenciales y otros secretos.
	if utils.IsSecretSettingKey(payload.Key) {
		userRole, _ := c.Locals("user_role").(string)
		if userRole != "admin" {
			log.Printf("[settings] escritura de secreto %q denegada role=%v", payload.Key, c.Locals("user_role"))
			return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": "Solo el administrador puede modificar credenciales"})
		}
	}

	err := h.Service.UpsertSetting(payload.Key, payload.Value)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": err.Error()})
	}

	return c.Status(fiber.StatusOK).JSON(fiber.Map{"message": "Setting updated successfully"})
}

func (h *SettingHandler) UploadSettingImage(c *fiber.Ctx) error {
	key := c.FormValue("key")
	if key == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Setting key is required"})
	}

	file, err := c.FormFile("image")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Image file is required"})
	}

	url, err := h.Service.UploadSettingImage(key, file)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": err.Error()})
	}

	return c.Status(fiber.StatusOK).JSON(fiber.Map{
		"message": "Image uploaded successfully",
		"url":     url,
	})
}
