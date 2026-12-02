package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/big"
	"strings"
	"sync"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

// ScanProgressBroadcaster es la vista mínima del hub de WebSocket que necesita el
// escáner (Interface Segregation + Dependency Inversion): así el servicio no
// depende del hub concreto y se puede probar sin sockets.
type ScanProgressBroadcaster interface {
	BroadcastToRole(role string, msgType string, payload interface{})
}

// Errores de dominio del barrido.
var (
	ErrScanAlreadyRunning = errors.New("ya hay un escaneo de blockchain en curso")
	ErrScanNotRunning     = errors.New("no hay ningún escaneo de blockchain en curso")
	ErrNoScanSources      = errors.New("no hay proveedores RPC disponibles para escanear")
	ErrScanRangeTooLarge  = errors.New("el rango de bloques pedido es demasiado amplio")
)

// BlockchainScanService ejecuta el barrido de la cadena y cachea las comandas
// notarizadas en el "backup vivo" (blockchain_invoices).
type BlockchainScanService interface {
	StartScan(req domain.BlockchainScanRequest) (*domain.BlockchainScanProgress, error)
	PauseScan() (*domain.BlockchainScanProgress, error)
	ResumeScan() (*domain.BlockchainScanProgress, error)
	CancelScan() (*domain.BlockchainScanProgress, error)
	Progress() *domain.BlockchainScanProgress
	// ListContractTransactions devuelve las primeras transacciones hechas al
	// contrato inteligente (vista previa de lo que hay en su dirección).
	ListContractTransactions(limit int) (*domain.ContractTransactionPage, error)
}

// ---------------------------------------------------------------------------
// Estado interno
// ---------------------------------------------------------------------------

// scanSourceState guarda el estado de un proveedor RPC durante el barrido.
type scanSourceState struct {
	source   *ScanSource
	maxRange uint64
	calls    int
	errs     int
	consec   int
	// unhealthyUntil marca hasta cuándo se descarta temporalmente el proveedor.
	// Nunca se lo elimina del todo: los errores transitorios (rate limit) se
	// recuperan solos y no deben dejar el barrido sin proveedores.
	unhealthyUntil time.Time
	lastErr        string
}

// available indica si el proveedor puede usarse ahora mismo.
func (st *scanSourceState) available() bool {
	return !time.Now().Before(st.unhealthyUntil)
}

// scanWindow es una ventana de bloques a leer en una sola llamada al RPC.
type scanWindow struct {
	from uint64
	to   uint64
}

type scanWindowResult struct {
	win      scanWindow
	logs     []domain.NotarizedBlockchainLog
	err      error
	provider string
}

type blockchainScanService struct {
	sources      []*scanSourceState
	explorer     ExplorerLogSource
	transactions ContractTransactionReader
	backup       BlockchainBackupService
	probe        BlockchainProbeService
	broadcaster  ScanProgressBroadcaster
	contractAddr string
	chainID      int64

	mu        sync.Mutex
	progress  domain.BlockchainScanProgress
	cancelFn  context.CancelFunc
	pauseReq  bool
	paused    bool
	running   bool
	lastBcast time.Time
	rotate    uint64

	// ventanas que fallaron, para reintentarlas antes de terminar
	failed []scanWindow
}

// Constantes de operación del barrido.
const (
	scanDefaultParallelism = 8
	scanMaxParallelism     = 32
	scanDefaultStep        = 10
	scanMaxRangeBlocks     = 50_000_000
	scanMaxFailedRetries   = 500
	scanBroadcastEvery     = 400 * time.Millisecond
	scanProviderMaxConsec  = 5
	// scanProviderCooldown es el tiempo que un proveedor queda apartado tras
	// varios errores seguidos. Se recupera solo: no se lo descarta para siempre.
	scanProviderCooldown = 30 * time.Second
	// scanExplorerChunkBlocks es el tramo de bloques por consulta a la API del
	// explorador (que, a diferencia del RPC, sí acepta rangos amplios).
	scanExplorerChunkBlocks = uint64(50000)
)

// NewBlockchainScanService ensambla el escáner (Creator).
func NewBlockchainScanService(
	primary BlockchainLogReader,
	explorer ExplorerLogSource,
	transactions ContractTransactionReader,
	backup BlockchainBackupService,
	probe BlockchainProbeService,
	broadcaster ScanProgressBroadcaster,
) BlockchainScanService {
	contractAddr, chainID := "", int64(0)
	if primary != nil {
		contractAddr, chainID = primary.ChainInfo()
	}

	sources := NewScanSources(primary, contractAddr)
	states := make([]*scanSourceState, 0, len(sources))
	for _, src := range sources {
		states = append(states, &scanSourceState{
			source:   src,
			maxRange: scanDefaultStep,
		})
	}

	return &blockchainScanService{
		sources:      states,
		explorer:     explorer,
		transactions: transactions,
		backup:       backup,
		probe:        probe,
		broadcaster:  broadcaster,
		contractAddr: contractAddr,
		chainID:      chainID,
	}
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

func (s *blockchainScanService) StartScan(req domain.BlockchainScanRequest) (*domain.BlockchainScanProgress, error) {
	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return nil, ErrScanAlreadyRunning
	}
	s.mu.Unlock()

	// Fuente de lectura. El camino correcto y directo son las TRANSACCIONES del
	// contrato (cada notarización es una transacción): se listan sin barrer
	// bloques. El explorador y el RPC quedan como alternativas.
	source := strings.TrimSpace(req.Source)
	if source == "" {
		source = domain.ScanSourceAuto
	}

	if source == domain.ScanSourceTransactions && s.transactions == nil {
		return nil, errors.New("no se pueden leer las transacciones del contrato: falta un RPC de Alchemy o una API de explorador")
	}
	if s.transactions != nil && source != domain.ScanSourceExplorer && source != domain.ScanSourceRPC {
		return s.startTransactionScan(req)
	}

	if source == domain.ScanSourceExplorer && s.explorer == nil {
		return nil, errors.New("no hay API de explorador configurada: define BLOCKCHAIN_EXPLORER_API_URL (p. ej. https://arbitrum.blockscout.com/api)")
	}
	if s.explorer != nil && source != domain.ScanSourceRPC {
		return s.startExplorerScan(req)
	}

	if len(s.sources) == 0 {
		return nil, ErrNoScanSources
	}

	ctx, cancel := context.WithCancel(context.Background())

	from, to, mode, err := s.resolveRange(ctx, req)
	if err != nil {
		cancel()
		return nil, err
	}

	// Cursor inicial: se continúa si el rango coincide con el barrido anterior.
	start := from
	resumed := false
	if req.Resume {
		if st, sErr := s.backup.GetScanState(); sErr == nil && st != nil && st.LastScannedBlock != nil {
			sameRange := st.FromBlock != nil && st.ToBlock != nil &&
				*st.FromBlock == from && *st.ToBlock == to
			inRange := *st.LastScannedBlock >= from && *st.LastScannedBlock < to
			if sameRange && inRange {
				start = *st.LastScannedBlock + 1
				resumed = true
			}
		}
	}

	// Límites reales de cada proveedor (se miden, no se suponen).
	s.measureSources(ctx)

	now := time.Now().UTC()
	step := s.initialStep()
	if req.Window > 0 {
		step = uint64(req.Window)
	}
	batch := req.Parallelism
	if batch <= 0 {
		batch = scanDefaultParallelism
	}
	if batch > scanMaxParallelism {
		batch = scanMaxParallelism
	}

	s.mu.Lock()
	s.cancelFn = cancel
	s.running = true
	s.pauseReq = false
	s.paused = false
	s.failed = nil
	s.progress = domain.BlockchainScanProgress{
		Status:           domain.ScanProgressRunning,
		Mode:             mode,
		FromBlock:        from,
		ToBlock:          to,
		TotalBlocks:      to - from + 1,
		ScannedBlocks:    0,
		LastScannedBlock: from,
		Step:             int(step),
		UpdatedAt:        now,
		StartedAt:        &now,
		Providers:        s.providerSnapshot(),
	}
	if resumed {
		s.progress.ScannedBlocks = start - from
		s.progress.LastScannedBlock = start - 1
		s.progress.Message = fmt.Sprintf("Reanudando desde el bloque %d", start)
	}
	s.updateDerivedLocked()
	s.mu.Unlock()

	s.persistCursor(from, to, start, domain.ScanProgressRunning)
	s.broadcastProgress(true)

	log.Printf("[blockchain-scan] iniciado modo=%s rango=[%d, %d] paso=%d proveedores=%d",
		mode, from, to, step, len(s.sources))

	go s.runScan(ctx, from, to, start, step, batch)

	return s.Progress(), nil
}

func (s *blockchainScanService) PauseScan() (*domain.BlockchainScanProgress, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if !s.running {
		return nil, ErrScanNotRunning
	}
	s.pauseReq = true
	s.progress.Message = "Pausa solicitada: se detendrá al terminar la ventana actual"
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
	s.progress.Message = "Escaneo reanudado"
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
	s.progress.Status = domain.ScanProgressCancelling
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

// ListContractTransactions devuelve las primeras transacciones hechas al
// contrato inteligente: es el "qué hay en esta dirección" sin barrer bloques.
func (s *blockchainScanService) ListContractTransactions(limit int) (*domain.ContractTransactionPage, error) {
	if s.transactions == nil {
		return nil, errors.New("no se pueden leer las transacciones del contrato: falta un RPC de Alchemy o una API de explorador")
	}
	if limit <= 0 {
		limit = 50
	}

	started := time.Now()
	items, err := s.transactions.ListTransactions(context.Background(), limit)
	if err != nil {
		return nil, err
	}

	return &domain.ContractTransactionPage{
		Contract:  s.contractAddr,
		Source:    s.transactions.Name(),
		Items:     items,
		Total:     len(items),
		Truncated: len(items) >= limit,
		Seconds:   time.Since(started).Seconds(),
	}, nil
}

// ---------------------------------------------------------------------------
// Barrido vía transacciones del contrato (camino directo)
// ---------------------------------------------------------------------------

// startTransactionScan inicia la lectura de las transacciones hechas al
// contrato inteligente. Cada notarización es una transacción, así que listarlas
// es directo: no hay que recorrer millones de bloques.
func (s *blockchainScanService) startTransactionScan(req domain.BlockchainScanRequest) (*domain.BlockchainScanProgress, error) {
	ctx, cancel := context.WithCancel(context.Background())

	now := time.Now().UTC()
	s.mu.Lock()
	s.cancelFn = cancel
	s.running = true
	s.pauseReq = false
	s.paused = false
	s.failed = nil
	s.progress = domain.BlockchainScanProgress{
		Status:    domain.ScanProgressRunning,
		Mode:      domain.ScanModeAll,
		Source:    domain.ScanSourceTransactions,
		Message:   "Leyendo las transacciones del contrato…",
		StartedAt: &now,
		UpdatedAt: now,
	}
	s.updateDerivedLocked()
	s.mu.Unlock()

	s.persistCursor(0, 0, 0, domain.ScanProgressRunning)
	s.broadcastProgress(true)

	log.Printf("[blockchain-scan] iniciado vía transacciones del contrato (%s) contrato=%s",
		s.transactions.Name(), s.contractAddr)

	go s.runTransactionScan(ctx)

	return s.Progress(), nil
}

// runTransactionScan recorre todas las transacciones del contrato y cachea las
// comandas que contienen. El progreso se mide en transacciones procesadas.
func (s *blockchainScanService) runTransactionScan(ctx context.Context) {
	txRead, invoicesFound, walkErr := s.transactions.StreamInvoices(ctx, func(logs []domain.NotarizedBlockchainLog) error {
		records, found := recordsFromResults([]scanWindowResult{{logs: logs}})
		if len(records) == 0 {
			return nil
		}

		saved, saveErr := s.backup.SaveInvoices(records)
		if saveErr != nil {
			s.incrementErrors(1)
			log.Printf("[blockchain-scan] error guardando %d comanda(s): %v", len(records), saveErr)
		}

		s.advanceTx(found, saved)
		s.broadcastProgress(false)
		return nil
	})

	s.mu.Lock()
	s.progress.ProcessedTx = txRead
	s.progress.UpdatedAt = time.Now().UTC()
	if walkErr != nil {
		s.progress.Errors++
		s.progress.Message = "Lectura de transacciones interrumpida: " + trimErr(walkErr)
	} else {
		s.progress.Percent = 100
		s.progress.Message = fmt.Sprintf("Lectura finalizada: %d transacción(es), %d comanda(s)", txRead, invoicesFound)
	}
	s.running = false
	s.pauseReq = false
	s.paused = false
	s.cancelFn = nil
	s.updateDerivedLocked()
	s.mu.Unlock()

	// El cursor queda en "idle": no hay ningún barrido de bloques en curso.
	s.persistCursor(0, 0, 0, domain.ScanStatusIdle)
	s.broadcastProgress(true)

	log.Printf("[blockchain-scan] transacciones del contrato: leidas=%d comandas=%d err=%v",
		txRead, invoicesFound, walkErr)
}

// advanceTx acumula el avance de la lectura de transacciones del contrato.
func (s *blockchainScanService) advanceTx(found, saved int) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.progress.LogsFound += found
	s.progress.SavedInvoices += saved
	s.progress.UpdatedAt = time.Now().UTC()
	s.updateDerivedLocked()
}

// ---------------------------------------------------------------------------
// Barrido vía API de explorador
// ---------------------------------------------------------------------------

// startExplorerScan inicia la lectura de todos los eventos del contrato usando
// una API de explorador (Arbiscan/Blockscout), que a diferencia del nodo RPC
// permite preguntar "dame los eventos de esta dirección" sin límite de bloques.
func (s *blockchainScanService) startExplorerScan(req domain.BlockchainScanRequest) (*domain.BlockchainScanProgress, error) {
	ctx, cancel := context.WithCancel(context.Background())

	from, to := uint64(0), uint64(0)
	if req.FromBlock != nil {
		from = *req.FromBlock
	}
	if req.ToBlock != nil {
		to = *req.ToBlock
	}
	if to < from {
		to = from
	}

	now := time.Now().UTC()
	s.mu.Lock()
	s.cancelFn = cancel
	s.running = true
	s.pauseReq = false
	s.paused = false
	s.failed = nil
	s.progress = domain.BlockchainScanProgress{
		Status:    domain.ScanProgressRunning,
		Mode:      domain.ScanModeAll,
		Source:    "explorer",
		FromBlock: from,
		ToBlock:   to,
		Message:   "Leyendo los eventos del contrato desde la API del explorador…",
		Step:      int(s.explorer.MaxResultsPerCall()),
		StartedAt: &now,
		UpdatedAt: now,
	}
	s.updateDerivedLocked()
	s.mu.Unlock()

	s.persistCursor(from, to, from, domain.ScanProgressRunning)
	s.broadcastProgress(true)

	log.Printf("[blockchain-scan] iniciado vía explorador (%s) contrato=%s", s.explorer.Name(), s.contractAddr)
	go s.runExplorerScan(ctx, from, to)

	return s.Progress(), nil
}

// runExplorerScan recorre el rango preguntando por los eventos del contrato.
//
// Si la API rechaza un tramo por ser demasiado amplio, se parte en dos y se
// reintenta: así sirve igual con APIs que aceptan todo el historial y con las
// que limitan el rango de bloques.
func (s *blockchainScanService) runExplorerScan(ctx context.Context, from, to uint64) {
	defer s.finishScan(ctx, from, to, to)

	perPage := s.explorer.MaxResultsPerCall()
	if perPage <= 0 {
		perPage = 1000
	}

	queue := []scanWindow{{from: from, to: to}}
	totalFound := 0

	for len(queue) > 0 {
		if ctx.Err() != nil {
			return
		}
		if s.pauseRequested() {
			s.markPaused(queue[0].from, from, to)
			s.waitForResume(ctx)
			if ctx.Err() != nil {
				return
			}
		}

		win := queue[0]
		queue = queue[1:]

		logs, err := s.explorer.FetchLogs(ctx, win.from, win.to, 1, perPage)
		if err != nil {
			if win.to > win.from {
				// Tramo demasiado amplio para esta API: se parte en dos.
				mid := win.from + (win.to-win.from)/2
				queue = append([]scanWindow{{from: win.from, to: mid}, {from: mid + 1, to: win.to}}, queue...)
				s.setStep(mid - win.from + 1)
				continue
			}
			s.addFailed(win)
			s.broadcastProgress(false)
			continue
		}

		// Paginar dentro del tramo si la API devuelve resultados por página.
		all := logs
		for len(logs) == perPage && ctx.Err() == nil {
			nextPage := len(all)/perPage + 1
			logs, err = s.explorer.FetchLogs(ctx, win.from, win.to, nextPage, perPage)
			if err != nil || len(logs) == 0 {
				break
			}
			all = append(all, logs...)
		}

		records, found := recordsFromResults([]scanWindowResult{{logs: all}})
		totalFound += found

		saved := 0
		if len(records) > 0 {
			n, saveErr := s.backup.SaveInvoices(records)
			if saveErr != nil {
				log.Printf("[blockchain-scan] error guardando %d comandas del explorador: %v", len(records), saveErr)
				s.incrementErrors(1)
			}
			saved = n
		}

		s.advance(win.to, 1, found, saved)
		s.persistCursor(from, to, win.to+1, domain.ScanProgressRunning)
		s.broadcastProgress(false)
	}

	s.mu.Lock()
	s.progress.Message = fmt.Sprintf("Lectura del explorador finalizada: %d evento(s)", totalFound)
	s.mu.Unlock()
}

// ---------------------------------------------------------------------------
// Bucle de barrido
// ---------------------------------------------------------------------------

// runScan recorre el rango en lotes de ventanas paralelas. El cursor solo avanza
// cuando todo el lote terminó, así el checkpoint siempre representa bloques
// completos y reanudar nunca salta comandas.
func (s *blockchainScanService) runScan(ctx context.Context, from, to, start, step uint64, batchSize int) {
	cursor := start
	rangeRetries := 0

	for cursor <= to {
		if ctx.Err() != nil {
			break
		}

		if s.pauseRequested() {
			s.markPaused(cursor, from, to)
			s.waitForResume(ctx)
			if ctx.Err() != nil {
				break
			}
		}

		windows := buildWindows(cursor, to, step, batchSize)
		if len(windows) == 0 {
			break
		}

		results := s.fetchWindows(ctx, windows)

		// Si algún proveedor rechazó el tamaño del rango, se achica el paso y se
		// repite el lote completo: así el cursor nunca da un salto incompleto.
		if hasRangeError(results) && step > 1 && rangeRetries < 8 {
			step /= 2
			if step < 1 {
				step = 1
			}
			rangeRetries++
			s.setStep(step)
			continue
		}
		rangeRetries = 0

		records, found := recordsFromResults(results)
		saved := 0
		if len(records) > 0 {
			n, err := s.backup.SaveInvoices(records)
			if err != nil {
				log.Printf("[blockchain-scan] error guardando %d comandas: %v", len(records), err)
				s.incrementErrors(1)
			}
			saved = n
		}

		for _, r := range results {
			if r.err != nil {
				s.addFailed(r.win)
			}
		}

		lastDone := windows[len(windows)-1].to
		cursor = lastDone + 1

		s.advance(lastDone, len(windows), found, saved)
		s.persistCursor(from, to, cursor, domain.ScanProgressRunning)
		s.broadcastProgress(false)
	}

	s.retryFailedWindows(ctx)
	s.finishScan(ctx, from, to, cursor)
}

// retryFailedWindows reintenta una vez las ventanas que fallaron por errores
// transitorios (rate limit, red) antes de darlas por perdidas.
func (s *blockchainScanService) retryFailedWindows(ctx context.Context) {
	pending := s.takeFailed(scanMaxFailedRetries)
	if len(pending) == 0 {
		return
	}

	log.Printf("[blockchain-scan] reintentando %d ventana(s) fallidas", len(pending))
	results := s.fetchWindows(ctx, pending)

	records, found := recordsFromResults(results)
	saved := 0
	if len(records) > 0 {
		n, err := s.backup.SaveInvoices(records)
		if err != nil {
			log.Printf("[blockchain-scan] error guardando reintentos: %v", err)
		}
		saved = n
	}

	for _, r := range results {
		if r.err != nil {
			s.mu.Lock()
			s.progress.Errors++
			s.progress.FailedRanges = appendBounded(s.progress.FailedRanges, fmt.Sprintf("%d-%d", r.win.from, r.win.to), 50)
			s.mu.Unlock()
		}
	}

	s.mu.Lock()
	s.progress.SavedInvoices += saved
	s.progress.LogsFound += found
	s.progress.UpdatedAt = time.Now().UTC()
	s.updateDerivedLocked()
	s.mu.Unlock()
}

// finishScan cierra el trabajo y persiste el estado final.
func (s *blockchainScanService) finishScan(ctx context.Context, from, to, cursor uint64) {
	s.mu.Lock()
	status := domain.ScanProgressDone
	message := "Escaneo completado"
	if ctx.Err() != nil {
		status = domain.ScanProgressIdle
		message = "Escaneo cancelado"
	}
	s.running = false
	s.pauseReq = false
	s.paused = false
	s.cancelFn = nil
	s.progress.Status = status
	s.progress.Message = message
	s.progress.UpdatedAt = time.Now().UTC()
	s.updateDerivedLocked()
	snap := s.snapshotLocked()
	s.mu.Unlock()

	// El cursor queda en "idle": ya no hay ningún escaneo corriendo.
	s.persistCursor(from, to, cursor, domain.ScanStatusIdle)
	s.broadcastProgress(true)

	log.Printf("[blockchain-scan] finalizado status=%s bloques=%d comandas=%d errores=%d",
		status, snap.ScannedBlocks, snap.SavedInvoices, snap.Errors)
}

// ---------------------------------------------------------------------------
// Lógica de descubrimiento del rango (dinámica, sin valores fijos)
// ---------------------------------------------------------------------------

// resolveRange determina qué bloques barrer. En modo "all" descubre la ventana de
// actividad del contrato con el reconocimiento de la Fase 0.
func (s *blockchainScanService) resolveRange(ctx context.Context, req domain.BlockchainScanRequest) (uint64, uint64, string, error) {
	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		if req.FromBlock != nil || req.ToBlock != nil {
			mode = domain.ScanModeRange
		} else {
			mode = domain.ScanModeAll
		}
	}

	if mode == domain.ScanModeRange {
		if req.FromBlock == nil || req.ToBlock == nil {
			return 0, 0, "", errors.New("en modo range debes indicar from_block y to_block")
		}
		from, to := *req.FromBlock, *req.ToBlock
		if from > to {
			return 0, 0, "", errors.New("from_block no puede ser mayor que to_block")
		}
		if to-from+1 > scanMaxRangeBlocks {
			return 0, 0, "", fmt.Errorf("%w (%d bloques)", ErrScanRangeTooLarge, to-from+1)
		}
		return from, to, domain.ScanModeRange, nil
	}

	// Modo "all": se descubre la ventana de actividad real del contrato.
	result, err := s.probe.Probe(ctx, ProbeOptions{})
	if err != nil {
		return 0, 0, "", fmt.Errorf("no se pudo descubrir la ventana de actividad: %w", err)
	}
	if result.Activity == nil || result.Activity.Blocks == 0 {
		return 0, 0, "", errors.New("no se detectó actividad del contrato en la cadena: revisa CONTRACT_ADDRESS y la red")
	}

	from, to := result.Activity.FromBlock, result.Activity.ToBlock
	if to-from+1 > scanMaxRangeBlocks {
		return 0, 0, "", fmt.Errorf("%w (%d bloques): acota el rango con from_block/to_block", ErrScanRangeTooLarge, to-from+1)
	}
	return from, to, domain.ScanModeAll, nil
}

// measureSources mide el límite real de cada proveedor para repartir el trabajo
// sin provocar errores de "rango demasiado grande".
func (s *blockchainScanService) measureSources(ctx context.Context) {
	var latest uint64
	for _, st := range s.sources {
		if st.source == nil || st.source.Reader == nil {
			continue
		}
		if n, err := st.source.Reader.LatestBlockNumber(); err == nil && n > 0 {
			latest = n
			break
		}
	}
	if latest == 0 {
		return
	}

	for _, st := range s.sources {
		if st.source == nil || st.source.Reader == nil {
			continue
		}
		limits, _ := MeasureLogLimits(ctx, st.source.Reader, latest)
		if limits.MaxBlockRange > 0 {
			s.mu.Lock()
			st.maxRange = uint64(limits.MaxBlockRange)
			s.mu.Unlock()
		}
	}
}

// initialStep es el paso global: el más permisivo entre los proveedores sanos.
func (s *blockchainScanService) initialStep() uint64 {
	s.mu.Lock()
	defer s.mu.Unlock()

	step := uint64(scanDefaultStep)
	for _, st := range s.sources {
		if st.available() && st.maxRange > step {
			step = st.maxRange
		}
	}
	return step
}

// ---------------------------------------------------------------------------
// Ventanas y proveedores
// ---------------------------------------------------------------------------

// buildWindows parte el tramo pendiente en ventanas de a lo sumo `batchSize`.
func buildWindows(cursor, to, step uint64, batchSize int) []scanWindow {
	if step < 1 {
		step = 1
	}
	if batchSize < 1 {
		batchSize = 1
	}
	windows := make([]scanWindow, 0, batchSize)
	p := cursor
	for i := 0; i < batchSize && p <= to; i++ {
		end := p + step - 1
		if end > to {
			end = to
		}
		windows = append(windows, scanWindow{from: p, to: end})
		p = end + 1
	}
	return windows
}

// fetchWindows lee todas las ventanas del lote en paralelo, repartidas entre los
// proveedores disponibles según el tamaño de rango que cada uno acepta.
func (s *blockchainScanService) fetchWindows(ctx context.Context, windows []scanWindow) []scanWindowResult {
	results := make([]scanWindowResult, len(windows))
	var wg sync.WaitGroup

	for i, w := range windows {
		wg.Add(1)
		go func(idx int, win scanWindow) {
			defer wg.Done()

			if ctx.Err() != nil {
				results[idx] = scanWindowResult{win: win, err: ctx.Err()}
				return
			}

			src := s.pickSource(win.to - win.from + 1)
			if src == nil {
				results[idx] = scanWindowResult{win: win, err: errors.New("ningún proveedor RPC acepta este tamaño de ventana")}
				return
			}

			logs, err := src.source.FetchNotarizedInvoices(
				new(big.Int).SetUint64(win.from),
				new(big.Int).SetUint64(win.to),
			)
			s.recordSourceResult(src, err)
			results[idx] = scanWindowResult{win: win, logs: logs, err: err, provider: src.source.Name}
		}(i, w)
	}

	wg.Wait()
	return results
}

// pickSource elige el siguiente proveedor sano que acepte la ventana pedida
// (round-robin para repartir la carga entre proveedores gratuitos).
func (s *blockchainScanService) pickSource(windowSize uint64) *scanSourceState {
	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.sources) == 0 {
		return nil
	}

	now := time.Now()
	fallback := (*scanSourceState)(nil)

	for i := 0; i < len(s.sources); i++ {
		s.rotate++
		st := s.sources[s.rotate%uint64(len(s.sources))]
		if now.Before(st.unhealthyUntil) {
			continue
		}
		if st.maxRange < windowSize {
			continue
		}
		if st.consec == 0 {
			return st
		}
		if fallback == nil {
			fallback = st
		}
	}

	// Si todos están "calientes", igual se usa uno disponible antes que no hacer
	// nada: mejor reintentar que dejar el tramo sin leer.
	if fallback != nil {
		return fallback
	}
	for _, st := range s.sources {
		if now.Before(st.unhealthyUntil) {
			continue
		}
		if st.maxRange >= windowSize {
			return st
		}
	}
	// Último recurso: cualquiera, aunque esté en cooldown.
	return s.sources[s.rotate%uint64(len(s.sources))]
}

// recordSourceResult actualiza el estado de salud de un proveedor. Los errores
// consecutivos lo apartan temporalmente, pero se recupera solo.
func (s *blockchainScanService) recordSourceResult(st *scanSourceState, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	st.calls++
	if err == nil {
		st.consec = 0
		st.unhealthyUntil = time.Time{}
		return
	}

	st.errs++
	st.consec++
	st.lastErr = trimErr(err)
	if st.consec >= scanProviderMaxConsec {
		st.unhealthyUntil = time.Now().Add(scanProviderCooldown)
		st.consec = 0
	}
}

// ---------------------------------------------------------------------------
// Conversión y persistencia
// ---------------------------------------------------------------------------

// recordsFromResults convierte los logs leídos en registros del cache local.
func recordsFromResults(results []scanWindowResult) ([]*domain.BlockchainInvoiceRecord, int) {
	records := make([]*domain.BlockchainInvoiceRecord, 0, 64)
	found := 0
	for _, r := range results {
		for _, entry := range r.logs {
			found++
			records = append(records, invoiceLogToRecord(entry))
		}
	}
	return records, found
}

// invoiceLogToRecord adapta un evento leído de la cadena al cache local.
func invoiceLogToRecord(entry domain.NotarizedBlockchainLog) *domain.BlockchainInvoiceRecord {
	rec := &domain.BlockchainInvoiceRecord{
		TxHash:       entry.TxHash,
		BlockNumber:  entry.BlockNumber,
		Source:       domain.InvoiceSourceScan,
		DiscoveredAt: time.Now().UTC(),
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
	} else if entry.BlockTimeUnix > 0 {
		t := time.Unix(int64(entry.BlockTimeUnix), 0).UTC()
		rec.BlockTime = &t
	}

	return rec
}

// persistCursor guarda el avance del barrido: es lo que permite apagar el backend
// y reanudar sin volver a escanear bloques ya procesados.
//
// Guarda el último bloque COMPLETADO (cursor - 1). Si todavía no se escaneó nada
// queda en NULL para que la reanudación arranque exactamente donde corresponde.
func (s *blockchainScanService) persistCursor(from, to, cursor uint64, status string) {
	if s.backup == nil {
		return
	}

	var lastDonePtr *uint64
	if cursor > 0 {
		last := cursor - 1
		lastDonePtr = &last
	}

	s.mu.Lock()
	logsFound := s.progress.LogsFound
	errCount := s.progress.Errors
	startedAt := s.progress.StartedAt
	s.mu.Unlock()

	state := &domain.BlockchainScanState{
		ID:               domain.ScanStateIdle,
		ChainID:          &s.chainID,
		ContractAddress:  &s.contractAddr,
		FromBlock:        &from,
		ToBlock:          &to,
		LastScannedBlock: lastDonePtr,
		Status:           status,
		LogsFound:        logsFound,
		Errors:           errCount,
		StartedAt:        startedAt,
	}

	if err := s.backup.SaveScanState(state); err != nil {
		log.Printf("[blockchain-scan] no se pudo guardar el cursor: %v", err)
	}
}

// ---------------------------------------------------------------------------
// Progreso
// ---------------------------------------------------------------------------

func (s *blockchainScanService) markPaused(cursor, from, to uint64) {
	s.mu.Lock()
	s.paused = true
	s.progress.Status = domain.ScanProgressPaused
	s.progress.Message = fmt.Sprintf("Escaneo en pausa (cursor %d)", cursor)
	s.progress.UpdatedAt = time.Now().UTC()
	s.mu.Unlock()

	s.persistCursor(from, to, cursor, domain.ScanProgressPaused)
	s.broadcastProgress(true)
	log.Printf("[blockchain-scan] en pausa en el bloque %d", cursor-1)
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

// advance acumula el avance de un lote terminado.
func (s *blockchainScanService) advance(lastDone uint64, windowsDone, found, saved int) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.progress.LastScannedBlock = lastDone
	if lastDone >= s.progress.FromBlock {
		s.progress.ScannedBlocks = lastDone - s.progress.FromBlock + 1
	}
	s.progress.WindowsDone += windowsDone
	s.progress.LogsFound += found
	s.progress.SavedInvoices += saved
	s.progress.UpdatedAt = time.Now().UTC()
	s.updateDerivedLocked()
}

func (s *blockchainScanService) setStep(step uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.progress.Step = int(step)
}

func (s *blockchainScanService) incrementErrors(n int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.progress.Errors += n
}

func (s *blockchainScanService) addFailed(w scanWindow) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.failed) < scanMaxFailedRetries {
		s.failed = append(s.failed, w)
	}
	s.progress.Errors++
}

func (s *blockchainScanService) takeFailed(limit int) []scanWindow {
	s.mu.Lock()
	defer s.mu.Unlock()

	n := len(s.failed)
	if n > limit {
		n = limit
	}
	out := append([]scanWindow(nil), s.failed[:n]...)
	s.failed = s.failed[n:]
	return out
}

// updateDerivedLocked recalcula porcentaje, velocidad y ETA.
func (s *blockchainScanService) updateDerivedLocked() {
	if s.progress.TotalBlocks > 0 {
		s.progress.Percent = float64(s.progress.ScannedBlocks) / float64(s.progress.TotalBlocks) * 100
		if s.progress.Percent > 100 {
			s.progress.Percent = 100
		}
	}
	if s.progress.TotalBlocks > 0 && s.progress.Step > 0 {
		s.progress.WindowsTotal = int(s.progress.TotalBlocks/uint64(s.progress.Step)) + 1
	}

	if s.progress.StartedAt != nil {
		elapsed := time.Since(*s.progress.StartedAt).Seconds()
		if elapsed > 1 && s.progress.ScannedBlocks > 0 {
			rate := float64(s.progress.ScannedBlocks) / elapsed
			s.progress.BlocksPerSecond = rate
			if rate > 0 && s.progress.ScannedBlocks < s.progress.TotalBlocks {
				remaining := float64(s.progress.TotalBlocks-s.progress.ScannedBlocks) / rate
				s.progress.ETASeconds = int(remaining)
			}
		}
	}
	s.progress.ETAPretty = humanizeDuration(s.progress.ETASeconds)
	s.progress.Providers = s.providerSnapshot()
}

// providerSnapshot copia el estado de los proveedores para exponerlo sin locks.
func (s *blockchainScanService) providerSnapshot() []domain.BlockchainScanProviderStat {
	out := make([]domain.BlockchainScanProviderStat, 0, len(s.sources))
	for _, st := range s.sources {
		name := "sin proveedor"
		if st.source != nil {
			name = st.source.Name
		}
		out = append(out, domain.BlockchainScanProviderStat{
			Provider:  name,
			Calls:     st.calls,
			Errors:    st.errs,
			LastError: st.lastErr,
			Healthy:   st.available(),
		})
	}
	return out
}

func (s *blockchainScanService) snapshotLocked() *domain.BlockchainScanProgress {
	snap := s.progress
	snap.Providers = append([]domain.BlockchainScanProviderStat(nil), s.progress.Providers...)
	snap.FailedRanges = append([]string(nil), s.progress.FailedRanges...)
	return &snap
}

// broadcastProgress envía el progreso a los paneles de administración, acotado en
// frecuencia para no saturar el WebSocket.
func (s *blockchainScanService) broadcastProgress(force bool) {
	if s.broadcaster == nil {
		return
	}

	s.mu.Lock()
	if !force && time.Since(s.lastBcast) < scanBroadcastEvery {
		s.mu.Unlock()
		return
	}
	s.lastBcast = time.Now()
	snap := s.snapshotLocked()
	s.mu.Unlock()

	s.broadcaster.BroadcastToRole("admin", domain.ScanProgressEventType, snap)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// hasRangeError indica si algún proveedor rechazó el tamaño de la ventana.
func hasRangeError(results []scanWindowResult) bool {
	for _, r := range results {
		if r.err != nil && isBlockRangeLimitError(r.err) {
			return true
		}
	}
	return false
}

// trimErr acorta un error para no llenar el progreso con textos gigantes.
func trimErr(err error) string {
	if err == nil {
		return ""
	}
	msg := err.Error()
	if len(msg) > 200 {
		msg = msg[:200] + "…"
	}
	return msg
}

// appendBounded agrega un valor a la lista manteniendo un tope de tamaño.
func appendBounded(list []string, value string, limit int) []string {
	list = append(list, value)
	if len(list) > limit {
		list = list[len(list)-limit:]
	}
	return list
}
