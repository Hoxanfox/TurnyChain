package service

import (
	"fmt"
	"strings"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/google/uuid"
)

type ReceptionService interface {
	Create(userID uuid.UUID, rec *domain.Reception) (*domain.Reception, error)
	Update(id uuid.UUID, rec *domain.Reception) (*domain.Reception, error)
	Get(id uuid.UUID) (*domain.Reception, error)
	GetByFolio(folio string) (*domain.Reception, error)
	List(limit, offset int) ([]domain.Reception, int, error)
	Confirm(id uuid.UUID) error
	Cancel(id uuid.UUID) error
	ListBags(status, itemType, itemName string, limit, offset int) ([]domain.StockBag, int, error)
	ListBagItemNames() ([]string, error)
	BagMovement(bagID uuid.UUID, action, reason string, user *uuid.UUID) error
}

type receptionService struct {
	repo repository.ReceptionRepository
}

func NewReceptionService(repo repository.ReceptionRepository) ReceptionService {
	return &receptionService{repo: repo}
}

var validItemTypes = map[string]bool{
	domain.ReceptionItemRawPork:    true,
	domain.ReceptionItemMarinated:  true,
	domain.ReceptionItemBagOther:   true,
	domain.ReceptionItemSemiCooked: true,
	domain.ReceptionItemOther:      true,
}

// normalize valida la recepción y completa datos derivados (pesajes por
// defecto, totales y tipo de ítem). Una recepción sin productos es válida
// como borrador (p. ej. para imprimir formatos en blanco).
func normalize(rec *domain.Reception) error {
	if len(rec.Items) == 0 {
		return nil
	}

	for i := range rec.Items {
		item := &rec.Items[i]
		item.ItemName = strings.TrimSpace(item.ItemName)
		if item.ItemName == "" {
			return fmt.Errorf("todos los productos deben tener nombre")
		}
		if item.ItemType == "" {
			item.ItemType = domain.ReceptionItemOther
		}
		if !validItemTypes[item.ItemType] {
			return fmt.Errorf("tipo de producto inválido: %q", item.ItemType)
		}

		// Sanitiza pesajes: solo positivos y dentro del máximo de casillas.
		weighings := make([]domain.ReceptionWeighing, 0, len(item.Weighings))
		for _, w := range item.Weighings {
			if w.WeightKg <= 0 {
				continue
			}
			weighings = append(weighings, w)
		}
		if len(weighings) > domain.MaxWeighingsPerItem {
			return fmt.Errorf("el producto %q tiene más de %d pesajes", item.ItemName, domain.MaxWeighingsPerItem)
		}

		// Si no cargó pesajes pero sí bolsas y peso total, se reparte por igual
		// (el operario puede corregir cada peso después).
		if len(weighings) == 0 && item.BagCount > 0 && item.TotalWeightKg > 0 {
			if item.BagCount > domain.MaxWeighingsPerItem {
				return fmt.Errorf("el producto %q no puede tener más de %d bolsas", item.ItemName, domain.MaxWeighingsPerItem)
			}
			perBag := item.TotalWeightKg / float64(item.BagCount)
			for n := 1; n <= item.BagCount; n++ {
				weighings = append(weighings, domain.ReceptionWeighing{Seq: n, WeightKg: perBag})
			}
		}
		item.Weighings = weighings

		// El total es la suma real de los pesajes.
		total := 0.0
		for _, w := range item.Weighings {
			total += w.WeightKg
		}
		if total > 0 {
			item.TotalWeightKg = total
		}
		if item.BagCount == 0 {
			item.BagCount = len(item.Weighings)
		}
		if item.TotalWeightKg <= 0 {
			return fmt.Errorf("el producto %q debe tener peso o pesajes", item.ItemName)
		}
	}
	return nil
}

func (s *receptionService) Create(userID uuid.UUID, rec *domain.Reception) (*domain.Reception, error) {
	if err := normalize(rec); err != nil {
		return nil, err
	}
	folio, err := s.repo.NextFolio()
	if err != nil {
		return nil, err
	}
	rec.ID = uuid.New()
	rec.Folio = folio
	rec.Status = domain.ReceptionStatusDraft
	rec.ReceivedBy = userID
	if err := s.repo.Create(rec); err != nil {
		return nil, err
	}
	return s.repo.GetByID(rec.ID)
}

func (s *receptionService) Update(id uuid.UUID, rec *domain.Reception) (*domain.Reception, error) {
	if err := normalize(rec); err != nil {
		return nil, err
	}
	rec.ID = id
	if err := s.repo.Update(rec); err != nil {
		return nil, err
	}
	return s.repo.GetByID(id)
}

func (s *receptionService) Get(id uuid.UUID) (*domain.Reception, error) {
	return s.repo.GetByID(id)
}

func (s *receptionService) GetByFolio(folio string) (*domain.Reception, error) {
	return s.repo.GetByFolio(folio)
}

func (s *receptionService) List(limit, offset int) ([]domain.Reception, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	return s.repo.List(limit, offset)
}

func (s *receptionService) Confirm(id uuid.UUID) error {
	// Para confirmar hace falta al menos un producto con pesajes: al
	// confirmar se crean las bolsas del inventario.
	rec, err := s.repo.GetByID(id)
	if err != nil {
		return err
	}
	totalWeighings := 0
	for _, item := range rec.Items {
		totalWeighings += len(item.Weighings)
	}
	if totalWeighings == 0 {
		return fmt.Errorf("agrega productos con pesajes antes de confirmar")
	}
	return s.repo.Confirm(id)
}

func (s *receptionService) Cancel(id uuid.UUID) error {
	return s.repo.SetStatus(id, domain.ReceptionStatusCancelled)
}

func (s *receptionService) ListBags(status, itemType, itemName string, limit, offset int) ([]domain.StockBag, int, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	return s.repo.ListBags(status, itemType, itemName, limit, offset)
}

// ListBagItemNames devuelve los productos/cortes distintos en bodega.
func (s *receptionService) ListBagItemNames() ([]string, error) {
	return s.repo.ListBagItemNames()
}

// BagMovement registra una salida/reserva/merma/devolución de una bolsa.
func (s *receptionService) BagMovement(bagID uuid.UUID, action, reason string, user *uuid.UUID) error {
	var status, movement string
	switch strings.TrimSpace(action) {
	case "reservar":
		status, movement = domain.BagStatusReserved, "out"
	case "usar":
		status, movement = domain.BagStatusUsed, "out"
	case "merma":
		status, movement = domain.BagStatusWaste, "waste"
	case "devolver":
		status, movement = domain.BagStatusAvailable, "adjust"
	default:
		return fmt.Errorf("acción inválida: %q", action)
	}

	m := domain.StockMovement{Movement: movement, Reason: reason, CreatedBy: user}
	return s.repo.SetBagStatus(bagID, status, m)
}
