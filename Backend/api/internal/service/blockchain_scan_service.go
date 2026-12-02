package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strconv"
	"sync"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

// ScanProgressBroadcaster es la vista mínima del hub de WebSocket que necesita
// la carga de comandas (Interface Segregation + Dependency Inversion).
type ScanProgressBroadcaster interface {
	BroadcastToRole(role string, msgType string, payload interface{})
}

// Errores de dominio de la carga de comandas.
var (
	ErrScanAlreadyRunning    = errors.New("ya hay una carga de comandas en curso")
	ErrScanNotRunning        = errors.New("no hay ninguna carga de comandas en curso")
	ErrArbiscanNotConfigured = errors.New("falta ARBISCAN_API_KEY en el entorno del backend")
)

// BlockchainScanService carga las comandas notarizadas del contrato inteligente
// leyéndolas de Arbiscan y las guarda en el "backup vivo" (blockchain_invoices).
type BlockchainScanService interface {
	StartScan(req domain.BlockchainScanRequest) (*domain.BlockchainScanProgress, error)
	PauseScan() (*domain.BlockchainScanProgress, error)
	ResumeScan() (*domain.BlockchainScanProgress, error)
	CancelScan() (*domain.BlockchainScanProgress, error)
	Progress() *domain.BlockchainScanProgress

	// ListContractTransactions muestra las transacciones hechas al contrato.
	ListContractTransactions(limit int) (*domain.ContractTransactionPage, error)
	// ListContractEvents muestra las comandas notarizadas del contrato, ya
	// decodificadas, para VER qué hay en su dirección.
	ListContractEvents(limit int) (*domain.ContractEventsPage, error)
}

type blockchainScanService struct {
	api          *ArbiscanAPI
	contractAddr string
	decoder      *invoiceLogDecoder
	backup       BlockchainBackupService
	broadcaster  ScanProgressBroadcaster
	now          func() time.Time

	mu        sync.Mutex
	progress  domain.BlockchainScanProgress
	cancelFn  context.CancelFunc
	pauseReq  bool
	paused    bool
	running   bool
	lastBcast time.Time
}

// Constantes de operación de la carga.
const (
	scanBroadcastEvery = 400 * time.Millisecond
	scanMaxErrorDetail = 20
	maxPreviewLimit    = 200
)

// NewBlockchainScanService ensambla el servicio (Creator).
func NewBlockchainScanService(
	api *ArbiscanAPI,
	contractAddr string,
	backup BlockchainBackupService,
	broadcaster ScanProgressBroadcaster,
) BlockchainScanService {
	decoder, _ := newInvoiceLogDecoder()
	return &blockchainScanService{
		api:          api,
		contractAddr: contractAddr,
		decoder:      decoder,
		backup:       backup,
		broadcaster:  broadcaster,
		now:          time.Now,
	}
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

func (s *blockchainScanService) StartScan(req domain.BlockchainScanRequest) (*domain.BlockchainScanProgress, error) {
	if s.api == nil || !s.api.Configured() {
		return nil, ErrArbiscanNotConfigured
	}

	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return nil, ErrScanAlreadyRunning
	}
	s.mu.Unlock()

	ctx, cancel := context.WithCancel(context.Background())

	now := s.now().UTC()
	s.mu.Lock()
	s.cancelFn = cancel
	s.running = true
	s.pauseReq = false
	s.paused = false
	s.progress = domain.BlockchainScanProgress{
		Status:    domain.ScanProgressRunning,
		Mode:      normalizeScanMode(req.Mode),
		Source:    "arbiscan",
		PageSize:  s.api.PageSize(),
		StartedAt: &now,
		UpdatedAt: now,
		Message:   "Leyendo las comandas del contrato desde Arbiscan…",
	}
	s.updateDerivedLocked()
	s.mu.Unlock()

	s.broadcastProgress(true)
	log.Printf("[blockchain-load] iniciado contrato=%s página=%d límite=%d req/s",
		s.contractAddr, s.api.PageSize(), s.api.cfg.RateLimitPerSecond)

	go s.runLoad(ctx)

	return s.Progress(), nil
}

func (s *blockchainScanService) PauseScan() (*domain.BlockchainScanProgress, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.running {
		return nil, ErrScanNotRunning
	}
	s.pauseReq = true
	s.progress.Message = "Pausa solicitada: se detendrá al terminar la página actual"
	return s.snapshotLocked(), nil
}

func (s *blockchainScanService) ResumeScan() (*domain.BlockchainScanProgress, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.running {
		return nil, ErrScanNotRunning
	}
	s.pauseReq = false
	s.paused = false
	s.progress.Message = "Carga reanudada"
	return s.snapshotLocked(), nil
}

func (s *blockchainScanService) CancelScan() (*domain.BlockchainScanProgress, error) {
	s.mu.Lock()
	if !s.running {
		s.mu.Unlock()
		return nil, ErrScanNotRunning
	}
	cancel := s.cancelFn
	s.pauseReq = false
	s.paused = false
	s.progress.Status = domain.ScanProgressPaused
	s.progress.Message = "Cancelando…"
	snap := s.snapshotLocked()
	s.mu.Unlock()

	s.broadcastProgress(true)
	if cancel != nil {
		cancel()
	}
	return snap, nil
}

func (s *blockchainScanService) Progress() *domain.BlockchainScanProgress {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.snapshotLocked()
}

// ListContractTransactions muestra las transacciones hechas al contrato.
func (s *blockchainScanService) ListContractTransactions(limit int) (*domain.ContractTransactionPage, error) {
	if s.api == nil || !s.api.Configured() {
		return nil, ErrArbiscanNotConfigured
	}
	if limit <= 0 {
		limit = 50
	}

	started := s.now()
	txs, err := s.api.GetContractTransactions(context.Background(), s.contractAddr, 1, limit)
	if err != nil {
		return nil, err
	}

	items := make([]domain.ContractTransaction, 0, len(txs))
	for _, t := range txs {
		items = append(items, t.ContractTransaction())
	}

	return &domain.ContractTransactionPage{
		Contract:    s.contractAddr,
		Source:      s.api.Label(),
		Items:       items,
		Total:       len(items),
		Truncated:   len(items) >= limit,
		Seconds:     s.now().Sub(started).Seconds(),
		RateLimited: s.api.cfg.RateLimitPerSecond,
	}, nil
}

// ListContractEvents muestra las comandas notarizadas del contrato, decodificadas.
func (s *blockchainScanService) ListContractEvents(limit int) (*domain.ContractEventsPage, error) {
	if s.api == nil || !s.api.Configured() {
		return nil, ErrArbiscanNotConfigured
	}
	if limit <= 0 {
		limit = 50
	}
	if limit > maxPreviewLimit {
		limit = maxPreviewLimit
	}

	started := s.now()
	logs, err := s.api.GetContractLogs(context.Background(), s.contractAddr, s.eventTopic(), 1, limit)
	if err != nil {
		return nil, err
	}

	items := make([]domain.ContractInvoicePreview, 0, len(logs))
	for _, lg := range logs {
		items = append(items, s.preview(lg))
	}

	return &domain.ContractEventsPage{
		Contract:  s.contractAddr,
		Source:    s.api.Label(),
		Items:     items,
		Total:     len(items),
		Truncated: len(items) >= limit,
		Seconds:   s.now().Sub(started).Seconds(),
	}, nil
}

// ---------------------------------------------------------------------------
// Bucle de carga
// ---------------------------------------------------------------------------

// runLoad recorre las páginas de eventos del contrato y las guarda en el cache.
//
// Es idempotente: el upsert por tx_hash hace que repetir la carga nunca duplique.
func (s *blockchainScanService) runLoad(ctx context.Context) {
	topic0 := s.eventTopic()
	pageSize := s.api.PageSize()

	// Total conocido (best effort): sirve para mostrar progreso real.
	if total, err := s.api.CountContractLogs(ctx, s.contractAddr, topic0); err == nil {
		s.mu.Lock()
		s.progress.TotalEvents = total
		s.updateDerivedLocked()
		s.mu.Unlock()
		s.broadcastProgress(true)
	}

	page := 1
	for {
		if ctx.Err() != nil {
			s.finishLoad("Carga cancelada", domain.ScanProgressIdle)
			return
		}
		if s.pauseRequested() {
			s.markPaused(page)
			s.waitForResume(ctx)
			if ctx.Err() != nil {
				s.finishLoad("Carga cancelada", domain.ScanProgressIdle)
				return
			}
		}

		logs, err := s.api.GetContractLogs(ctx, s.contractAddr, topic0, page, pageSize)
		s.mu.Lock()
		s.progress.Requests++
		s.mu.Unlock()

		if err != nil {
			s.recordError(fmt.Sprintf("página %d: %s", page, err.Error()))
			// Un reintento automático ante errores transitorios de la API.
			logs, err = s.api.GetContractLogs(ctx, s.contractAddr, topic0, page, pageSize)
			s.mu.Lock()
			s.progress.Requests++
			s.mu.Unlock()
			if err != nil {
				s.finishLoad("Carga interrumpida: "+err.Error(), domain.ScanProgressError)
				return
			}
		}

		if len(logs) == 0 {
			s.finishLoad("Carga completada", domain.ScanProgressDone)
			return
		}

		records := make([]*domain.BlockchainInvoiceRecord, 0, len(logs))
		for _, lg := range logs {
			records = append(records, s.logToRecord(lg))
		}

		saved, saveErr := s.backup.SaveInvoices(records)
		if saveErr != nil {
			s.recordError("guardando página " + strconv.Itoa(page) + ": " + saveErr.Error())
		}

		s.mu.Lock()
		s.progress.Page = page
		s.progress.ProcessedEvents += len(logs)
		s.progress.SavedInvoices += saved
		s.progress.UpdatedAt = s.now().UTC()
		s.updateDerivedLocked()
		s.mu.Unlock()
		s.broadcastProgress(false)

		if len(logs) < pageSize {
			s.finishLoad("Carga completada", domain.ScanProgressDone)
			return
		}
		page++
	}
}

// finishLoad cierra la carga y publica el estado final.
func (s *blockchainScanService) finishLoad(message, status string) {
	s.mu.Lock()
	s.running = false
	s.pauseReq = false
	s.paused = false
	s.cancelFn = nil
	s.progress.Status = status
	s.progress.Message = message
	if status == domain.ScanProgressDone {
		s.progress.Percent = 100
	}
	s.progress.UpdatedAt = s.now().UTC()
	s.updateDerivedLocked()
	snap := s.snapshotLocked()
	s.mu.Unlock()

	s.broadcastProgress(true)
	log.Printf("[blockchain-load] %s · eventos=%d guardadas=%d peticiones=%d errores=%d",
		message, snap.ProcessedEvents, snap.SavedInvoices, snap.Requests, snap.Errors)
}

// markPaused detiene la carga y guarda el avance.
func (s *blockchainScanService) markPaused(page int) {
	s.mu.Lock()
	s.paused = true
	s.progress.Status = domain.ScanProgressPaused
	s.progress.Page = page
	s.progress.Message = fmt.Sprintf("Carga en pausa (página %d)", page)
	s.progress.UpdatedAt = s.now().UTC()
	s.mu.Unlock()

	s.broadcastProgress(true)
	log.Printf("[blockchain-load] en pausa en la página %d", page)
}

// waitForResume bloquea el bucle mientras se pida la pausa y no se cancele.
func (s *blockchainScanService) waitForResume(ctx context.Context) {
	for {
		if ctx.Err() != nil {
			return
		}
		s.mu.Lock()
		waiting := s.pauseReq && s.paused
		s.mu.Unlock()
		if !waiting {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func (s *blockchainScanService) pauseRequested() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pauseReq
}

// recordError acumula errores sin frenar la carga.
func (s *blockchainScanService) recordError(detail string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.progress.Errors++
	s.progress.ErrorsDetail = appendBounded(s.progress.ErrorsDetail, detail, scanMaxErrorDetail)
	s.progress.UpdatedAt = s.now().UTC()
}

// updateDerivedLocked recalcula porcentaje, velocidad y ETA.
func (s *blockchainScanService) updateDerivedLocked() {
	if s.progress.TotalEvents > 0 {
		s.progress.Percent = float64(s.progress.ProcessedEvents) / float64(s.progress.TotalEvents) * 100
		if s.progress.Percent > 100 {
			s.progress.Percent = 100
		}
	}

	if s.progress.StartedAt != nil {
		elapsed := s.now().Sub(*s.progress.StartedAt).Seconds()
		if elapsed > 1 && s.progress.ProcessedEvents > 0 {
			rate := float64(s.progress.ProcessedEvents) / elapsed
			s.progress.EventsPerSecond = rate
			if rate > 0 && s.progress.TotalEvents > s.progress.ProcessedEvents {
				s.progress.ETASeconds = int(float64(s.progress.TotalEvents-s.progress.ProcessedEvents) / rate)
			}
		}
	}
	s.progress.ETAPretty = humanizeDuration(s.progress.ETASeconds)
}

func (s *blockchainScanService) snapshotLocked() *domain.BlockchainScanProgress {
	snap := s.progress
	snap.ErrorsDetail = append([]string(nil), s.progress.ErrorsDetail...)
	return &snap
}

// broadcastProgress envía el progreso a los paneles de administración, acotado
// en frecuencia para no saturar el WebSocket.
func (s *blockchainScanService) broadcastProgress(force bool) {
	if s.broadcaster == nil {
		return
	}

	s.mu.Lock()
	if !force && s.now().Sub(s.lastBcast) < scanBroadcastEvery {
		s.mu.Unlock()
		return
	}
	s.lastBcast = s.now()
	snap := s.snapshotLocked()
	s.mu.Unlock()

	s.broadcaster.BroadcastToRole("admin", domain.ScanProgressEventType, snap)
}

// ---------------------------------------------------------------------------
// Conversión de eventos a registros del cache
// ---------------------------------------------------------------------------

func (s *blockchainScanService) eventTopic() string {
	if s.decoder == nil {
		return ""
	}
	return s.decoder.EventTopic()
}

// logToRecord convierte un evento de Arbiscan en un registro del cache local.
func (s *blockchainScanService) logToRecord(lg ArbiscanLog) *domain.BlockchainInvoiceRecord {
	var entry domain.NotarizedBlockchainLog
	if s.decoder != nil {
		entry = s.decoder.decode(lg.toTypesLog())
	}

	rec := &domain.BlockchainInvoiceRecord{
		TxHash:       firstNonEmpty(entry.TxHash, lg.TransactionHash),
		BlockNumber:  lg.blockNumberValue(),
		Source:       domain.InvoiceSourceScan,
		DiscoveredAt: s.now().UTC(),
		HashVerified: entry.HashVerified,
	}

	if entry.DecryptError != "" {
		msg := entry.DecryptError
		rec.DecryptError = &msg
	}

	if entry.Invoice != nil {
		id := entry.Invoice.OrderID
		rec.OrderID = &id
		rec.Total = entry.Invoice.Total
		rec.TableNumber = entry.Invoice.TableNumber
		rec.WaiterName = entry.Invoice.WaiterName

		if raw, err := json.Marshal(entry.Invoice); err == nil {
			rec.InvoiceJSON = raw
		}
		if !entry.Invoice.Timestamp.IsZero() {
			t := entry.Invoice.Timestamp.UTC()
			rec.BlockTime = &t
		}
	}

	return rec
}

// preview arma la vista previa de un evento del contrato.
func (s *blockchainScanService) preview(lg ArbiscanLog) domain.ContractInvoicePreview {
	rec := s.logToRecord(lg)

	item := domain.ContractInvoicePreview{
		TxHash:       rec.TxHash,
		BlockNumber:  rec.BlockNumber,
		OrderID:      rec.OrderID,
		TableNumber:  rec.TableNumber,
		WaiterName:   rec.WaiterName,
		Total:        rec.Total,
		Timestamp:    rec.BlockTime,
		Readable:     rec.Readable(),
		HashVerified: rec.HashVerified,
	}
	if rec.DecryptError != nil {
		item.Error = *rec.DecryptError
	}
	return item
}

// normalizeScanMode acota el modo pedido.
func normalizeScanMode(mode string) string {
	if mode == domain.ScanModeRange {
		return domain.ScanModeRange
	}
	return domain.ScanModeAll
}

// appendBounded agrega un valor manteniendo un tope de tamaño.
func appendBounded(list []string, value string, limit int) []string {
	list = append(list, value)
	if len(list) > limit {
		list = list[len(list)-limit:]
	}
	return list
}
