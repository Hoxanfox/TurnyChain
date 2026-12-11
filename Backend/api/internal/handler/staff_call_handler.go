package handler

import (
	"log"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/service"
	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
)

// StaffCallHandler expone los llamados rápidos entre meseros y cajeros.
type StaffCallHandler struct {
	service  service.StaffCallService
	userRepo repository.UserRepository
}

// NewStaffCallHandler ensambla el handler.
func NewStaffCallHandler(s service.StaffCallService, userRepo repository.UserRepository) *StaffCallHandler {
	return &StaffCallHandler{service: s, userRepo: userRepo}
}

// staffCallerFromLocals construye el emisor a partir de la sesión.
func (h *StaffCallHandler) staffCallerFromLocals(c *fiber.Ctx) (service.StaffCaller, error) {
	caller := service.StaffCaller{}

	// user_id llega como uuid.UUID (no como string): hay que aceptar ambos tipos
	// para no devolver 401 por una aserción de tipo fallida.
	var id uuid.UUID
	switch v := c.Locals("user_id").(type) {
	case uuid.UUID:
		id = v
	case string:
		parsed, err := uuid.Parse(v)
		if err != nil {
			return caller, fiber.ErrUnauthorized
		}
		id = parsed
	default:
		return caller, fiber.ErrUnauthorized
	}
	caller.ID = id

	role, _ := c.Locals("user_role").(string)
	caller.Role = role

	// El username se resuelve desde la BD para mostrar "Fulanito llama".
	if h.userRepo != nil {
		if u, err := h.userRepo.GetUserByID(id); err == nil && u != nil {
			caller.Username = u.Username
		}
	}
	if caller.Username == "" {
		caller.Username = id.String()[:8]
	}
	return caller, nil
}

// CreateCall crea un llamado y lo difunde en tiempo real.
func (h *StaffCallHandler) CreateCall(c *fiber.Ctx) error {
	caller, err := h.staffCallerFromLocals(c)
	if err != nil {
		return err
	}

	var req domain.CreateStaffCallRequest
	if err := c.BodyParser(&req); err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "Body inválido"})
	}
	if err := service.ValidateStaffCallTarget(caller.Role, req.ToRole); err != nil {
		return c.Status(fiber.StatusForbidden).JSON(fiber.Map{"error": err.Error()})
	}

	call, err := h.service.CreateCall(caller, req)
	if err != nil {
		if err == service.ErrStaffCallRateLimited {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{"error": err.Error()})
		}
		if err == service.ErrStaffCallInvalid {
			return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": err.Error()})
		}
		log.Printf("[staff-call] error creando llamado: %v", err)
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudo crear el llamado"})
	}

	return c.Status(fiber.StatusCreated).JSON(call)
}

// ListPending devuelve los llamados pendientes del usuario autenticado.
func (h *StaffCallHandler) ListPending(c *fiber.Ctx) error {
	caller, err := h.staffCallerFromLocals(c)
	if err != nil {
		return err
	}
	calls, err := h.service.ListPending(caller.ID, caller.Role)
	if err != nil {
		return c.Status(fiber.StatusInternalServerError).JSON(fiber.Map{"error": "No se pudieron leer los llamados"})
	}
	if calls == nil {
		calls = []domain.StaffCall{}
	}
	return c.JSON(calls)
}

// Acknowledge marca un llamado como atendido ("Voy").
func (h *StaffCallHandler) Acknowledge(c *fiber.Ctx) error {
	caller, err := h.staffCallerFromLocals(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "id inválido"})
	}

	call, err := h.service.Acknowledge(id, caller.ID, caller.Username)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Llamado no encontrado"})
	}
	return c.JSON(call)
}

// Cancel cancela un llamado.
func (h *StaffCallHandler) Cancel(c *fiber.Ctx) error {
	caller, err := h.staffCallerFromLocals(c)
	if err != nil {
		return err
	}
	id, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return c.Status(fiber.StatusBadRequest).JSON(fiber.Map{"error": "id inválido"})
	}

	call, err := h.service.Cancel(id, caller.ID)
	if err != nil {
		return c.Status(fiber.StatusNotFound).JSON(fiber.Map{"error": "Llamado no encontrado"})
	}
	return c.JSON(call)
}
