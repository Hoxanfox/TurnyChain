package service

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

// BlockchainProbeService comprueba que se pueda leer lo que hay en la dirección
// del contrato inteligente usando la API de Etherscan/Arbiscan.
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

// Probe comprueba la API y muestrea lo que hay en la dirección del contrato.
func (s *blockchainProbeService) Probe(ctx context.Context) (*domain.BlockchainProbeResult, error) {
	started := s.now()

	chainID := 0
	provider := "Etherscan"
	pageSize := arbiscanMaxPageSize
	if s.api != nil {
		chainID = s.api.cfg.ChainID
		provider = s.api.Label()
		pageSize = s.api.PageSize()
	}

	result := &domain.BlockchainProbeResult{
		Network:         networkNameForChain(chainID),
		Provider:        provider,
		ContractAddress: s.contractAddr,
		ChainID:         int64(chainID),
		PageSize:        pageSize,
		ProbedAt:        started.UTC(),
	}
	if s.api != nil {
		result.APIURL = s.api.PublicEndpoint()
	}

	if s.api == nil || !s.api.Configured() {
		result.Configured = false
		result.APIMessage = "Falta ARBISCAN_API_KEY (o ETHERSCAN_API_KEY) en el entorno del backend."
		result.Notes = append(result.Notes,
			"Definí ARBISCAN_API_KEY en el .env del backend y reiniciá: con la API key y la dirección del contrato alcanza para recuperar las comandas.")
		result.ProbeSeconds = s.now().Sub(started).Seconds()
		return result, nil
	}
	result.Configured = true
	result.RateLimitPerSec = s.api.cfg.RateLimitPerSecond

	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	// 1) Comprobar que la API responda y que el contrato tenga transacciones.
	txs, err := s.api.GetContractTransactions(ctx, s.contractAddr, 1, 5)
	if err != nil {
		result.APIMessage = "La API no respondió: " + err.Error()
		result.Notes = append(result.Notes,
			"Revisá ARBISCAN_API_KEY y que ARBISCAN_API_URL apunte al endpoint correcto (por defecto https://api.etherscan.io/v2/api).")
		result.ProbeSeconds = s.now().Sub(started).Seconds()
		return result, nil
	}
	result.TotalTx = len(txs)

	// 2) Muestrear las comandas del contrato. Fuente principal: los datos de
	// entrada de las transacciones (notarize). Respaldo: los eventos emitidos.
	txs, txErr := s.api.GetContractTransactions(ctx, s.contractAddr, 1, 10)
	if txErr == nil {
		readable := 0
		for _, tx := range txs {
			if tx.Failed {
				continue
			}
			if s.decodeTx(tx) {
				readable++
			}
		}
		result.SampleEvents = readable
		result.SampleTruncated = len(txs) >= 10

		if readable > 0 {
			if result.SampleTruncated {
				result.APIMessage = fmt.Sprintf("La API responde; las transacciones del contrato contienen comandas (se leyeron %d en la muestra).", readable)
			} else {
				result.APIMessage = fmt.Sprintf("La API responde; se encontraron %d comanda(s) en las transacciones del contrato.", readable)
			}
			result.Notes = append(result.Notes, resultMessageForPlan(s.api.cfg.RateLimitPerSecond))
			result.ProbeSeconds = s.now().Sub(started).Seconds()
			return result, nil
		}
	}

	// Respaldo: eventos del contrato.
	topic0 := ""
	if s.decoder != nil {
		topic0 = s.decoder.EventTopic()
	}
	sample, truncated, sErr := s.api.SampleContractLogs(ctx, s.contractAddr, topic0, 100)
	if sErr != nil {
		result.APIMessage = "La API respondió, pero no se pudieron leer las comandas del contrato: " + sErr.Error()
		result.ProbeSeconds = s.now().Sub(started).Seconds()
		return result, nil
	}

	readable := 0
	for _, lg := range sample {
		if s.decodeLog(lg) {
			readable++
		}
	}
	result.SampleEvents = readable
	result.SampleTruncated = truncated

	switch {
	case readable == 0:
		result.APIMessage = "La API responde, pero no se pudieron leer comandas del contrato."
		result.Notes = append(result.Notes,
			"Se buscaron tanto en los datos de entrada de las transacciones como en los eventos del contrato. Verificá CONTRACT_ADDRESS y CHAIN_ID.")
	case truncated:
		result.APIMessage = fmt.Sprintf("La API responde; las comandas están en los eventos del contrato (se leyeron %d en la muestra).", readable)
	default:
		result.APIMessage = fmt.Sprintf("La API responde; se encontraron %d comanda(s) en los eventos del contrato.", readable)
	}

	result.Notes = append(result.Notes, resultMessageForPlan(s.api.cfg.RateLimitPerSecond))
	result.Notes = append(result.Notes,
		"Todo se lee directamente de la dirección del contrato: no se recorre la cadena de bloques.",
		"El total exacto de comandas se ve en el paso 2 (Cargar), que recorre todas las transacciones del contrato.",
	)

	result.ProbeSeconds = s.now().Sub(started).Seconds()
	return result, nil
}

// decodeTx indica si se pudo leer la comanda de una transacción del contrato.
func (s *blockchainProbeService) decodeTx(tx ArbiscanTx) bool {
	if s.decoder == nil {
		return false
	}
	entry := s.decoder.decodeNotarizeCalldata(tx.Hash, 0, tx.Input)
	return entry.DecryptError == "" && entry.Invoice != nil
}

// decodeLog indica si se pudo leer la comanda de un evento del contrato.
func (s *blockchainProbeService) decodeLog(lg ArbiscanLog) bool {
	if s.decoder == nil {
		return false
	}
	entry := s.decoder.decode(lg.toTypesLog())
	return entry.DecryptError == "" && entry.Invoice != nil
}

// resultMessageForPlan describe el límite del plan de la API.
func resultMessageForPlan(rate int) string {
	return fmt.Sprintf("La API se usa a %d petición(es) por segundo (límite del plan): la carga se auto-limita y reintenta sola si pide bajar la velocidad.", rate)
}

// networkNameForChain traduce el Chain ID a un nombre legible.
func networkNameForChain(chainID int) string {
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
	case 137:
		return "Polygon PoS"
	case 31337:
		return "Anvil / Hardhat (local)"
	default:
		return fmt.Sprintf("chain-%d", chainID)
	}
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
