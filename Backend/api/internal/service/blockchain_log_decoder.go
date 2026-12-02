package service

import (
	"encoding/json"
	"errors"
	"math/big"
	"strings"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/utils"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/core/types"
)

// decodeInvoiceSecuredLog decodifica, desencripta y valida un log del evento
// InvoiceSecured, sin importar de dónde venga (nodo RPC o API de explorador).
//
// Es la única pieza que entiende el formato del evento: así el mismo código
// sirve para leer logs de eth_getLogs y de una API compatible con Etherscan.
func decodeInvoiceSecuredLog(event abi.Event, lg types.Log) domain.NotarizedBlockchainLog {
	entry := domain.NotarizedBlockchainLog{
		TxHash:      lg.TxHash.Hex(),
		BlockNumber: lg.BlockNumber,
	}

	values, decErr := event.Inputs.Unpack(lg.Data)
	if decErr != nil {
		entry.DecryptError = "no se pudo decodificar el evento: " + decErr.Error()
		return entry
	}

	// values[0] = timestamp (uint256), values[1] = encryptedData (string)
	if len(values) >= 1 {
		if ts, okTs := values[0].(*big.Int); okTs {
			entry.BlockTimeUnix = ts.Uint64()
		}
	}
	if len(values) >= 2 {
		encrypted, okEnc := values[1].(string)
		if !okEnc || encrypted == "" {
			entry.DecryptError = "el evento no contiene datos encriptados"
		} else {
			plain, dErr := utils.Decrypt(encrypted)
			if dErr != nil {
				entry.DecryptError = "no se pudo desencriptar (¿clave INVOICE_ENCRYPTION_KEY incorrecta?): " + dErr.Error()
			} else {
				invoice := &domain.BlockchainInvoice{}
				if uErr := json.Unmarshal([]byte(plain), invoice); uErr != nil {
					entry.DecryptError = "JSON inválido tras desencriptar: " + uErr.Error()
				} else {
					entry.Invoice = invoice
					entry.HashVerified = invoice.VerifyHash()
				}
			}
		}
	}

	return entry
}

// invoiceLogDecoder junta el ABI parseado con el decodificador, para que las
// fuentes de logs (RPC o explorador) no tengan que conocer el formato del evento.
type invoiceLogDecoder struct {
	event abi.Event
}

// newInvoiceLogDecoder prepara el decodificador a partir del ABI del contrato.
func newInvoiceLogDecoder() (*invoiceLogDecoder, error) {
	parsed, err := abi.JSON(strings.NewReader(contractABIJSON))
	if err != nil {
		return nil, err
	}
	event, ok := parsed.Events["InvoiceSecured"]
	if !ok {
		return nil, errors.New("el ABI no contiene el evento InvoiceSecured")
	}
	return &invoiceLogDecoder{event: event}, nil
}

// decode aplica el decodificador a un log concreto.
func (d *invoiceLogDecoder) decode(lg types.Log) domain.NotarizedBlockchainLog {
	return decodeInvoiceSecuredLog(d.event, lg)
}

// EventTopic devuelve el hash del topic0 del evento (para filtrar por él).
func (d *invoiceLogDecoder) EventTopic() string {
	return d.event.ID.Hex()
}
