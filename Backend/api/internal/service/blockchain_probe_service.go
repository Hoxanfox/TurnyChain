package service

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

// BlockchainProbeService comprueba que se pueda leer lo que hay en la dirección
// del contrato inteligente usando la API de Arbiscan.
type BlockchainProbeService interface {
	Probe(ctx context.Context) (*domain.BlockchainProbeResult, error)
}

type blockchainProbeService struct {
	api          *ArbiscanAPI
	contractAddr string
	decoder      *invoiceLogDecoder
	now          func() time.Time
}

// NewBlockchainProbeService ensambla el servicio.
func NewBlockchainProbeService(api *ArbiscanAPI, contractAddr string) BlockchainProbeService {
	decoder, _ := newInvoiceLogDecoder()
	return &blockchainProbeService{
		api:          api,
		contractAddr: contractAddr,
		decoder:      decoder,
		now:          time.Now,
	}
}

// Probe comprueba la API y cuenta lo que hay en la dirección del contrato.
func (s *blockchainProbeService) Probe(ctx context.Context) (*domain.BlockchainProbeResult, error) {
	started := s.now()

	result := &domain.BlockchainProbeResult{
		Network:         "Arbitrum",
		Provider:        "Arbiscan",
		ContractAddress: s.contractAddr,
		ChainID:         42161,
		PageSize:        s.api.PageSize(),
		ProbedAt:        started.UTC(),
	}

	if s.api == nil || !s.api.Configured() {
		result.Configured = false
		result.APIMessage = "Falta ARBISCAN_API_KEY en el entorno del backend."
		result.Notes = append(result.Notes,
			"Definí ARBISCAN_API_KEY en el .env del backend y reiniciá: con la API key y la dirección del contrato alcanza para recuperar las comandas.")
		result.ProbeSeconds = s.now().Sub(started).Seconds()
		return result, nil
	}
	result.Configured = true
	result.RateLimitPerSec = s.api.cfg.RateLimitPerSecond

	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()

	// 1) Comprobar que la API responda y que el contrato tenga transacciones.
	txs, err := s.api.GetContractTransactions(ctx, s.contractAddr, 1, 5)
	if err != nil {
		result.APIMessage = "Arbiscan no respondió: " + err.Error()
		result.Notes = append(result.Notes,
			"Revisá ARBISCAN_API_KEY y que ARBISCAN_API_URL apunte al endpoint correcto.")
		result.ProbeSeconds = s.now().Sub(started).Seconds()
		return result, nil
	}
	result.APIMessage = fmt.Sprintf("Arbiscan responde; el contrato tiene transacciones (se vieron %d en la primera página)", len(txs))

	// 2) Contar las notarizaciones (eventos InvoiceSecured) del contrato.
	topic0 := ""
	if s.decoder != nil {
		topic0 = s.decoder.EventTopic()
	}
	total, err := s.api.CountContractLogs(ctx, s.contractAddr, topic0)
	if err == nil {
		result.TotalEvents = total
	}

	// 3) Estimar el costo de la carga completa.
	pageSize := s.api.PageSize()
	if pageSize <= 0 {
		pageSize = arbiscanMaxPageSize
	}
	if result.TotalEvents > 0 {
		result.EstimatedCalls = result.TotalEvents/pageSize + 1
	} else {
		result.EstimatedCalls = 1
	}

	// El plan son 3 peticiones por segundo: la carga se auto-limita.
	rate := float64(s.api.cfg.RateLimitPerSecond)
	if rate <= 0 {
		rate = 3
	}
	result.ETASeconds = int(float64(result.EstimatedCalls)/rate) + 2
	result.ETAPretty = humanizeDuration(result.ETASeconds)

	result.Notes = append(result.Notes,
		fmt.Sprintf("La API se usa a %d petición(es) por segundo (límite del plan): la carga se auto-limita y reintenta sola si Arbiscan pide bajar la velocidad.", s.api.cfg.RateLimitPerSecond),
		"Todo se lee directamente de la dirección del contrato: no se recorre la cadena de bloques.",
	)
	if result.TotalEvents == 0 {
		result.Notes = append(result.Notes,
			"No se encontraron eventos InvoiceSecured en el contrato. Verificá que CONTRACT_ADDRESS sea el correcto.")
	}

	result.ProbeSeconds = s.now().Sub(started).Seconds()
	return result, nil
}

// CountContractEvents devuelve la cantidad de notarizaciones del contrato.
func CountContractEvents(ctx context.Context, api *ArbiscanAPI, contractAddr string, decoder *invoiceLogDecoder) (int, error) {
	if api == nil || !api.Configured() {
		return 0, fmt.Errorf("falta ARBISCAN_API_KEY")
	}
	topic0 := ""
	if decoder != nil {
		topic0 = decoder.EventTopic()
	}
	return api.CountContractLogs(ctx, contractAddr, topic0)
}

// humanizeDuration da una duración legible ("1 h 35 min").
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
