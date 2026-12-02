package service

import (
	"context"
	"fmt"
	"math/big"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

// BlockchainLogReader es la vista mínima del servicio de blockchain que necesita el
// reconocimiento de la recuperación (Interface Segregation + Dependency Inversion):
// solo lectura de logs, sin firmas ni claves privadas. *blockchainService la cumple
// de forma estructural, por lo que no hace falta modificar el servicio existente.
type BlockchainLogReader interface {
	ChainInfo() (contractAddress string, chainID int64)
	LatestBlockNumber() (uint64, error)
	FetchNotarizedInvoices(fromBlock, toBlock *big.Int) ([]domain.NotarizedBlockchainLog, error)
}

// ProbeConfig concentra los parámetros del reconocimiento (Protected Variations):
// todo lo que puede variar entre entornos vive acá y se carga desde el entorno.
type ProbeConfig struct {
	// Provider es una etiqueta segura del proveedor RPC (nunca contiene la API key).
	Provider    string
	Parallelism int
	// SampleDepth controla cuántos niveles de refinamiento se hacen al muestrear.
	SampleDepth int
	// Window es el tamaño de ventana de muestreo; 0 = usar el límite medido del RPC.
	Window int
	// MaxCalls acota el costo total de llamadas del reconocimiento.
	MaxCalls int
	Timeout  time.Duration
}

// LoadProbeConfigFromEnv construye la configuración con valores por defecto seguros,
// sobrescribibles por variables de entorno.
func LoadProbeConfigFromEnv() ProbeConfig {
	cfg := ProbeConfig{
		Provider:    ProviderLabelFromRPCURL(os.Getenv("BLOCKCHAIN_RPC_URL")),
		Parallelism: 8,
		SampleDepth: 3,
		Window:      0,
		MaxCalls:    5000,
		Timeout:     3 * time.Minute,
	}
	if v, err := strconv.Atoi(os.Getenv("BLOCKCHAIN_PROBE_PARALLELISM")); err == nil && v > 0 {
		cfg.Parallelism = v
	}
	if v, err := strconv.Atoi(os.Getenv("BLOCKCHAIN_PROBE_SAMPLE_DEPTH")); err == nil && v > 0 {
		cfg.SampleDepth = v
	}
	if v, err := strconv.Atoi(os.Getenv("BLOCKCHAIN_PROBE_WINDOW")); err == nil && v > 0 {
		cfg.Window = v
	}
	if v, err := strconv.Atoi(os.Getenv("BLOCKCHAIN_PROBE_MAX_CALLS")); err == nil && v > 0 {
		cfg.MaxCalls = v
	}
	if v, err := strconv.Atoi(os.Getenv("BLOCKCHAIN_PROBE_TIMEOUT_SECONDS")); err == nil && v > 0 {
		cfg.Timeout = time.Duration(v) * time.Second
	}
	return cfg
}

// ProviderLabelFromRPCURL devuelve el host del proveedor RPC sin exponer la API key
// (que suele viajar en el path de la URL).
func ProviderLabelFromRPCURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "sin configurar"
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" {
		return "desconocido"
	}
	return strings.ToLower(parsed.Host)
}

// ProbeOptions permite ajustar el reconocimiento por petición.
type ProbeOptions struct {
	SampleDepth int
	Parallelism int
	Window      int
}

// BlockchainProbeService descubre, sin barrer la cadena, las capacidades del RPC y
// la ventana de actividad del contrato.
type BlockchainProbeService interface {
	Probe(ctx context.Context, opts ProbeOptions) (*domain.BlockchainProbeResult, error)
}

type blockchainProbeService struct {
	reader   BlockchainLogReader
	explorer ExplorerLogSource
	cfg      ProbeConfig
}

// NewBlockchainProbeService ensambla el servicio (Creator / Fabricación Pura).
func NewBlockchainProbeService(reader BlockchainLogReader, explorer ExplorerLogSource, cfg ProbeConfig) BlockchainProbeService {
	return &blockchainProbeService{reader: reader, explorer: explorer, cfg: cfg}
}

// ---------------------------------------------------------------------------
// Tipos internos del muestreo
// ---------------------------------------------------------------------------

// samplePoint representa una ventana [block, block+window-1] a consultar.
type samplePoint struct {
	block  uint64
	window uint64
}

type sampleOutcome struct {
	point  samplePoint
	events int
	err    error
}

// span es un tramo de bloques con actividad probable.
type span struct {
	from uint64
	to   uint64
}

// regionStats resume los muestreos del último nivel dentro de una región final.
type regionStats struct {
	samplesTotal      int
	samplesWithEvents int
	eventsFound       int
	sampledBlocks     uint64
}

// ---------------------------------------------------------------------------
// Constantes de operación (documentadas, no son "números mágicos" de red)
// ---------------------------------------------------------------------------

// probeRanges son los tamaños de rango que se prueban para medir el límite real
// del nodo RPC. Se recorren de menor a mayor hasta que el RPC rechace: el valor
// no se supone, se mide en cada arranque.
//
// Se llega a probar hasta 1.000.000 de bloques a propósito: algunos proveedores
// (o sus planes superiores) aceptan rangos amplios aunque el plan gratuito no,
// y en ese caso el barrido deja de ser inviable.
var probeRanges = []uint64{1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000}

// maxLevel1Samples acota el primer nivel de muestreo. Con ~600 muestras se cubre
// una cadena de 250M de bloques con pasos de ~400k bloques (~28 h en Arbitrum),
// suficiente para no perderse la actividad de un negocio que opera por días.
const maxLevel1Samples = 600

// etaSafetyFactor compensa que el barrido real además descifra cada factura y
// escribe en la base de datos, que es más lento que el reconocimiento.
const etaSafetyFactor = 1.5

// bytesPerInvoiceKB es una estimación conservadora del tamaño en disco de una
// comanda ya desencriptada (orden + ítems + factura).
const bytesPerInvoiceKB = 3

// ---------------------------------------------------------------------------
// Implementación
// ---------------------------------------------------------------------------

// Probe ejecuta el reconocimiento en tres pasos medidos:
//  1. mide el límite real de bloques por llamada del RPC,
//  2. muestrea la cadena para localizar la ventana de actividad del contrato,
//  3. estima llamadas, tiempo y tamaño del barrido.
func (s *blockchainProbeService) Probe(ctx context.Context, opts ProbeOptions) (*domain.BlockchainProbeResult, error) {
	started := time.Now()

	depth := s.cfg.SampleDepth
	if opts.SampleDepth > 0 {
		depth = opts.SampleDepth
	}
	parallelism := s.cfg.Parallelism
	if opts.Parallelism > 0 {
		parallelism = opts.Parallelism
	}
	window := uint64(0)
	if s.cfg.Window > 0 {
		window = uint64(s.cfg.Window)
	}
	if opts.Window > 0 {
		window = uint64(opts.Window)
	}

	contractAddr, chainID := s.reader.ChainInfo()
	latest, err := s.reader.LatestBlockNumber()
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer el último bloque de la red: %w", err)
	}
	if latest == 0 {
		return nil, fmt.Errorf("la red reportó 0 bloques: revisa BLOCKCHAIN_RPC_URL")
	}

	ctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()

	// 1) Límites reales del nodo RPC.
	limits, limitCalls := s.probeLimits(ctx, latest)
	if window == 0 {
		window = uint64(limits.MaxBlockRange)
	}
	if window < 1 {
		window = 1
	}

	// 2) Muestreo jerárquico de la actividad del contrato.
	regions, sampleCalls, stride, samples := s.sampleActivity(ctx, latest, window, depth, parallelism)

	result := &domain.BlockchainProbeResult{
		Network:         networkName(chainID),
		Provider:        s.cfg.Provider,
		ContractAddress: contractAddr,
		ChainID:         chainID,
		LatestBlock:     latest,
		Limits:          limits,
		RPCCallsUsed:    limitCalls + sampleCalls,
		ProbedAt:        started.UTC(),
	}
	result.ProbeSeconds = time.Since(started).Seconds()
	if result.ProbeSeconds <= 0 {
		result.ProbeSeconds = 0.001
	}

	// Fuentes disponibles para leer los eventos del contrato. La API del
	// explorador permite ver TODO lo que hay en la dirección del contrato sin
	// depender del límite de bloques del nodo RPC.
	result.Sources = []string{"rpc"}
	if s.explorer != nil {
		result.Sources = append([]string{"explorer"}, result.Sources...)
		if msg, pErr := s.explorer.Probe(ctx); pErr == nil {
			result.ExplorerMessage = msg
		} else {
			result.ExplorerMessage = "El explorador no respondió: " + pErr.Error()
		}
	} else {
		result.Sources = append(result.Sources, "explorer (no configurado)")
	}

	// Se atribuyen los muestreos del último nivel a las regiones finales.
	stats := attributeSamples(regions, samples)

	result.Regions = make([]domain.BlockchainActivityRegion, 0, len(regions))
	totalActive := uint64(0)
	estEvents := 0
	sampledBlocks := uint64(0)
	eventsFound := 0
	sampleCount := 0

	for _, r := range regions {
		st := stats[r]
		blocks := r.to - r.from + 1
		totalActive += blocks
		sampledBlocks += st.sampledBlocks
		eventsFound += st.eventsFound
		sampleCount += st.samplesTotal

		est := 0
		if st.sampledBlocks > 0 {
			est = int(float64(st.eventsFound) / float64(st.sampledBlocks) * float64(blocks))
		}
		estEvents += est

		result.Regions = append(result.Regions, domain.BlockchainActivityRegion{
			FromBlock:         r.from,
			ToBlock:           r.to,
			Blocks:            blocks,
			SamplesTotal:      st.samplesTotal,
			SamplesWithEvents: st.samplesWithEvents,
			EventsFound:       st.eventsFound,
			EstimatedEvents:   est,
		})
	}
	result.ScannedSamples = sampleCount

	if len(regions) > 0 {
		// La incertidumbre de los bordes equivale al paso del último nivel aplicado.
		result.Activity = &domain.BlockchainActivitySpan{
			FromBlock:    regions[0].from,
			ToBlock:      regions[len(regions)-1].to,
			Blocks:       totalActive,
			MarginBlocks: stride,
		}
	}

	// 3) Plan de barrido estimado.
	result.ScanPlan = s.buildScanPlan(scanPlanInput{
		activeBlocks:  totalActive,
		estEvents:     estEvents,
		sampledBlocks: sampledBlocks,
		eventsFound:   eventsFound,
		limits:        limits,
		parallelism:   parallelism,
		probeCalls:    result.RPCCallsUsed,
		probeSeconds:  result.ProbeSeconds,
	})

	return result, nil
}

// scanPlanInput agrupa los datos que el plan necesita (Information Expert).
type scanPlanInput struct {
	activeBlocks  uint64
	estEvents     int
	sampledBlocks uint64
	eventsFound   int
	limits        domain.BlockchainProbeLimits
	parallelism   int
	probeCalls    int
	probeSeconds  float64
}

// probeLimits mide el mayor rango de bloques que el RPC acepta por llamada y la
// mayor cantidad de logs observada en una llamada exitosa.
func (s *blockchainProbeService) probeLimits(ctx context.Context, latest uint64) (domain.BlockchainProbeLimits, int) {
	return MeasureLogLimits(ctx, s.reader, latest)
}

// MeasureLogLimits mide el mayor rango de bloques que un lector acepta por
// llamada. Es independiente del proveedor concreto: puede aplicarse a cada nodo
// RPC del barrido multi-proveedor para repartir la carga según lo que cada uno
// realmente tolera (nada de límites supuestos).
func MeasureLogLimits(ctx context.Context, reader BlockchainLogReader, latest uint64) (domain.BlockchainProbeLimits, int) {
	limits := domain.BlockchainProbeLimits{MaxBlockRange: 1}
	calls := 0

	// Se sondea lejos del presente para que la densidad de logs no disimule el
	// límite de rango detrás de errores de "demasiados resultados".
	base := uint64(0)
	if latest > 1_000_000 {
		base = latest - 1_000_000
	}

	maxRange := uint64(1)
	maxLogs := 0
	detail := ""
	reachedTop := false

	for _, r := range probeRanges {
		if ctx.Err() != nil {
			break
		}
		to := base + r - 1
		if to > latest {
			to = latest
		}
		logs, err := reader.FetchNotarizedInvoices(new(big.Int).SetUint64(base), new(big.Int).SetUint64(to))
		calls++
		if err != nil {
			if isBlockRangeLimitError(err) {
				detail = fmt.Sprintf("el nodo RPC rechaza rangos de %d bloques o mayores", r)
				break
			}
			// Otro tipo de error (p. ej. demasiados resultados): el rango sí se
			// aceptó, pero la ventana estaba demasiado cargada.
			if maxRange < r {
				maxRange = r
			}
			detail = "el RPC acepta el rango pero limita la cantidad de resultados por llamada"
			break
		}
		maxRange = r
		if len(logs) > maxLogs {
			maxLogs = len(logs)
		}
		if r == probeRanges[len(probeRanges)-1] {
			reachedTop = true
		}
	}

	limits.MaxBlockRange = int(maxRange)
	limits.MaxLogsPerCall = maxLogs
	switch {
	case detail != "":
		limits.Detail = detail
	case reachedTop:
		limits.Detail = fmt.Sprintf("el RPC aceptó el mayor rango probado (%d bloques); el límite real podría ser superior", maxRange)
	default:
		limits.Detail = fmt.Sprintf("límite medido: %d bloques por llamada", maxRange)
	}

	return limits, calls
}

// sampleActivity localiza la ventana de actividad del contrato con muestreo
// jerárquico (amplio primero, luego refinando). Con unas mil llamadas se acota el
// tramo a barrer en lugar de recorrer toda la cadena.
//
// Devuelve las regiones finales, las llamadas realizadas, el paso del último nivel
// (que define la incertidumbre de los bordes) y los muestreos de ese último nivel.
func (s *blockchainProbeService) sampleActivity(
	ctx context.Context,
	latest uint64,
	window uint64,
	depth int,
	parallelism int,
) ([]span, int, uint64, []sampleOutcome) {

	strides := buildStrides(latest, window, depth)
	calls := 0
	budget := s.cfg.MaxCalls
	if budget <= 0 {
		budget = 5000
	}

	active := []span{{from: 0, to: latest}}
	lastStride := uint64(0)
	var lastOutcomes []sampleOutcome
	foundAny := false

	for _, stride := range strides {
		if len(active) == 0 {
			break
		}
		points := pointsForSpans(active, stride, window)
		if len(points) == 0 {
			break
		}
		if calls+len(points) > budget {
			remaining := budget - calls
			if remaining <= 0 {
				break
			}
			points = points[:remaining]
		}

		outcomes := runSamples(ctx, s.reader, points, parallelism)
		calls += len(outcomes)
		lastStride = stride
		lastOutcomes = outcomes

		hot := make([]samplePoint, 0, len(outcomes))
		for _, oc := range outcomes {
			if oc.err == nil && oc.events > 0 {
				foundAny = true
				hot = append(hot, oc.point)
			}
		}

		// Si este nivel no encontró nada, se conserva la región anterior en lugar
		// de descartarla: un muestreo puede caer entre dos eventos.
		if refined := refineSpans(hot, stride, window, latest); len(refined) > 0 {
			active = refined
		}
	}

	// Si en ningún nivel se vio actividad, NO se devuelve la cadena entera como
	// "ventana de actividad": eso produciría un plan de barrido absurdo (cientos
	// de millones de bloques). Se devuelve vacío para que el llamador informe
	// que hay que usar una API de explorador o un rango de bloques concreto.
	if !foundAny {
		return nil, calls, lastStride, lastOutcomes
	}

	return active, calls, lastStride, lastOutcomes
}

// buildStrides genera los pasos del muestreo jerárquico: el primero cubre toda la
// cadena con ~maxLevel1Samples muestras y cada nivel siguiente refina 10×.
func buildStrides(latest, window uint64, depth int) []uint64 {
	if depth < 1 {
		depth = 1
	}
	level1 := latest / maxLevel1Samples
	if level1 < window*10 {
		level1 = window * 10
	}
	if level1 < 1 {
		level1 = 1
	}

	strides := make([]uint64, 0, depth)
	cur := level1
	for i := 0; i < depth; i++ {
		strides = append(strides, cur)
		next := cur / 10
		// No tiene sentido muestrear más fino que la ventana de la propia llamada.
		if next < window*2 {
			break
		}
		cur = next
	}
	return strides
}

// pointsForSpans genera los puntos de muestreo dentro de cada tramo.
func pointsForSpans(spans []span, stride, window uint64) []samplePoint {
	if stride < 1 {
		stride = 1
	}
	points := make([]samplePoint, 0, 256)
	for _, r := range spans {
		if r.to < r.from {
			continue
		}
		for p := r.from; p <= r.to; p += stride {
			w := window
			if p+w-1 > r.to {
				w = r.to - p + 1
			}
			if w < 1 {
				w = 1
			}
			points = append(points, samplePoint{block: p, window: w})
		}
	}
	return points
}

// refineSpans reduce los tramos activos alrededor de los puntos con eventos, con un
// margen de un paso a cada lado para no perder los bordes reales.
func refineSpans(hot []samplePoint, stride, window, latest uint64) []span {
	if len(hot) == 0 {
		return nil
	}
	spans := make([]span, 0, len(hot))
	for _, p := range hot {
		from := uint64(0)
		if p.block > stride {
			from = p.block - stride
		}
		to := p.block + stride + window
		if to > latest {
			to = latest
		}
		spans = append(spans, span{from: from, to: to})
	}

	sortSpans(spans)
	merged := make([]span, 0, len(spans))
	for _, sp := range spans {
		if len(merged) == 0 {
			merged = append(merged, sp)
			continue
		}
		last := &merged[len(merged)-1]
		if sp.from <= last.to+1 {
			if sp.to > last.to {
				last.to = sp.to
			}
			continue
		}
		merged = append(merged, sp)
	}
	return merged
}

func sortSpans(rs []span) {
	for i := 1; i < len(rs); i++ {
		for j := i; j > 0 && rs[j].from < rs[j-1].from; j-- {
			rs[j], rs[j-1] = rs[j-1], rs[j]
		}
	}
}

// attributeSamples suma los muestreos del último nivel dentro de cada región final.
func attributeSamples(regions []span, outcomes []sampleOutcome) map[span]regionStats {
	stats := make(map[span]regionStats, len(regions))
	for _, oc := range outcomes {
		if oc.err != nil {
			continue
		}
		for _, r := range regions {
			if oc.point.block >= r.from && oc.point.block <= r.to {
				st := stats[r]
				st.samplesTotal++
				st.sampledBlocks += oc.point.window
				st.eventsFound += oc.events
				if oc.events > 0 {
					st.samplesWithEvents++
				}
				stats[r] = st
				break
			}
		}
	}
	return stats
}

// runSamples consulta las ventanas en paralelo acotado. Los errores se registran
// por punto: un fallo aislado no invalida el reconocimiento.
func runSamples(ctx context.Context, reader BlockchainLogReader, points []samplePoint, parallelism int) []sampleOutcome {
	outcomes := make([]sampleOutcome, len(points))
	if parallelism < 1 {
		parallelism = 1
	}

	sem := make(chan struct{}, parallelism)
	var wg sync.WaitGroup
	for i, p := range points {
		if ctx.Err() != nil {
			outcomes[i] = sampleOutcome{point: p, err: ctx.Err()}
			continue
		}
		wg.Add(1)
		go func(idx int, pt samplePoint) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			if ctx.Err() != nil {
				outcomes[idx] = sampleOutcome{point: pt, err: ctx.Err()}
				return
			}
			logs, err := reader.FetchNotarizedInvoices(
				new(big.Int).SetUint64(pt.block),
				new(big.Int).SetUint64(pt.block+pt.window-1),
			)
			outcomes[idx] = sampleOutcome{point: pt, events: len(logs), err: err}
		}(i, p)
	}
	wg.Wait()
	return outcomes
}

// buildScanPlan estima llamadas, tiempo y tamaño del barrido de la región activa.
func (s *blockchainProbeService) buildScanPlan(in scanPlanInput) domain.BlockchainScanPlan {
	maxRange := in.limits.MaxBlockRange
	if maxRange < 1 {
		maxRange = 1
	}

	callsNeeded := 0
	if in.activeBlocks > 0 {
		callsNeeded = int(in.activeBlocks/uint64(maxRange)) + 1
	}

	plan := domain.BlockchainScanPlan{
		ActiveBlocks:      in.activeBlocks,
		BlocksToScan:      in.activeBlocks,
		RPCCallsNeeded:    callsNeeded,
		Parallelism:       in.parallelism,
		EstimatedEvents:   in.estEvents,
		EstimatedBackupKB: in.estEvents * bytesPerInvoiceKB,
		EventsConfidence:  confidenceFor(in.sampledBlocks, in.eventsFound),
	}

	// Ritmo observado durante el reconocimiento con el mismo nivel de paralelismo.
	if callsNeeded > 0 && in.probeCalls > 0 && in.probeSeconds > 0 {
		rate := float64(in.probeCalls) / in.probeSeconds // llamadas por segundo
		if rate > 0 {
			plan.ETASeconds = int(float64(callsNeeded) / rate * etaSafetyFactor)
		}
	}
	plan.ETAPretty = humanizeDuration(plan.ETASeconds)

	plan.Notes = append(plan.Notes,
		fmt.Sprintf("El ETA aplica un factor de seguridad ×%.1f: el barrido real además descifra cada factura y escribe en la base de datos.", etaSafetyFactor),
	)

	switch {
	case in.activeBlocks == 0:
		plan.Notes = append(plan.Notes,
			"No se detectó actividad del contrato por muestreo. Eso NO significa que no haya comandas: con el límite de bloques del RPC el muestreo casi nunca alcanza a ver eventos aislados. Usá la API del explorador (fuente «explorer») o un rango de bloques concreto para leerlos todos.")
	case maxRange <= 10:
		plan.Notes = append(plan.Notes,
			fmt.Sprintf("El RPC limita a %d bloques por llamada (típico de planes gratuitos). Con varios proveedores RPC en paralelo, o un plan superior, el tiempo baja casi linealmente.", maxRange))
	}
	if plan.EventsConfidence == "low" || plan.EventsConfidence == "unknown" {
		plan.Notes = append(plan.Notes, "La estimación de comandas se basa en pocas muestras: repite con sample_depth mayor para afinar.")
	}

	return plan
}

// confidenceFor traduce el volumen de muestreo en un nivel de confianza.
func confidenceFor(sampledBlocks uint64, eventsFound int) string {
	if eventsFound == 0 {
		return "unknown"
	}
	switch {
	case sampledBlocks < 5_000:
		return "low"
	case sampledBlocks < 50_000:
		return "medium"
	default:
		return "high"
	}
}

// networkName traduce el Chain ID a un nombre legible sin depender de configuración.
func networkName(chainID int64) string {
	switch chainID {
	case 42161:
		return "Arbitrum One"
	case 421614:
		return "Arbitrum Sepolia"
	case 42170:
		return "Arbitrum Nova"
	case 1:
		return "Ethereum Mainnet"
	case 11155111:
		return "Ethereum Sepolia"
	case 31337:
		return "Anvil / Hardhat (local)"
	default:
		return fmt.Sprintf("chain-%d", chainID)
	}
}

// humanizeDuration da una duración legible ("1 h 35 m").
func humanizeDuration(seconds int) string {
	if seconds <= 0 {
		return "0 s"
	}
	d := time.Duration(seconds) * time.Second
	h := int(d.Hours())
	m := int(d.Minutes()) % 60
	sec := int(d.Seconds()) % 60

	parts := make([]string, 0, 3)
	if h > 0 {
		parts = append(parts, fmt.Sprintf("%d h", h))
	}
	if m > 0 {
		parts = append(parts, fmt.Sprintf("%d min", m))
	}
	if h == 0 && m == 0 {
		parts = append(parts, fmt.Sprintf("%d s", sec))
	}
	return strings.Join(parts, " ")
}
