package service

import (
	"errors"
	"math/big"
	"os"
	"strings"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
)

// ScanSource es un proveedor RPC listo para leer logs durante el barrido de la
// cadena. Agrupa la etiqueta segura del proveedor con su lector, para poder
// repartir la carga entre varios nodos y saber de quién viene cada lectura.
type ScanSource struct {
	Name   string
	Reader BlockchainLogReader
}

// FetchNotarizedInvoices lee una ventana de bloques con este proveedor.
func (s *ScanSource) FetchNotarizedInvoices(fromBlock, toBlock *big.Int) ([]domain.NotarizedBlockchainLog, error) {
	if s == nil || s.Reader == nil {
		return nil, errors.New("proveedor RPC no disponible")
	}
	return s.Reader.FetchNotarizedInvoices(fromBlock, toBlock)
}

// NewScanSources construye los proveedores de lectura para el barrido:
//
//   - la primaria (ya inicializada al arrancar el backend), y
//   - las adicionales declaradas en BLOCKCHAIN_SCAN_RPC_URLS (separadas por coma).
//
// Repartir el barrido entre varios proveedores gratuitos baja el tiempo casi
// linealmente: cada uno resuelve parte de las ventanas.
//
// Nota: las fuentes adicionales se crean con la misma clave privada del entorno
// porque el constructor del servicio de blockchain la requiere; aquí solo se
// usan para LEER logs, nunca para firmar transacciones.
func NewScanSources(primary BlockchainLogReader, contractAddr string) []*ScanSource {
	sources := make([]*ScanSource, 0, 4)

	if primary != nil {
		sources = append(sources, &ScanSource{
			Name:   ProviderLabelFromRPCURL(os.Getenv("BLOCKCHAIN_RPC_URL")),
			Reader: primary,
		})
	}

	key := os.Getenv("WALLET_PRIVATE_KEY")
	for _, raw := range strings.Split(os.Getenv("BLOCKCHAIN_SCAN_RPC_URLS"), ",") {
		url := strings.TrimSpace(raw)
		if url == "" {
			continue
		}
		label := ProviderLabelFromRPCURL(url)
		if hasScanSource(sources, label) {
			continue // el usuario repitió el proveedor primario en la lista
		}

		reader := NewBlockchainService(url, key, contractAddr)
		if reader == nil {
			continue // proveedor caído o mal configurado: no se usa
		}
		sources = append(sources, &ScanSource{Name: label, Reader: reader})
	}

	return sources
}

// hasScanSource evita duplicar proveedores por host.
func hasScanSource(sources []*ScanSource, label string) bool {
	for _, s := range sources {
		if s.Name == label {
			return true
		}
	}
	return false
}
