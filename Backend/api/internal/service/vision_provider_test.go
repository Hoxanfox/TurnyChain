package service

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Pruebas del parser de la Fase 1: pesos es-CO, JSON del modelo y fallbacks.

func almostEqual(a, b float64) bool {
	diff := a - b
	if diff < 0 {
		diff = -diff
	}
	return diff < 1e-9
}

func TestParseWeight(t *testing.T) {
	cases := []struct {
		raw  string
		want float64
	}{
		{"12,40", 12.4},
		{"12.40", 12.4},
		{"7", 7},
		{"0,5", 0.5},
	}
	for _, c := range cases {
		got, err := parseWeight(c.raw)
		if err != nil {
			t.Fatalf("parseWeight(%q) devolvió error: %v", c.raw, err)
		}
		if !almostEqual(got, c.want) {
			t.Fatalf("parseWeight(%q) = %v, se esperaba %v", c.raw, got, c.want)
		}
	}
}

func TestExtractWeighings(t *testing.T) {
	text := "Carne de cerdo 12,40 kg\nPanceta 13 kg\nPrecio 2500\n"
	analysis := extractWeighings(text, nil)
	if len(analysis.Weighings) != 2 {
		t.Fatalf("se esperaban 2 pesajes, hubo %d (%+v)", len(analysis.Weighings), analysis.Weighings)
	}
	if !almostEqual(analysis.Weighings[0].WeightKg, 12.4) {
		t.Fatalf("peso 0 = %v, se esperaba 12.4", analysis.Weighings[0].WeightKg)
	}
	if !almostEqual(analysis.TotalKg, 25.4) {
		t.Fatalf("total = %v, se esperaba 25.4", analysis.TotalKg)
	}
}

func TestParseVisionJSON(t *testing.T) {
	content := "```json\n{\"weighings\":[{\"label\":\"Panceta\",\"weight_kg\":\"12,4\"}," +
		"{\"label\":\"Costilla\",\"weight_kg\":13}],\"raw_text\":\"Panceta 12,4 kg\"}\n```"
	analysis, err := parseVisionJSON(content)
	if err != nil {
		t.Fatalf("parseVisionJSON devolvió error: %v", err)
	}
	if len(analysis.Weighings) != 2 {
		t.Fatalf("se esperaban 2 pesajes, hubo %d", len(analysis.Weighings))
	}
	if !almostEqual(analysis.Weighings[0].WeightKg, 12.4) {
		t.Fatalf("peso 0 = %v, se esperaba 12.4 (acepta coma decimal como cadena)", analysis.Weighings[0].WeightKg)
	}
	if analysis.Weighings[0].Label != "Panceta" {
		t.Fatalf("label 0 = %q", analysis.Weighings[0].Label)
	}
	if !almostEqual(analysis.TotalKg, 25.4) {
		t.Fatalf("total = %v, se esperaba 25.4", analysis.TotalKg)
	}
}

func TestParseVisionJSONWeightAsStringWithUnit(t *testing.T) {
	content := `{"weighings":[{"label":"Bodiola","weight_kg":"12.4 kg"}],"raw_text":""}`
	analysis, err := parseVisionJSON(content)
	if err != nil {
		t.Fatalf("parseVisionJSON devolvió error: %v", err)
	}
	if len(analysis.Weighings) != 1 || !almostEqual(analysis.Weighings[0].WeightKg, 12.4) {
		t.Fatalf("pesajes = %+v, se esperaba 12.4", analysis.Weighings)
	}
}

func TestParseVisionJSONFallbackRegex(t *testing.T) {
	// Sin pesajes en el JSON: se recupera con la heurística de regex.
	content := `{"weighings":[],"raw_text":"Ticket\nPanceta 12,40 kg"}`
	analysis, err := parseVisionJSON(content)
	if err != nil {
		t.Fatalf("parseVisionJSON devolvió error: %v", err)
	}
	if len(analysis.Weighings) != 1 || !almostEqual(analysis.Weighings[0].WeightKg, 12.4) {
		t.Fatalf("pesajes = %+v, se esperaba el fallback con 12.4", analysis.Weighings)
	}
}

func TestParseVisionJSONInvalid(t *testing.T) {
	if _, err := parseVisionJSON("no soy JSON en absoluto"); err == nil {
		t.Fatal("se esperaba error con contenido sin JSON")
	}
}

func TestParseVisionJSONExtractsFormFields(t *testing.T) {
	content := `{"weighings":[{"weight_kg":12.4}],"supplier_name":"Carnes del Valle","temperature_c":4.5,"received_by_name":"Juan Perez","raw_text":"Proveedor: Carnes del Valle"}`
	analysis, err := parseVisionJSON(content)
	if err != nil {
		t.Fatalf("parseVisionJSON devolvió error: %v", err)
	}
	if analysis.SupplierName != "Carnes del Valle" {
		t.Fatalf("proveedor = %q", analysis.SupplierName)
	}
	if analysis.TemperatureC == nil || *analysis.TemperatureC != 4.5 {
		t.Fatalf("temperatura = %v, se esperaba 4.5", analysis.TemperatureC)
	}
	if analysis.ReceivedByName != "Juan Perez" {
		t.Fatalf("recibido por = %q", analysis.ReceivedByName)
	}
}

func TestFillFormFieldsFromOCRText(t *testing.T) {
	analysis := &PhotoAnalysis{}
	fillFormFields(analysis, "Proveedor: Carnes del Valle\nTemp.: 4,5\nFirma quien recibe: Juan Perez\n")

	if analysis.SupplierName != "Carnes del Valle" {
		t.Fatalf("proveedor = %q", analysis.SupplierName)
	}
	if analysis.TemperatureC == nil || *analysis.TemperatureC != 4.5 {
		t.Fatalf("temperatura = %v, se esperaba 4.5", analysis.TemperatureC)
	}
	if analysis.ReceivedByName != "Juan Perez" {
		t.Fatalf("recibido por = %q", analysis.ReceivedByName)
	}
}

func TestFillFormFieldsIgnoresEmptyBlanks(t *testing.T) {
	analysis := &PhotoAnalysis{}
	fillFormFields(analysis, "Proveedor: ____________________\nTemp.: ______\nFirma quien recibe: ____________\n")

	if analysis.SupplierName != "" || analysis.ReceivedByName != "" {
		t.Fatalf("los campos sin llenar no deben rellenarse: %+v", analysis)
	}
	if analysis.TemperatureC != nil {
		t.Fatalf("la temperatura sin llenar no debe tomarse: %v", *analysis.TemperatureC)
	}
}

// Los pesos grandes (1000, 20000 kg) son válidos: no deben descartarse por el
// tope viejo de 500 kg ni por la cantidad de dígitos.
func TestExtractWeighingsKeepsLargeWeightsInTable(t *testing.T) {
	lines := []ocrLine{
		{Text: "COSTILLA", X: 0.35, Y: 0.2},
		{Text: "BONDIOLA", X: 0.65, Y: 0.2},
		{Text: "Pesaje 01", X: 0.1, Y: 0.3},
		{Text: "1000", X: 0.35, Y: 0.3},
		{Text: "20000", X: 0.65, Y: 0.3},
	}
	analysis := extractWeighings("", lines)

	if len(analysis.Weighings) != 2 {
		t.Fatalf("se esperaban 2 pesajes, hubo %d: %+v", len(analysis.Weighings), analysis.Weighings)
	}
	if analysis.Weighings[0].WeightKg != 1000 || analysis.Weighings[0].ItemName != "COSTILLA" {
		t.Fatalf("pesaje 0 = %+v, se esperaba 1000 kg de COSTILLA", analysis.Weighings[0])
	}
	if analysis.Weighings[1].WeightKg != 20000 || analysis.Weighings[1].ItemName != "BONDIOLA" {
		t.Fatalf("pesaje 1 = %+v, se esperaba 20000 kg de BONDIOLA", analysis.Weighings[1])
	}
	if analysis.TotalKg != 21000 {
		t.Fatalf("total = %v, se esperaba 21000", analysis.TotalKg)
	}
}

func TestParseVisionJSONKeepsLargeWeights(t *testing.T) {
	content := `{"weighings":[{"item_name":"COSTILLA","weight_kg":1000},{"item_name":"BONDIOLA","weight_kg":20000}],"raw_text":""}`
	analysis, err := parseVisionJSON(content)
	if err != nil {
		t.Fatalf("parseVisionJSON devolvió error: %v", err)
	}
	if len(analysis.Weighings) != 2 || analysis.Weighings[0].WeightKg != 1000 || analysis.Weighings[1].WeightKg != 20000 {
		t.Fatalf("pesajes = %+v, se esperaban 1000 y 20000", analysis.Weighings)
	}
	if analysis.TotalKg != 21000 {
		t.Fatalf("total = %v, se esperaba 21000", analysis.TotalKg)
	}
}

func TestMessageContent(t *testing.T) {
	if got := messageContent([]byte(`"hola"`)); got != "hola" {
		t.Fatalf("string content = %q", got)
	}
	if got := messageContent([]byte(`[{"type":"text","text":"linea1"},{"text":"linea2"}]`)); got != "linea1\nlinea2\n" {
		t.Fatalf("bloques content = %q", got)
	}
}

// Gemini envuelve los errores en un array JSON ([{"error": {...}}]): el parser
// debe leerlo y devolver el mensaje real del proveedor.
func TestOpenAIProviderHandlesGeminiArrayError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=UTF-8")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`[{"error": {"code": 400, "message": "Please pass a valid API key", "status": "INVALID_ARGUMENT"}}]`))
	}))
	defer server.Close()

	provider := newOpenAICompatibleProvider(server.URL, "gemini-2.5-flash-lite", "key-mala")
	_, err := provider.Analyze(context.Background(), []byte("imagen"), "foto.jpg")
	if err == nil {
		t.Fatal("se esperaba error con la respuesta de Gemini")
	}
	if !strings.Contains(err.Error(), "Please pass a valid API key") {
		t.Fatalf("el error debe traer el mensaje del proveedor, llegó: %v", err)
	}
}

// Las respuestas exitosas también pueden venir envueltas en array y con el
// contenido como lista de partes.
func TestOpenAIProviderHandlesArrayResponseWithPartsContent(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=UTF-8")
		_, _ = w.Write([]byte(`[{"choices":[{"message":{"role":"assistant","content":[{"type":"text","text":"{\"weighings\":[{\"weight_kg\":7.25}],\"raw_text\":\"7,25 kg\"}"}]}}]}]`))
	}))
	defer server.Close()

	provider := newOpenAICompatibleProvider(server.URL, "modelo-test", "key-test")
	analysis, err := provider.Analyze(context.Background(), []byte("imagen"), "foto.jpg")
	if err != nil {
		t.Fatalf("analyze: %v", err)
	}
	if len(analysis.Weighings) != 1 || analysis.Weighings[0].WeightKg != 7.25 {
		t.Fatalf("pesajes = %+v, se esperaba 7.25 kg", analysis.Weighings)
	}
}

func TestAnalyzePhotoWithoutAPIKeyUsesLocalWithoutFallbackMark(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"text": "Panceta 12,40 kg", "lines": [], "qr_code": ""}`))
	}))
	defer server.Close()

	svc := &visionService{baseURL: server.URL, client: server.Client()}
	analysis, err := svc.AnalyzePhoto("foto.jpg", bytes.NewReader([]byte("image")))
	if err != nil {
		t.Fatalf("analyze photo: %v", err)
	}
	if analysis.Engine != "ocr-local" {
		t.Fatalf("engine = %q, se esperaba ocr-local", analysis.Engine)
	}
	// Sin API key no hay "respaldo": el local es la elección, no una caída.
	if analysis.Fallback {
		t.Fatalf("no se esperaba marca de fallback: %+v", analysis)
	}
}
