package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// jsonRPCClient hace llamadas JSON-RPC crudas a un nodo.
//
// Se usa para los métodos propietarios de Alchemy (alchemy_getAssetTransfers,
// alchemy_getTransactionReceipts) que el cliente de go-ethereum no expone y que
// son justamente los que permiten leer las transacciones del contrato sin barrer
// bloques.
type jsonRPCClient struct {
	url  string
	http *http.Client
}

func newJSONRPCClient(url string) *jsonRPCClient {
	return &jsonRPCClient{
		url:  strings.TrimSpace(url),
		http: &http.Client{Timeout: 60 * time.Second},
	}
}

// Available indica si hay un nodo configurado.
func (c *jsonRPCClient) Available() bool {
	return c != nil && c.url != ""
}

// rpcRequest es el sobre estándar de una petición JSON-RPC 2.0.
type rpcRequest struct {
	JSONRPC string        `json:"jsonrpc"`
	ID      int           `json:"id"`
	Method  string        `json:"method"`
	Params  []interface{} `json:"params"`
}

// rpcResponse es el sobre estándar de respuesta.
type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      int             `json:"id"`
	Result  json.RawMessage `json:"result"`
	Error   *rpcError       `json:"error"`
}

// rpcError describe el error devuelto por el nodo.
type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (e *rpcError) Error() string {
	return fmt.Sprintf("error RPC %d: %s", e.Code, e.Message)
}

// call invoca un método JSON-RPC y decodifica el resultado en out.
func (c *jsonRPCClient) call(ctx context.Context, method string, out interface{}, params ...interface{}) error {
	if !c.Available() {
		return fmt.Errorf("no hay URL de nodo RPC configurada")
	}
	if params == nil {
		params = []interface{}{}
	}

	body, err := json.Marshal(rpcRequest{
		JSONRPC: "2.0",
		ID:      1,
		Method:  method,
		Params:  params,
	})
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("el nodo RPC respondió HTTP %d", resp.StatusCode)
	}

	var envelope rpcResponse
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return fmt.Errorf("respuesta JSON-RPC inválida")
	}
	if envelope.Error != nil {
		return envelope.Error
	}
	if out == nil || len(envelope.Result) == 0 {
		return nil
	}
	return json.Unmarshal(envelope.Result, out)
}
