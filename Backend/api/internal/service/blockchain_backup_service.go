package service

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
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
	verifyPageSize         = 200
	verifyMaxWarnings      = 200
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

	// ListRecordsForExport pagina el cache completo para exportarlo sin cargarlo
	// entero en memoria.
	ListRecordsForExport(limit, offset int) ([]*domain.BlockchainInvoiceRecord, error)
	// VerifyInvoices re-verifica la integridad de todo el cache local.
	VerifyInvoices() (*domain.BlockchainVerifyResult, error)

	// WriteBackup vuelca el cache completo como respaldo comprimido (.json.gz).
	// Escribe en streaming: nunca arma el archivo entero en memoria.
	WriteBackup(w io.Writer) (int, error)
	// ImportBackupStream carga un respaldo exportado (JSON plano o .json.gz) al
	// cache local. Es idempotente: reimportar el mismo archivo no duplica filas.
	ImportBackupStream(r io.Reader) (*domain.BlockchainImportResult, error)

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

// ListRecordsForExport pagina el cache completo.
func (s *blockchainBackupService) ListRecordsForExport(limit, offset int) ([]*domain.BlockchainInvoiceRecord, error) {
	return s.repo.ListAllRecords(limit, offset)
}

// VerifyInvoices re-verifica la integridad de cada comanda cacheada y corrige el
// flag hash_verified si quedó desactualizado. Recorre el cache por lotes para no
// cargarlo entero en memoria.
func (s *blockchainBackupService) VerifyInvoices() (*domain.BlockchainVerifyResult, error) {
	started := s.now().UTC()
	result := &domain.BlockchainVerifyResult{Warnings: make([]string, 0)}

	offset := 0
	for {
		batch, err := s.repo.ListAllRecords(verifyPageSize, offset)
		if err != nil {
			return nil, err
		}
		if len(batch) == 0 {
			break
		}
		offset += len(batch)

		for _, rec := range batch {
			result.Checked++

			if rec == nil || rec.DecryptError != nil || len(rec.InvoiceJSON) == 0 {
				result.Unreadable++
				continue
			}

			var invoice domain.BlockchainInvoice
			if err := json.Unmarshal(rec.InvoiceJSON, &invoice); err != nil {
				result.Unreadable++
				result.Warnings = appendBounded(result.Warnings,
					fmt.Sprintf("Tx %s: payload inválido (%s)", truncateForLog(rec.TxHash), err.Error()),
					verifyMaxWarnings)
				continue
			}

			ok := invoice.VerifyHash()
			if ok {
				result.Valid++
			} else {
				result.HashInvalid++
				result.Warnings = appendBounded(result.Warnings,
					fmt.Sprintf("Comanda %s: el hash de integridad no coincide", invoice.OrderID),
					verifyMaxWarnings)
			}

			// El flag cacheado es solo un atajo: si está desactualizado, se corrige.
			if rec.HashVerified != ok {
				if err := s.repo.SetHashVerified(rec.TxHash, ok); err == nil {
					result.Updated++
				}
			}
		}

		if len(batch) < verifyPageSize {
			break
		}
	}

	result.Seconds = s.now().UTC().Sub(started).Seconds()
	if result.Seconds < 0 {
		result.Seconds = 0
	}

	return result, nil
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

// Tamaños de lote para exportar e importar respaldos.
const (
	exportPageSize  = 200
	importBatchSize = 200
)

// WriteBackup vuelca todo el cache como respaldo comprimido en formato de líneas
// JSON (una comanda por línea), con un encabezado de metadatos en la primera.
//
// Se pagina la lectura y se hace flush por lote: sirve para volcados grandes sin
// agotar la memoria ni el disco.
func (s *blockchainBackupService) WriteBackup(w io.Writer) (int, error) {
	gz := gzip.NewWriter(w)

	written, err := s.writeBackupRecords(gz)
	closeErr := gz.Close()
	if err != nil {
		return written, err
	}
	return written, closeErr
}

func (s *blockchainBackupService) writeBackupRecords(w io.Writer) (int, error) {
	enc := json.NewEncoder(w)

	summary, err := s.repo.Summary()
	if err != nil {
		return 0, err
	}

	meta := domain.BlockchainBackupFileMeta{
		Backup:      domain.BackupFileIdentifier,
		Version:     domain.BackupFileVersion,
		GeneratedAt: s.now().UTC(),
		Records:     summary.CachedInvoices,
	}
	if err := enc.Encode(meta); err != nil {
		return 0, err
	}

	written := 0
	offset := 0
	for {
		batch, err := s.repo.ListAllRecords(exportPageSize, offset)
		if err != nil {
			return written, err
		}
		if len(batch) == 0 {
			break
		}

		for _, rec := range batch {
			if err := enc.Encode(rec); err != nil {
				return written, err
			}
			written++
		}

		offset += len(batch)
		if len(batch) < exportPageSize {
			break
		}
	}

	return written, nil
}

// ImportBackupStream carga un respaldo exportado al cache local.
//
// Acepta el archivo comprimido (.json.gz) o el JSON plano, y lo recorre línea por
// línea para no cargarlo entero en memoria. Cada lote se escribe en su propia
// transacción, así un archivo interrumpido se puede reimportar sin duplicar.
func (s *blockchainBackupService) ImportBackupStream(r io.Reader) (*domain.BlockchainImportResult, error) {
	started := s.now().UTC()
	result := &domain.BlockchainImportResult{}

	br := bufio.NewReader(r)
	magic, err := br.Peek(2)
	if err != nil && err != io.EOF {
		return nil, fmt.Errorf("no se pudo leer el archivo: %w", err)
	}
	if len(magic) == 2 && magic[0] == 0x1f && magic[1] == 0x8b {
		gz, gzErr := gzip.NewReader(br)
		if gzErr != nil {
			return nil, fmt.Errorf("archivo comprimido inválido: %w", gzErr)
		}
		defer gz.Close()
		result.Gzipped = true
		br = bufio.NewReader(gz)
	}

	batch := make([]*domain.BlockchainInvoiceRecord, 0, importBatchSize)
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		for _, rec := range batch {
			if rec.Source == "" {
				rec.Source = domain.InvoiceSourceImport
			}
		}
		saved, err := s.SaveInvoices(batch)
		if err != nil {
			return err
		}
		result.RecordsSaved += saved
		batch = batch[:0]
		return nil
	}

	for {
		line, readErr := br.ReadBytes('\n')
		if trimmed := bytes.TrimSpace(line); len(trimmed) > 0 {
			var rec domain.BlockchainInvoiceRecord
			if jErr := json.Unmarshal(trimmed, &rec); jErr != nil || strings.TrimSpace(rec.TxHash) == "" {
				// Puede ser el encabezado de metadatos del propio archivo.
				var meta domain.BlockchainBackupFileMeta
				if json.Unmarshal(trimmed, &meta) != nil || meta.Backup != domain.BackupFileIdentifier {
					result.InvalidLines++
				}
			} else {
				result.RecordsRead++
				batch = append(batch, &rec)
				if len(batch) >= importBatchSize {
					if fErr := flush(); fErr != nil {
						return result, fErr
					}
				}
			}
		}

		if readErr != nil {
			if readErr == io.EOF {
				break
			}
			return result, readErr
		}
	}

	if err := flush(); err != nil {
		return result, err
	}

	result.Seconds = s.now().UTC().Sub(started).Seconds()
	if result.Seconds < 0 {
		result.Seconds = 0
	}

	return result, nil
}
