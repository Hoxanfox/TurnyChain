package handler

import (
	"errors"
	"strconv"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
)

type ReceptionHandler struct {
	service service.ReceptionService
	vision  service.VisionService
}

func NewReceptionHandler(s service.ReceptionService, v service.VisionService) *ReceptionHandler {
	return &ReceptionHandler{service: s, vision: v}
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

type receptionWeighingPayload struct {
	WeightKg float64 `json:"weight_kg"`
	Label    string  `json:"label"`
}

type receptionItemPayload struct {
	ItemName      string                     `json:"item_name"`
	ItemType      string                     `json:"item_type"`
	BagCount      int                        `json:"bag_count"`
	TotalWeightKg float64                    `json:"total_weight_kg"`
	Notes         string                     `json:"notes"`
	Weighings     []receptionWeighingPayload `json:"weighings"`
}

type receptionPayload struct {
	SupplierName string                 `json:"supplier_name"`
	TemperatureC *float64               `json:"temperature_c"`
	PhotoURL     string                 `json:"photo_url"`
	Notes        string                 `json:"notes"`
	Items        []receptionItemPayload `json:"items"`
}

func (p receptionPayload) toDomain() *domain.Reception {
	rec := &domain.Reception{
		SupplierName: p.SupplierName,
		TemperatureC: p.TemperatureC,
		PhotoURL:     p.PhotoURL,
		Notes:        p.Notes,
		Items:        make([]domain.ReceptionItem, 0, len(p.Items)),
	}
	for _, item := range p.Items {
		di := domain.ReceptionItem{
			ItemName:      item.ItemName,
			ItemType:      item.ItemType,
			BagCount:      item.BagCount,
			TotalWeightKg: item.TotalWeightKg,
			Notes:         item.Notes,
			Weighings:     make([]domain.ReceptionWeighing, 0, len(item.Weighings)),
		}
		for _, w := range item.Weighings {
			di.Weighings = append(di.Weighings, domain.ReceptionWeighing{
				WeightKg: w.WeightKg,
				Label:    w.Label,
			})
		}
		rec.Items = append(rec.Items, di)
	}
	return rec
}

// receptionUserFromLocals obtiene el usuario de la sesión (acepta uuid o texto).
func receptionUserFromLocals(c *fiber.Ctx) (uuid.UUID, error) {
	switch v := c.Locals("user_id").(type) {
	case uuid.UUID:
		return v, nil
	case string:
		return uuid.Parse(v)
	default:
		return uuid.UUID{}, fiber.ErrUnauthorized
	}
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

func (h *ReceptionHandler) Create(c *fiber.Ctx) error {
	userID, err := receptionUserFromLocals(c)
	if err != nil {
		return err
	}
	payload := new(receptionPayload)
	if err := c.BodyParser(payload); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request payload"})
	}

	rec, err := h.service.Create(userID, payload.toDomain())
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	return c.Status(fiber.StatusCreated).JSON(rec)
}

func (h *ReceptionHandler) List(c *fiber.Ctx) error {
	limit, _ := strconv.Atoi(c.Query("limit", "20"))
	page, _ := strconv.Atoi(c.Query("page", "1"))
	if page < 1 {
		page = 1
	}

	list, total, err := h.service.List(limit, (page-1)*limit)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Could not list receptions"})
	}
	return c.JSON(fiber.Map{"data": list, "total": total, "page": page, "limit": limit})
}

func (h *ReceptionHandler) Get(c *fiber.Ctx) error {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid ID"})
	}
	rec, err := h.service.Get(id)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Reception not found"})
	}
	return c.JSON(rec)
}

func (h *ReceptionHandler) GetByFolio(c *fiber.Ctx) error {
	folio := c.Params("folio")
	if folio == "" {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Folio is required"})
	}
	rec, err := h.service.GetByFolio(folio)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Reception not found"})
	}
	return c.JSON(rec)
}

func (h *ReceptionHandler) Update(c *fiber.Ctx) error {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid ID"})
	}
	payload := new(receptionPayload)
	if err := c.BodyParser(payload); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request payload"})
	}

	rec, err := h.service.Update(id, payload.toDomain())
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(rec)
}

func (h *ReceptionHandler) Confirm(c *fiber.Ctx) error {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid ID"})
	}
	if err := h.service.Confirm(id); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	rec, err := h.service.Get(id)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Could not reload reception"})
	}
	return c.JSON(rec)
}

func (h *ReceptionHandler) Cancel(c *fiber.Ctx) error {
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid ID"})
	}
	if err := h.service.Cancel(id); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	return c.SendStatus(fiber.StatusNoContent)
}

func (h *ReceptionHandler) ListBags(c *fiber.Ctx) error {
	limit, _ := strconv.Atoi(c.Query("limit", "50"))
	page, _ := strconv.Atoi(c.Query("page", "1"))
	if page < 1 {
		page = 1
	}

	list, total, err := h.service.ListBags(c.Query("status"), c.Query("item_type"), c.Query("item_name"), limit, (page-1)*limit)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Could not list bags"})
	}
	return c.JSON(fiber.Map{"data": list, "total": total, "page": page, "limit": limit})
}

// ListBagNames devuelve los productos/cortes distintos en bodega para el
// filtro por producto del panel.
func (h *ReceptionHandler) ListBagNames(c *fiber.Ctx) error {
	names, err := h.service.ListBagItemNames()
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "Could not list bag names"})
	}
	return c.JSON(fiber.Map{"data": names})
}

func (h *ReceptionHandler) BagMovement(c *fiber.Ctx) error {
	bagID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid ID"})
	}
	payload := struct {
		Action string `json:"action"`
		Reason string `json:"reason"`
	}{}
	if err := c.BodyParser(&payload); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Invalid request payload"})
	}

	var user *uuid.UUID
	if id, err := receptionUserFromLocals(c); err == nil {
		user = &id
	}

	if err := h.service.BagMovement(bagID, payload.Action, payload.Reason, user); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
	}
	return c.SendStatus(fiber.StatusNoContent)
}

// AnalyzePhoto lee una foto con la cadena de visión (API de nube con respaldo
// en el OCR local) y devuelve los pesos detectados para precargar la recepción.
func (h *ReceptionHandler) AnalyzePhoto(c *fiber.Ctx) error {
	if userID, err := receptionUserFromLocals(c); err == nil && !photoLimiter.allow(userID.String()) {
		return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{"error": "Demasiadas lecturas de fotos: espera un minuto y vuelve a intentar."})
	}
	file, err := c.FormFile("photo")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Photo file is required"})
	}
	if file.Size > 15*1024*1024 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "La foto supera los 15 MB"})
	}

	src, err := file.Open()
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudo leer la foto"})
	}
	defer src.Close()

	analysis, err := h.vision.AnalyzePhoto(file.Filename, src)
	if err != nil {
		if errors.Is(err, service.ErrInvalidPhoto) {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(analysis)
}

// ComparePhoto ejecuta la misma foto contra la API de visión y el OCR local
// (herramienta de evaluación de la Fase 2 para elegir el motor con datos
// reales). Solo admin: cada prueba consume la API configurada.
func (h *ReceptionHandler) ComparePhoto(c *fiber.Ctx) error {
	if userID, err := receptionUserFromLocals(c); err == nil && !photoLimiter.allow(userID.String()) {
		return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{"error": "Demasiadas lecturas de fotos: espera un minuto y vuelve a intentar."})
	}
	comparator, ok := h.vision.(service.VisionComparator)
	if !ok {
		return c.Status(fiber.StatusNotImplemented).JSON(fiber.Map{"error": "Comparación de motores no disponible"})
	}

	file, err := c.FormFile("photo")
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Photo file is required"})
	}
	if file.Size > 15*1024*1024 {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "La foto supera los 15 MB"})
	}

	src, err := file.Open()
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudo leer la foto"})
	}
	defer src.Close()

	comparison, err := comparator.CompareEngines(file.Filename, src)
	if err != nil {
		return c.Status(fiber.StatusBadGateway).JSON(fiber.Map{"error": err.Error()})
	}
	return c.JSON(comparison)
}
