package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/utils"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

// invoiceLogDecoder entiende las dos formas en que una notarización llega a la
// cadena:
//
//   - como EVENTO  InvoiceSecured(string orderId, uint256 timestamp, string data)
//   - como LLAMADA notarize(string orderId, string encryptedData)  (los datos de
//     entrada de la transacción)
//
// El restaurante puede haber usado una u otra según la versión del contrato, así
// que el decodificador sabe leer ambas y extraer siempre la misma información.
type invoiceLogDecoder struct {
	event  abi.Event
	method abi.Method
}

// newInvoiceLogDecoder prepara el decodificador a partir del ABI del contrato.
func newInvoiceLogDecoder() (*invoiceLogDecoder, error) {
	parsed, err := abi.JSON(strings.NewReader(contractABIJSON))
	if err != nil {
		return nil, err
	}

	d := &invoiceLogDecoder{}

	if event, ok := parsed.Events["InvoiceSecured"]; ok {
		d.event = event
	}
	if method, ok := parsed.Methods["notarize"]; ok {
		d.method = method
	}

	if d.event.ID == (common.Hash{}) && len(d.method.Inputs) == 0 {
		return nil, errors.New("el ABI no contiene ni el evento InvoiceSecured ni la función notarize")
	}
	return d, nil
}

// EventTopic devuelve el hash del topic0 del evento (para filtrar por él).
// Devuelve vacío si el ABI no define el evento.
func (d *invoiceLogDecoder) EventTopic() string {
	if d == nil || d.event.ID == (common.Hash{}) {
		return ""
	}
	return d.event.ID.Hex()
}

// decode aplica el decodificador a un log (evento) de la cadena.
func (d *invoiceLogDecoder) decode(lg types.Log) domain.NotarizedBlockchainLog {
	entry := domain.NotarizedBlockchainLog{
		TxHash:      lg.TxHash.Hex(),
		BlockNumber: lg.BlockNumber,
	}

	values, decErr := d.event.Inputs.Unpack(lg.Data)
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
		if encrypted, ok := values[1].(string); ok {
			d.fillFromEncrypted(&entry, encrypted)
		} else {
			entry.DecryptError = "el evento no contiene datos encriptados"
		}
	}

	return entry
}

// decodeNotarizeCalldata extrae la comanda de los datos de entrada de una
// transacción notarize(orderId, encryptedData).
//
// Es el camino que usan las comandas cuando el contrato no emite eventos: la
// información vive en el input de la transacción hacia la dirección del contrato.
func (d *invoiceLogDecoder) decodeNotarizeCalldata(txHash string, blockNumber uint64, input string) domain.NotarizedBlockchainLog {
	entry := domain.NotarizedBlockchainLog{
		TxHash:      txHash,
		BlockNumber: blockNumber,
	}

	data := common.FromHex(strings.TrimSpace(input))
	if len(data) < 4 {
		entry.DecryptError = "la transacción no contiene datos"
		return entry
	}

	// Los datos de entrada traen primero el selector de 4 bytes de la función.
	// abi.Arguments.Unpack espera solo los argumentos, así que se descarta.
	selector := fmt.Sprintf("0x%x", data[:4])
	args := data[4:]

	if len(d.method.Inputs) == 0 {
		entry.DecryptError = "el ABI no define la función notarize (selector " + selector + ")"
		return entry
	}

	values, err := d.method.Inputs.Unpack(args)
	if err != nil {
		entry.DecryptError = "no se pudo decodificar la llamada (selector " + selector + "): " + err.Error()
		return entry
	}

	// Se acepta la llamada aunque el selector no coincida con el del ABI: puede
	// tratarse de otra versión del contrato con la misma forma de argumentos.
	encrypted := ""
	if len(values) >= 2 {
		if s, ok := values[1].(string); ok {
			encrypted = s
		}
	}
	if strings.TrimSpace(encrypted) == "" {
		if !bytes.Equal(data[:4], d.method.ID) {
			entry.DecryptError = "la transacción no es una llamada notarize() (selector " + selector + ")"
		} else {
			entry.DecryptError = "la llamada no contiene datos encriptados (selector " + selector + ")"
		}
		return entry
	}

	d.fillFromEncrypted(&entry, encrypted)
	return entry
}

// fillFromEncrypted desencripta el payload y valida su hash de integridad.
func (d *invoiceLogDecoder) fillFromEncrypted(entry *domain.NotarizedBlockchainLog, encrypted string) {
	plain, err := utils.Decrypt(encrypted)
	if err != nil {
		entry.DecryptError = "no se pudo desencriptar (¿clave INVOICE_ENCRYPTION_KEY incorrecta?): " + err.Error()
		return
	}

	invoice := &domain.BlockchainInvoice{}
	if err := json.Unmarshal([]byte(plain), invoice); err != nil {
		entry.DecryptError = "JSON inválido tras desencriptar: " + err.Error()
		return
	}

	entry.Invoice = invoice
	entry.HashVerified = invoice.VerifyHash()
}

// decodeInvoiceSecuredLog decodifica un log del evento InvoiceSecured.
// Se mantiene por compatibilidad con el resto del código.
func decodeInvoiceSecuredLog(event abi.Event, lg types.Log) domain.NotarizedBlockchainLog {
	d := &invoiceLogDecoder{event: event}
	return d.decode(lg)
}
