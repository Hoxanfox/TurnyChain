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
	selectors := make([]string, 0, 4)
	txs, txErr := s.api.GetContractTransactions(ctx, s.contractAddr, 1, 10)
	if txErr == nil {
		readable := 0
		for _, tx := range txs {
			if tx.Failed() || tx.IsContractCreation() {
				continue
			}
			if sel := selectorOf(tx.Input); sel != "" && !containsString(selectors, sel) {
				selectors = append(selectors, sel)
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
			result.Notes = append(result.Notes,
				resultMessageForPlan(s.api.cfg.RateLimitPerSecond),
				"Selectores de función vistos en las transacciones: "+strings.Join(selectors, ", ")+".",
			)
			result.ProbeSeconds = s.now().Sub(started).Seconds()
			return result, nil
		}
	}

	// 3) Respaldo: eventos del contrato.
	topic0 := ""
	if s.decoder != nil {
		topic0 = s.decoder.EventTopic()
	}
	sample, truncated, sErr := s.api.SampleContractLogs(ctx, s.contractAddr, topic0, 100)
	if sErr == nil {
		readable := 0
		for _, lg := range sample {
			if s.decodeLog(lg) {
				readable++
			}
		}
		result.SampleEvents = readable
		result.SampleTruncated = truncated

		if readable > 0 {
			result.APIMessage = fmt.Sprintf("La API responde; se encontraron %d comanda(s) en los eventos del contrato.", readable)
			result.Notes = append(result.Notes, resultMessageForPlan(s.api.cfg.RateLimitPerSecond))
			result.ProbeSeconds = s.now().Sub(started).Seconds()
			return result, nil
		}
	}

	// 4) Nada se pudo leer: se diagnostica qué hay realmente en la dirección.
	result.Notes = append(result.Notes, s.diagnoseContract(ctx, selectors, topic0)...)
	result.APIMessage = "La API responde, pero no se pudieron leer comandas del contrato. Mirá el detalle abajo."
	result.Notes = append(result.Notes,
		resultMessageForPlan(s.api.cfg.RateLimitPerSecond),
		"Todo se lee directamente de la dirección del contrato: no se recorre la cadena de bloques.",
	)

	result.ProbeSeconds = s.now().Sub(started).Seconds()
	return result, nil
}

// diagnoseContract describe qué hay realmente en la dirección del contrato:
// los selectores de las transacciones y los topics de los eventos. Sirve para
// saber si el contrato usa otra firma distinta a la del ABI que tenemos.
func (s *blockchainProbeService) diagnoseContract(ctx context.Context, selectors []string, ourTopic string) []string {
	notes := make([]string, 0, 4)

	if len(selectors) > 0 {
		notes = append(notes,
			fmt.Sprintf("Las transacciones del contrato usan el(los) selector(es) %s. Si no coincide con notarize(string,string), el contrato tiene otra versión y hay que ajustar el ABI.", strings.Join(selectors, ", ")))
	} else {
		notes = append(notes, "No se pudieron leer los selectores de las transacciones del contrato.")
	}

	// Eventos sin filtrar por topic: se mira qué emite realmente el contrato.
	logs, err := s.api.FetchContractLogs(ctx, s.contractAddr, "", 0, s.api.resolveToBlock(ctx), 20)
	if err != nil {
		notes = append(notes, "Tampoco se pudieron leer los eventos del contrato: "+err.Error())
		return notes
	}
	if len(logs) == 0 {
		notes = append(notes,
			"El contrato no emite eventos (o la API no los devuelve). Las comandas viven en los datos de entrada de las transacciones.")
		return notes
	}

	topics := make([]string, 0, 4)
	for _, lg := range logs {
		if len(lg.Topics) == 0 {
			continue
		}
		t := strings.ToLower(lg.Topics[0])
		if !containsString(topics, t) {
			topics = append(topics, t)
		}
	}

	notes = append(notes,
		fmt.Sprintf("El contrato emite %d evento(s) distintos. Topics[0] vistos: %s.", len(topics), strings.Join(topics, ", ")),
		fmt.Sprintf("Nuestro topic0 esperado (InvoiceSecured) es: %s.", strings.ToLower(ourTopic)))
	return notes
}

// selectorOf devuelve el selector de 4 bytes de una llamada.
func selectorOf(input string) string {
	data := strings.TrimSpace(input)
	if len(data) < 10 {
		return ""
	}
	return strings.ToLower(data[:10])
}

// containsString indica si la lista ya contiene el valor.
func containsString(list []string, value string) bool {
	for _, v := range list {
		if v == value {
			return true
		}
	}
	return false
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
