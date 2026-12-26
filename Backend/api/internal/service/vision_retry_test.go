package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

// El proveedor de nube reintenta una vez ante fallos transitorios (5xx/red),
// pero no ante 4xx del cliente.
func TestOpenAIProviderRetriesOnTransientErrors(t *testing.T) {
	var calls int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if atomic.AddInt32(&calls, 1) == 1 {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"weighings\":[{\"weight_kg\":5.5}],\"raw_text\":\"5,5 kg\"}"}}]}`))
	}))
	defer server.Close()

	provider := newOpenAICompatibleProvider(server.URL, "modelo-test", "key-test")
	analysis, err := provider.Analyze(context.Background(), []byte("imagen"), "foto.jpg")
	if err != nil {
		t.Fatalf("analyze: %v", err)
	}
	if got := atomic.LoadInt32(&calls); got != 2 {
		t.Fatalf("peticiones = %d, se esperaba 2 (fallo + reintento)", got)
	}
	if len(analysis.Weighings) != 1 || analysis.Weighings[0].WeightKg != 5.5 {
		t.Fatalf("pesajes = %+v, se esperaba 5.5 kg", analysis.Weighings)
	}
}

func TestOpenAIProviderDoesNotRetryOnClientErrors(t *testing.T) {
	var calls int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":{"message":"api key inválida"}}`))
	}))
	defer server.Close()

	provider := newOpenAICompatibleProvider(server.URL, "modelo-test", "key-mala")
	if _, err := provider.Analyze(context.Background(), []byte("imagen"), "foto.jpg"); err == nil {
		t.Fatal("se esperaba error con API key inválida")
	}
	if got := atomic.LoadInt32(&calls); got != 1 {
		t.Fatalf("peticiones = %d, un 401 no se debe reintentar", got)
	}
}
