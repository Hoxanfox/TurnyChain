package service

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/google/uuid"
)

// StaffCallBroadcaster es la vista mínima del hub de WebSocket que necesita el
// servicio de llamados (Interface Segregation + Dependency Inversion).
type StaffCallBroadcaster interface {
	BroadcastToRole(role string, msgType string, payload interface{})
	BroadcastToUser(userID string, msgType string, payload interface{})
}

// Errores de dominio de los llamados.
var (
	ErrStaffCallRateLimited = errors.New("espera unos segundos antes de enviar otro llamado")
	ErrStaffCallInvalid     = errors.New("el llamado no es válido")
	ErrStaffCallNotFound    = errors.New("llamado no encontrado")
)

// StaffCallService gestiona los llamados entre meseros y cajeros.
type StaffCallService interface {
	CreateCall(caller StaffCaller, req domain.CreateStaffCallRequest) (*domain.StaffCall, error)
	ListPending(userID uuid.UUID, role string) ([]domain.StaffCall, error)
	Acknowledge(id, userID uuid.UUID, userName string) (*domain.StaffCall, error)
	Cancel(id, userID uuid.UUID) (*domain.StaffCall, error)
}

// StaffCaller es quien emite el llamado.
type StaffCaller struct {
	ID       uuid.UUID
	Username string
	Role     string
}

type staffCallService struct {
	repo        repository.StaffCallRepository
	broadcaster StaffCallBroadcaster

	mu       sync.Mutex
	lastSent map[uuid.UUID]time.Time
	now      func() time.Time
}

// staffCallCooldown es el tiempo mínimo entre llamados del mismo usuario.
const staffCallCooldown = 15 * time.Second

// NewStaffCallService ensambla el servicio.
func NewStaffCallService(repo repository.StaffCallRepository, broadcaster StaffCallBroadcaster) StaffCallService {
	return &staffCallService{
		repo:        repo,
		broadcaster: broadcaster,
		lastSent:    make(map[uuid.UUID]time.Time),
		now:         time.Now,
	}
}

// CreateCall valida, persiste y difunde un llamado en tiempo real.
func (s *staffCallService) CreateCall(caller StaffCaller, req domain.CreateStaffCallRequest) (*domain.StaffCall, error) {
	message := strings.TrimSpace(req.Message)
	if message == "" {
		message = defaultStaffCallMessage(req.Kind)
	}
	if len(message) > 255 {
		message = message[:255]
	}

	// Rate limit: evita spam de vibraciones.
	s.mu.Lock()
	if last, ok := s.lastSent[caller.ID]; ok && s.now().Sub(last) < staffCallCooldown {
		s.mu.Unlock()
		return nil, ErrStaffCallRateLimited
	}
	s.lastSent[caller.ID] = s.now()
	s.mu.Unlock()

	// Resolver destinatario.
	var toUserID *uuid.UUID
	if raw := strings.TrimSpace(req.ToUserID); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			return nil, ErrStaffCallInvalid
		}
		toUserID = &id
	}
	toRole := strings.ToLower(strings.TrimSpace(req.ToRole))
	if toUserID == nil && toRole == "" {
		toRole = oppositeRole(caller.Role)
	}
	// Cualquier rol puede recibir llamados, excepto admin (el filtro del
	// frontend tampoco lo ofrece).
	if toUserID == nil && (toRole == "" || toRole == "admin") {
		return nil, ErrStaffCallInvalid
	}

	kind := strings.TrimSpace(req.Kind)
	if kind == "" {
		kind = domain.StaffCallKindCall
	}

	call := &domain.StaffCall{
		FromUserID: caller.ID,
		FromName:   caller.Username,
		FromRole:   caller.Role,
		ToUserID:   toUserID,
		ToRole:     toRole,
		Kind:       kind,
		Message:    message,
		Status:     domain.StaffCallStatusPending,
	}

	created, err := s.repo.Create(call)
	if err != nil {
		return nil, err
	}

	// Difundir en tiempo real.
	if toUserID != nil {
		s.broadcaster.BroadcastToUser(toUserID.String(), domain.StaffCallEventNew, created)
	} else {
		s.broadcaster.BroadcastToRole(toRole, domain.StaffCallEventNew, created)
	}

	return created, nil
}

func (s *staffCallService) ListPending(userID uuid.UUID, role string) ([]domain.StaffCall, error) {
	return s.repo.ListPending(userID, role)
}

// Acknowledge marca un llamado como atendido y avisa a quien lo emitió.
func (s *staffCallService) Acknowledge(id, userID uuid.UUID, userName string) (*domain.StaffCall, error) {
	call, err := s.repo.Acknowledge(id, userID, userName)
	if err != nil {
		return nil, ErrStaffCallNotFound
	}
	s.broadcaster.BroadcastToUser(call.FromUserID.String(), domain.StaffCallEventAck, call)
	s.broadcaster.BroadcastToRole(call.FromRole, domain.StaffCallEventAck, call)
	return call, nil
}

func (s *staffCallService) Cancel(id, userID uuid.UUID) (*domain.StaffCall, error) {
	call, err := s.repo.Cancel(id, userID)
	if err != nil {
		return nil, ErrStaffCallNotFound
	}
	s.broadcaster.BroadcastToRole(call.FromRole, domain.StaffCallEventAck, call)
	return call, nil
}

// oppositeRole devuelve el rol contrario al del emisor.
func oppositeRole(role string) string {
	if role == "mesero" {
		return "cajero"
	}
	return "mesero"
}

// defaultStaffCallMessage sugiere un mensaje según el tipo de llamado.
func defaultStaffCallMessage(kind string) string {
	switch kind {
	case domain.StaffCallKindHelp:
		return "Necesito una mano, por favor"
	case domain.StaffCallKindPayment:
		return "Necesito apoyo con un cobro en caja"
	default:
		return "Por favor ven un momento"
	}
}

// ValidateStaffCallTarget evita llamados inválidos según el rol del emisor.
func ValidateStaffCallTarget(callerRole, toRole string) error {
	switch callerRole {
	case "mesero":
		if toRole != "" && toRole != "cajero" && toRole != "mesero" {
			return fmt.Errorf("un mesero solo puede llamar a caja o a otro mesero")
		}
	case "cajero":
		if toRole != "" && toRole != "mesero" && toRole != "cajero" {
			return fmt.Errorf("un cajero solo puede llamar a meseros")
		}
	}
	return nil
}
