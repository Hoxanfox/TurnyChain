package service

import (
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/big"
	"os"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/utils"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
)

// ABI del contrato: función 'notarize', evento 'InvoiceSecured' y lectura de 'owner'
const contractABIJSON = `[
	{"inputs":[{"internalType":"string","name":"_orderId","type":"string"},{"internalType":"string","name":"_encryptedData","type":"string"}],"name":"notarize","outputs":[],"stateMutability":"nonpayable","type":"function"},
	{"anonymous":false,"inputs":[{"indexed":true,"internalType":"string","name":"orderId","type":"string"},{"indexed":false,"internalType":"uint256","name":"timestamp","type":"uint256"},{"indexed":false,"internalType":"string","name":"encryptedData","type":"string"}],"name":"InvoiceSecured","type":"event"},
	{"inputs":[],"name":"owner","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"}
]`

// BlockchainTxError es un error de blockchain con código de causa clasificado.
type BlockchainTxError struct {
	Code    string
	Message string
	Details string
}

func (e *BlockchainTxError) Error() string {
	return fmt.Sprintf("[%s] %s", e.Code, e.Message)
}

// ClassifyBlockchainTxError traduce errores del nodo RPC a un código y mensaje claro en español.
func ClassifyBlockchainTxError(err error) *BlockchainTxError {
	if err == nil {
		return nil
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "insufficient funds") || strings.Contains(msg, "insufficient balance") || strings.Contains(msg, "exceeds balance"):
		return &BlockchainTxError{Code: "INSUFFICIENT_GAS", Message: "La wallet no tiene saldo suficiente para pagar el gas de la transacción. Recarga la wallet con ETH/moneda nativa de la red.", Details: err.Error()}
	case strings.Contains(msg, "nonce too low") || strings.Contains(msg, "nonce too high") || strings.Contains(msg, "replacement transaction underpriced") || strings.Contains(msg, "already known") || strings.Contains(msg, "transaction underpriced"):
		return &BlockchainTxError{Code: "NONCE_CONFLICT", Message: "Hay una transacción pendiente en la red (nonce en uso). Espera unos segundos y vuelve a intentar.", Details: err.Error()}
	case strings.Contains(msg, "execution reverted") || strings.Contains(msg, "reverted by contract"):
		return &BlockchainTxError{Code: "CONTRACT_REVERTED", Message: "El contrato rechazó la transacción. Verifica que la wallet configurada sea la owner (deployer) del contrato InvoiceNotary.", Details: err.Error()}
	case strings.Contains(msg, "connection refused") || strings.Contains(msg, "no such host") || strings.Contains(msg, "dial tcp") || strings.Contains(msg, "context deadline exceeded") || strings.Contains(msg, "i/o timeout") || strings.Contains(msg, "client is closed") || strings.Contains(msg, "eof"):
		return &BlockchainTxError{Code: "RPC_UNAVAILABLE", Message: "No hay conexión con el nodo RPC de la blockchain. Revisa BLOCKCHAIN_RPC_URL o la conexión a internet.", Details: err.Error()}
	default:
		return &BlockchainTxError{Code: "UNKNOWN", Message: err.Error(), Details: err.Error()}
	}
}

// AsBlockchainTxError extrae (o clasifica) un BlockchainTxError desde cualquier error devuelto por NotarizeOrder.
func AsBlockchainTxError(err error) *BlockchainTxError {
	if err == nil {
		return nil
	}
	var bcErr *BlockchainTxError
	if errors.As(err, &bcErr) {
		return bcErr
	}
	return ClassifyBlockchainTxError(err)
}

// GetBlockchainWalletStatus consulta en vivo al nodo RPC el estado de la wallet del backend
// (conexión, saldo, gas, owner del contrato) para diagnóstico desde el panel del cajero.
func GetBlockchainWalletStatus() *domain.BlockchainWalletStatus {
	status := &domain.BlockchainWalletStatus{}

	rpcURL := os.Getenv("BLOCKCHAIN_RPC_URL")
	privateKeyHex := os.Getenv("WALLET_PRIVATE_KEY")
	contractAddr := os.Getenv("CONTRACT_ADDRESS")

	if rpcURL == "" || privateKeyHex == "" || contractAddr == "" {
		status.StatusMessage = "Servicio de blockchain sin configurar: faltan variables de entorno (BLOCKCHAIN_RPC_URL, WALLET_PRIVATE_KEY o CONTRACT_ADDRESS)."
		return status
	}
	status.Configured = true
	status.ContractAddress = contractAddr

	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()

	client, err := ethclient.DialContext(ctx, rpcURL)
	if err != nil {
		status.NetworkError = err.Error()
		status.StatusMessage = "No se pudo conectar al nodo RPC: " + err.Error()
		return status
	}
	defer client.Close()

	if strings.HasPrefix(privateKeyHex, "0x") {
		privateKeyHex = privateKeyHex[2:]
	}
	privateKey, err := crypto.HexToECDSA(privateKeyHex)
	if err != nil {
		status.StatusMessage = "WALLET_PRIVATE_KEY inválida: " + err.Error()
		return status
	}
	status.Connected = true

	publicKey := privateKey.Public().(*ecdsa.PublicKey)
	fromAddress := crypto.PubkeyToAddress(*publicKey)
	status.WalletAddress = fromAddress.Hex()

	chainID, err := client.ChainID(ctx)
	if err != nil {
		status.NetworkError = err.Error()
		status.StatusMessage = "Conectado, pero no se pudo leer el Chain ID: " + err.Error()
		return status
	}
	status.ChainID = chainID.Int64()

	balance, err := client.BalanceAt(ctx, fromAddress, nil)
	if err != nil {
		status.NetworkError = err.Error()
		status.StatusMessage = "Conectado, pero no se pudo leer el saldo de la wallet: " + err.Error()
		return status
	}
	status.BalanceWei = balance.String()
	status.BalanceETH = weiToETHString(balance)

	gasPrice, err := client.SuggestGasPrice(ctx)
	if err != nil {
		status.NetworkError = err.Error()
		status.StatusMessage = "Conectado, pero no se pudo leer el precio del gas: " + err.Error()
		return status
	}
	status.GasPriceGwei = weiToGweiString(gasPrice)

	// Costo estimado por notarización (~150k gas promedio de un evento con string)
	const estimatedGasPerTx = int64(150000)
	costPerTx := new(big.Int).Mul(gasPrice, big.NewInt(estimatedGasPerTx))
	status.EstimatedCostPerTxETH = weiToETHString(costPerTx)

	remaining := int64(0)
	if costPerTx.Sign() > 0 {
		remaining = new(big.Int).Div(balance, costPerTx).Int64()
	}
	status.EstimatedRemainingTxs = remaining
	status.NoGas = remaining <= 0
	status.LowGas = !status.NoGas && remaining <= 5

	// Verificar que la wallet es la owner del contrato (requisito del modifier onlyOwner)
	if ownerAddr, ownerErr := fetchContractOwner(ctx, client, contractAddr); ownerErr == nil {
		if !strings.EqualFold(ownerAddr, fromAddress.Hex()) {
			status.NotContractOwner = true
		}
	}

	switch {
	case status.NotContractOwner:
		status.StatusMessage = "⚠ La wallet " + status.WalletAddress + " NO es la owner del contrato: las notarizaciones serán rechazadas."
	case status.NoGas:
		status.StatusMessage = "🚨 La wallet no tiene saldo para pagar gas (0 transacciones restantes). Recarga la wallet antes de notarizar."
	case status.LowGas:
		status.StatusMessage = "⚠ Saldo de gas bajo: solo alcanza para ~" + fmt.Sprintf("%d", remaining) + " notarizaciones."
	default:
		status.StatusMessage = "✅ Todo en orden. Saldo aproximado para ~" + fmt.Sprintf("%d", remaining) + " notarizaciones."
	}

	return status
}

func fetchContractOwner(ctx context.Context, client *ethclient.Client, contractAddr string) (string, error) {
	parsed, err := abi.JSON(strings.NewReader(contractABIJSON))
	if err != nil {
		return "", err
	}
	addr := common.HexToAddress(contractAddr)
	data, err := parsed.Pack("owner")
	if err != nil {
		return "", err
	}
	out, err := client.CallContract(ctx, ethereum.CallMsg{To: &addr, Data: data}, nil)
	if err != nil {
		return "", err
	}
	values, err := parsed.Unpack("owner", out)
	if err != nil || len(values) == 0 {
		return "", err
	}
	ownerAddr, ok := values[0].(common.Address)
	if !ok {
		return "", fmt.Errorf("respuesta inesperada de owner()")
	}
	return ownerAddr.Hex(), nil
}

func weiToETHString(w *big.Int) string {
	f := new(big.Float).SetInt(w)
	f.Quo(f, big.NewFloat(1e18))
	return f.Text('f', 6)
}

func weiToGweiString(w *big.Int) string {
	f := new(big.Float).SetInt(w)
	f.Quo(f, big.NewFloat(1e9))
	return f.Text('f', 3)
}

type BlockchainService interface {
	NotarizeOrder(order *domain.Order) (string, error)
	// ChainInfo devuelve la dirección del contrato y el Chain ID configurados.
	ChainInfo() (contractAddress string, chainID int64)
	// FetchNotarizedInvoices lee los eventos InvoiceSecured del contrato, desencripta
	// cada factura y valida su hash de integridad (para backups/restauración).
	FetchNotarizedInvoices(fromBlock, toBlock *big.Int) ([]domain.NotarizedBlockchainLog, error)
	// FetchNotarizedInvoiceByTxHash obtiene y desencripta una factura directamente desde
	// el receipt de su transacción (usa eth_getTransactionReceipt, que los nodos RPC
	// gratuitos no limitan por rango de bloques como eth_getLogs).
	FetchNotarizedInvoiceByTxHash(txHash string) (*domain.NotarizedBlockchainLog, error)
	// LatestBlockNumber devuelve el último bloque de la red.
	LatestBlockNumber() (uint64, error)
}

type blockchainService struct {
	client          *ethclient.Client
	privateKey      *ecdsa.PrivateKey
	contractAddress common.Address
	parsedABI       abi.ABI
	chainID         *big.Int
}

func NewBlockchainService(rpcURL, privateKeyHex, contractAddr string) BlockchainService {
	client, err := ethclient.Dial(rpcURL)
	if err != nil {
		log.Printf("⚠️ No se pudo conectar a Blockchain (RPC: %s): %v", rpcURL, err)
		return nil
	}

	if strings.HasPrefix(privateKeyHex, "0x") {
		privateKeyHex = privateKeyHex[2:]
	}

	privateKey, err := crypto.HexToECDSA(privateKeyHex)
	if err != nil {
		log.Printf("⚠️ Error cargando llave privada: %v", err)
		return nil
	}

	parsedABI, _ := abi.JSON(strings.NewReader(contractABIJSON))

	// Obtenemos el ChainID (Anvil suele ser 31337)
	chainID, err := client.NetworkID(context.Background())
	if err != nil {
		log.Printf("⚠️ Error obteniendo NetworkID: %v", err)
		return nil
	}

	log.Println("✅ Servicio Blockchain conectado exitosamente")
	return &blockchainService{
		client:          client,
		privateKey:      privateKey,
		contractAddress: common.HexToAddress(contractAddr),
		parsedABI:       parsedABI,
		chainID:         chainID,
	}
}

func (s *blockchainService) NotarizeOrder(order *domain.Order) (string, error) {
	if s == nil || s.client == nil {
		return "", fmt.Errorf("servicio blockchain no disponible")
	}

	ctx := context.Background()

	// 1. Crear factura optimizada para blockchain (solo datos esenciales)
	invoice := domain.CreateBlockchainInvoice(order)

	// 2. Convertir factura a JSON y Encriptar
	invoiceJSON, _ := json.Marshal(invoice)
	encryptedData, err := utils.Encrypt(string(invoiceJSON))
	if err != nil {
		return "", err
	}

	// Log del tamaño de la factura
	log.Printf("📊 Factura optimizada: %d bytes (encriptada: %d bytes)",
		len(invoiceJSON), len(encryptedData))

	// 3. Empaquetar datos para el contrato
	data, err := s.parsedABI.Pack("notarize", order.ID.String(), encryptedData)
	if err != nil {
		return "", err
	}

	// 4. Obtener dirección del remitente
	publicKey := s.privateKey.Public()
	publicKeyECDSA, _ := publicKey.(*ecdsa.PublicKey)
	fromAddress := crypto.PubkeyToAddress(*publicKeyECDSA)

	// 5. Obtener nonce
	nonce, err := s.client.PendingNonceAt(ctx, fromAddress)
	if err != nil {
		return "", fmt.Errorf("error obteniendo nonce: %v", err)
	}

	// 6. CALCULAR PRECIO DEL GAS DINÁMICAMENTE (EIP-1559)
	// Obtener BaseFee del último bloque
	head, err := s.client.HeaderByNumber(ctx, nil)
	if err != nil {
		return "", fmt.Errorf("error obteniendo header del bloque: %v", err)
	}

	baseFee := head.BaseFee
	if baseFee == nil {
		// Fallback para redes que no soportan EIP-1559
		baseFee = big.NewInt(0)
	}

	// Obtener tip sugerido (propina para el minero)
	tipCap, err := s.client.SuggestGasTipCap(ctx)
	if err != nil {
		return "", fmt.Errorf("error obteniendo gas tip: %v", err)
	}

	// Calcular MaxFeePerGas = (BaseFee * 2) + Tip
	// El multiplicador de 2 da un colchón del 100% para variaciones del baseFee
	maxFeePerGas := new(big.Int).Add(
		new(big.Int).Mul(baseFee, big.NewInt(2)),
		tipCap,
	)

	log.Printf("⛽ BaseFee: %s | Tip: %s | MaxFee: %s",
		baseFee.String(), tipCap.String(), maxFeePerGas.String())

	// 7. ESTIMAR GAS SEGÚN EL TAMAÑO DE LA FACTURA
	// Crear mensaje de simulación
	msg := ethereum.CallMsg{
		From:      fromAddress,
		To:        &s.contractAddress,
		Data:      data,
		GasFeeCap: maxFeePerGas,
		GasTipCap: tipCap,
	}

	estimatedGas, err := s.client.EstimateGas(ctx, msg)
	if err != nil {
		bcErr := ClassifyBlockchainTxError(err)
		if bcErr.Code == "UNKNOWN" {
			bcErr.Code = "GAS_ESTIMATION_FAILED"
			bcErr.Message = "No se pudo estimar el gas para esta factura (posiblemente la factura es muy grande o hay un error en el contrato)."
		}
		log.Printf("❌ [Blockchain] Error estimando gas para orden %s: [%s] %s", order.ID, bcErr.Code, bcErr.Details)
		return "", bcErr
	}

	// Agregar 20% de margen de seguridad al gas estimado
	gasLimit := estimatedGas + (estimatedGas / 5)

	log.Printf("⛽ Gas Estimado: %d | Gas Limit (con margen): %d | Precio Max: %s wei",
		estimatedGas, gasLimit, maxFeePerGas.String())

	// 8. Crear transacción EIP-1559 (DynamicFeeTx)
	tx := types.NewTx(&types.DynamicFeeTx{
		ChainID:   s.chainID,
		Nonce:     nonce,
		GasTipCap: tipCap,
		GasFeeCap: maxFeePerGas,
		Gas:       gasLimit,
		To:        &s.contractAddress,
		Value:     big.NewInt(0),
		Data:      data,
	})

	// 9. Firmar transacción
	signedTx, err := types.SignTx(tx, types.LatestSignerForChainID(s.chainID), s.privateKey)
	if err != nil {
		return "", fmt.Errorf("error firmando transacción: %v", err)
	}

	// 10. Enviar transacción con timeout
	sendCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	err = s.client.SendTransaction(sendCtx, signedTx)
	if err != nil {
		bcErr := ClassifyBlockchainTxError(err)
		log.Printf("❌ [Blockchain] Error enviando transacción para orden %s: [%s] %s", order.ID, bcErr.Code, bcErr.Details)
		return "", bcErr
	}

	txHash := signedTx.Hash().Hex()
	log.Printf("✅ Factura Mesa %d notarizada. Hash: %s", order.TableNumber, txHash)
	return txHash, nil
}

// ChainInfo devuelve la dirección del contrato y el Chain ID configurados.
func (s *blockchainService) ChainInfo() (string, int64) {
	if s == nil {
		return "", 0
	}
	chainID := int64(0)
	if s.chainID != nil {
		chainID = s.chainID.Int64()
	}
	return s.contractAddress.Hex(), chainID
}

// LatestBlockNumber devuelve el último bloque de la red.
func (s *blockchainService) LatestBlockNumber() (uint64, error) {
	if s == nil || s.client == nil {
		return 0, fmt.Errorf("servicio blockchain no disponible")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return s.client.BlockNumber(ctx)
}

// decodeInvoiceSecuredLog decodifica, desencripta y valida un log del evento
// InvoiceSecured. Compartido por el escaneo por bloques y por la lectura
// directa por hash de transacción.
func (s *blockchainService) decodeInvoiceSecuredLog(event abi.Event, lg types.Log) domain.NotarizedBlockchainLog {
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

// FetchNotarizedInvoices lee los eventos InvoiceSecured emitidos por el contrato en el rango
// de bloques indicado, desencripta cada factura y valida su hash de integridad.
// IMPORTANTE: los nodos RPC gratuitos suelen limitar eth_getLogs a ~10 bloques por
// petición, por lo que el llamador debe paginar en ventanas pequeñas.
func (s *blockchainService) FetchNotarizedInvoices(fromBlock, toBlock *big.Int) ([]domain.NotarizedBlockchainLog, error) {
	if s == nil || s.client == nil {
		return nil, fmt.Errorf("servicio blockchain no disponible")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	event, ok := s.parsedABI.Events["InvoiceSecured"]
	if !ok {
		return nil, fmt.Errorf("el ABI no contiene el evento InvoiceSecured")
	}

	query := ethereum.FilterQuery{
		FromBlock: fromBlock,
		ToBlock:   toBlock,
		Addresses: []common.Address{s.contractAddress},
		Topics:    [][]common.Hash{{event.ID}},
	}

	logs, err := s.client.FilterLogs(ctx, query)
	if err != nil {
		// Se devuelve el error crudo (sin clasificar) para que el llamador pueda
		// detectar los errores de "rango de bloques demasiado grande" y reintentar
		// con una ventana más pequeña.
		return nil, err
	}

	results := make([]domain.NotarizedBlockchainLog, 0, len(logs))
	for _, lg := range logs {
		results = append(results, s.decodeInvoiceSecuredLog(event, lg))
	}

	return results, nil
}

// FetchNotarizedInvoiceByTxHash consulta el receipt de una transacción concreta y
// devuelve el evento InvoiceSecured asociado. No usa eth_getLogs, así que evita el
// límite de ~10 bloques por petición de los RPC gratuitos.
func (s *blockchainService) FetchNotarizedInvoiceByTxHash(txHash string) (*domain.NotarizedBlockchainLog, error) {
	if s == nil || s.client == nil {
		return nil, fmt.Errorf("servicio blockchain no disponible")
	}

	event, ok := s.parsedABI.Events["InvoiceSecured"]
	if !ok {
		return nil, fmt.Errorf("el ABI no contiene el evento InvoiceSecured")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	receipt, err := s.client.TransactionReceipt(ctx, common.HexToHash(strings.TrimSpace(txHash)))
	if err != nil {
		return nil, err
	}

	for _, lg := range receipt.Logs {
		if lg == nil {
			continue
		}
		if !strings.EqualFold(lg.Address.Hex(), s.contractAddress.Hex()) {
			continue
		}
		if len(lg.Topics) == 0 || lg.Topics[0] != event.ID {
			continue
		}
		entry := s.decodeInvoiceSecuredLog(event, *lg)
		return &entry, nil
	}

	return nil, fmt.Errorf("la transacción %s no contiene eventos InvoiceSecured del contrato %s", strings.TrimSpace(txHash), s.contractAddress.Hex())
}
