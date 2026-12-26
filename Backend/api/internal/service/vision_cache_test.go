package service

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestAnalyzePhotoCachesRepeatedPhotos(t *testing.T) {
	var calls int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"text": "Panceta 12,40 kg", "lines": [], "qr_code": ""}`))
	}))
	defer server.Close()

	svc := &visionService{baseURL: server.URL, client: server.Client(), cache: newAnalysisCache(10)}
	first, err := svc.AnalyzePhoto("foto.jpg", bytes.NewReader([]byte("foto-1")))
	if err != nil {
		t.Fatalf("primera lectura: %v", err)
	}
	if first.Cached {
		t.Fatal("la primera lectura no debería venir del caché")
	}

	second, err := svc.AnalyzePhoto("foto.jpg", bytes.NewReader([]byte("foto-1")))
	if err != nil {
		t.Fatalf("segunda lectura: %v", err)
	}
	if !second.Cached {
		t.Fatal("la misma foto debería venir del caché")
	}
	if got := atomic.LoadInt32(&calls); got != 1 {
		t.Fatalf("el servicio OCR se llamó %d veces, se esperaba 1", got)
	}
	if len(second.Weighings) != len(first.Weighings) {
		t.Fatalf("el caché debe devolver la misma lectura: %+v vs %+v", second.Weighings, first.Weighings)
	}
}

func TestAnalysisCacheEvictsOldest(t *testing.T) {
	cache := newAnalysisCache(2)
	cache.Put("a", PhotoAnalysis{RawText: "a"})
	cache.Put("b", PhotoAnalysis{RawText: "b"})
	cache.Put("c", PhotoAnalysis{RawText: "c"})

	if _, ok := cache.Get("a"); ok {
		t.Fatal("la entrada más antigua debió expulsarse")
	}
	if _, ok := cache.Get("b"); !ok {
		t.Fatal("una entrada reciente debió quedarse")
	}
	if _, ok := cache.Get("c"); !ok {
		t.Fatal("la entrada nueva debió guardarse")
	}
}
