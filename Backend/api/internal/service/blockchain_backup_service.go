package service

import (
	"errors"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/google/uuid"
)

// ErrInvoiceNotFound indica que una comanda no está en el cache del respaldo.
var ErrInvoiceNotFound = errors.New("comanda no encontrada en el respaldo")

const (
	defaultInvoicePageSize = 25
	maxInvoicePageSize     = 200
	maxInvoiceQueryLength  = 120
)

// BlockchainBackupService expone el "backup vivo" de comandas notarizadas: el
// cache local desde el que se restaura la BD sin volver a escanear la cadena.
type BlockchainBackupService interface {
	// Status resume el estado del respaldo frente a la BD local.
	Status() (*domain.BlockchainBackupStatus, error)
	// ListInvoices pagina el cache con filtros.
	ListInvoices(filter domain.BlockchainInvoiceFilter) (*domain.BlockchainInvoicePage, error)
	// GetInvoice devuelve una comanda del cache por el ID de la orden.
	GetInvoice(orderID uuid.UUID) (*domain.BlockchainInvoiceRecord, error)
	// GetInvoiceByTxHash devuelve una comanda del cache por su transacción.
	GetInvoiceByTxHash(txHash string) (*domain.BlockchainInvoiceRecord, error)

	// SaveInvoices cachea comandas descubiertas (escaneo, receipt o importación).
	// Es idempotente: reinsertar la misma comanda nunca duplica filas.
	SaveInvoices(records []*domain.BlockchainInvoiceRecord) (int, error)

	// GetScanState devuelve el cursor del escaneo de la cadena.
	GetScanState() (*domain.BlockchainScanState, error)
	// SaveScanState guarda el cursor del escaneo.
	SaveScanState(state *domain.BlockchainScanState) error
}

type blockchainBackupService struct {
	repo repository.BlockchainInvoiceRepository
	now  func() time.Time
}

// NewBlockchainBackupService ensambla el servicio (Creator).
func NewBlockchainBackupService(repo repository.BlockchainInvoiceRepository) BlockchainBackupService {
	return &blockchainBackupService{repo: repo, now: time.Now}
}

// Status compone el resumen del cache con el cursor del escaneo.
func (s *blockchainBackupService) Status() (*domain.BlockchainBackupStatus, error) {
	status, err := s.repo.Summary()
	if err != nil {
		return nil, err
	}

	scan, err := s.repo.GetScanState()
	if err != nil {
		return nil, err
	}
	status.Scan = scan

	return status, nil
}

// ListInvoices normaliza el filtro y pagina el cache.
func (s *blockchainBackupService) ListInvoices(filter domain.BlockchainInvoiceFilter) (*domain.BlockchainInvoicePage, error) {
	filter = normalizeInvoiceFilter(filter)
	return s.repo.List(filter)
}

// normalizeInvoiceFilter acota los valores del filtro para que la UI no pueda
// pedir páginas gigantes ni filtros arbitrarios (Protected Variations).
func normalizeInvoiceFilter(f domain.BlockchainInvoiceFilter) domain.BlockchainInvoiceFilter {
	if f.Page < 1 {
		f.Page = 1
	}
	if f.PageSize < 1 {
		f.PageSize = defaultInvoicePageSize
	}
	if f.PageSize > maxInvoicePageSize {
		f.PageSize = maxInvoicePageSize
	}

	f.Query = strings.TrimSpace(f.Query)
	if len(f.Query) > maxInvoiceQueryLength {
		f.Query = f.Query[:maxInvoiceQueryLength]
	}

	switch strings.TrimSpace(f.Status) {
	case "missing", "existing", "error", "unverified":
		f.Status = strings.TrimSpace(f.Status)
	default:
		f.Status = "all"
	}

	return f
}

func (s *blockchainBackupService) GetInvoice(orderID uuid.UUID) (*domain.BlockchainInvoiceRecord, error) {
	rec, err := s.repo.GetByOrderID(orderID)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, ErrInvoiceNotFound
		}
		return nil, err
	}
	return rec, nil
}

func (s *blockchainBackupService) GetInvoiceByTxHash(txHash string) (*domain.BlockchainInvoiceRecord, error) {
	rec, err := s.repo.GetByTxHash(txHash)
	if err != nil {
		if errors.Is(err, repository.ErrNotFound) {
			return nil, ErrInvoiceNotFound
		}
		return nil, err
	}
	return rec, nil
}

// SaveInvoices completa los campos derivados antes de persistir.
func (s *blockchainBackupService) SaveInvoices(records []*domain.BlockchainInvoiceRecord) (int, error) {
	now := s.now().UTC()
	for _, rec := range records {
		if rec == nil {
			continue
		}
		if rec.Source == "" {
			rec.Source = domain.InvoiceSourceScan
		}
		if rec.DiscoveredAt.IsZero() {
			rec.DiscoveredAt = now
		}
	}
	return s.repo.UpsertBatch(records)
}

func (s *blockchainBackupService) GetScanState() (*domain.BlockchainScanState, error) {
	return s.repo.GetScanState()
}

func (s *blockchainBackupService) SaveScanState(state *domain.BlockchainScanState) error {
	if state == nil {
		return errors.New("el estado del escaneo es obligatorio")
	}
	if state.Status == "" {
		state.Status = domain.ScanStatusIdle
	}
	return s.repo.SaveScanState(state)
}
