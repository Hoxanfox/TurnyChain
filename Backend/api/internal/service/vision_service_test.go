package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestExtractWeighingsKeepsRepeatedWeights(t *testing.T) {
	analysis := extractWeighings("Bolsa 1: 5,20 kg\nBolsa 2: 5,20 kg", nil)

	if len(analysis.Weighings) != 2 {
		t.Fatalf("expected 2 weighings, got %d", len(analysis.Weighings))
	}
	if analysis.TotalKg != 10.4 {
		t.Fatalf("expected total 10.4 kg, got %v", analysis.TotalKg)
	}
}

func TestExtractWeighingsPrefersExplicitUnitsPerLine(t *testing.T) {
	analysis := extractWeighings("Folio 123.45; peso 5.20 kg\nBolsa 5.20", nil)

	if len(analysis.Weighings) != 2 {
		t.Fatalf("expected 2 weighings, got %d", len(analysis.Weighings))
	}
	if analysis.TotalKg != 10.4 {
		t.Fatalf("expected total 10.4 kg, got %v", analysis.TotalKg)
	}
}

func TestExtractWeighingsMapsBareOCRDigitsToProductRow(t *testing.T) {
	lines := []ocrLine{
		{Text: "Costilla", Y: 0.26, X: 0.1, Score: 0.95},
		{Text: "+9", Y: 0.264, X: 0.43, Score: 0.59},
		{Text: "8", Y: 0.267, X: 0.34, Score: 0.99},
		{Text: "Panceta", Y: 0.36, X: 0.1, Score: 0.99},
		{Text: "REC-2026-000008", Y: 0.04, X: 0.85, Score: 1},
		{Text: "31/12/0 19:03", Y: 0.07, X: 0.85, Score: 1},
	}
	analysis := extractWeighings("Costilla\n+9\n8\nPanceta\nREC-2026-000008\n31/12/0 19:03", lines)

	if len(analysis.Weighings) != 2 {
		t.Fatalf("expected 2 weighings, got %d: %+v", len(analysis.Weighings), analysis.Weighings)
	}
	if analysis.Weighings[0].WeightKg != 8 || analysis.Weighings[1].WeightKg != 9 {
		t.Fatalf("expected weights ordered left to right, got %+v", analysis.Weighings)
	}
	for _, weighing := range analysis.Weighings {
		if weighing.ItemName != "Costilla" {
			t.Fatalf("expected weights grouped under Costilla, got %+v", weighing)
		}
	}
	if analysis.Weighings[1].Confidence != 0.59 {
		t.Fatalf("expected OCR confidence to be preserved, got %v", analysis.Weighings[1].Confidence)
	}
	if analysis.TotalKg != 17 {
		t.Fatalf("expected total 17 kg, got %v", analysis.TotalKg)
	}
	if analysis.ReceptionFolio != "REC-2026-000008" {
		t.Fatalf("expected reception folio to be extracted, got %q", analysis.ReceptionFolio)
	}
}

func TestExtractWeighingsUsesProductColumnHeadersAndIgnoresWeighingRowLabels(t *testing.T) {
	lines := []ocrLine{
		{Text: "Costilla", X: 0.35, Y: 0.2, Score: 0.98},
		{Text: "Panceta", X: 0.65, Y: 0.2, Score: 0.97},
		{Text: "Pesaje 01", X: 0.1, Y: 0.3, Score: 0.99},
		{Text: "87", X: 0.35, Y: 0.3, Score: 0.93},
		{Text: "20", X: 0.65, Y: 0.3, Score: 0.95},
		{Text: "Pesaje 02", X: 0.1, Y: 0.4, Score: 0.99},
		{Text: "10", X: 0.35, Y: 0.4, Score: 0.91},
		{Text: "11", X: 0.65, Y: 0.4, Score: 0.96},
	}

	analysis := extractWeighings("Costilla\nPanceta\nPesaje 01\n87\n20\nPesaje 02\n10\n11", lines)

	if len(analysis.Weighings) != 4 {
		t.Fatalf("expected 4 weighings, got %d: %+v", len(analysis.Weighings), analysis.Weighings)
	}
	expected := []struct {
		weight float64
		item   string
	}{
		{87, "Costilla"},
		{20, "Panceta"},
		{10, "Costilla"},
		{11, "Panceta"},
	}
	for i, want := range expected {
		if got := analysis.Weighings[i]; got.WeightKg != want.weight || got.ItemName != want.item {
			t.Errorf("weighing %d: expected %v kg for %q, got %+v", i, want.weight, want.item, got)
		}
	}
}

func TestExtractWeighingsMapsReceiptPhotoValuesToFourProductColumns(t *testing.T) {
	lines := []ocrLine{
		{Text: "N./PESAJE", X: 0.12, Y: 0.194},
		{Text: "COSTILLA", X: 0.283, Y: 0.196},
		{Text: "PANCETA", X: 0.479, Y: 0.196},
		{Text: "BONDIOLA", X: 0.674, Y: 0.197},
		{Text: "FALDA", X: 0.869, Y: 0.196},
		{Text: "87", X: 0.245, Y: 0.227},
		{Text: "20", X: 0.455, Y: 0.230},
		{Text: "10", X: 0.662, Y: 0.229},
		{Text: "Pesaje 01", X: 0.12, Y: 0.231},
		{Text: "11", X: 0.26, Y: 0.263},
		{Text: "Pesaje 02", X: 0.12, Y: 0.264},
	}

	analysis := extractWeighings("", lines)
	expected := []struct {
		weight float64
		item   string
	}{
		{87, "COSTILLA"},
		{20, "PANCETA"},
		{10, "BONDIOLA"},
		{11, "COSTILLA"},
	}
	if len(analysis.Weighings) != len(expected) {
		t.Fatalf("expected %d readings from the photo, got %+v", len(expected), analysis.Weighings)
	}
	for i, want := range expected {
		if got := analysis.Weighings[i]; got.WeightKg != want.weight || got.ItemName != want.item {
			t.Errorf("weighing %d: expected %v kg for %q, got %+v", i, want.weight, want.item, got)
		}
	}
}

func TestExtractReceptionFolioNormalizesSequenceAndRejectsOtherText(t *testing.T) {
	if folio := extractReceptionFolio("Formato REC 2025 12"); folio != "REC-2025-000012" {
		t.Fatalf("expected normalized folio, got %q", folio)
	}
	if folio := extractReceptionFolio("Recepción 2025, peso 12.5 kg"); folio != "" {
		t.Fatalf("expected no folio from unrelated digits, got %q", folio)
	}
}

func TestExtractReceptionIDFromQRCodeURL(t *testing.T) {
	const receptionID = "758fb97f-1cb7-4e8e-9ea1-a7e48bcbfb50"
	got := extractReceptionID("https://turnychain.local/receptions/" + receptionID)
	if got != receptionID {
		t.Fatalf("expected reception ID %q, got %q", receptionID, got)
	}
	if got := extractReceptionID("https://turnychain.local/receptions/not-a-uuid"); got != "" {
		t.Fatalf("expected empty ID for invalid QR content, got %q", got)
	}
	if got := extractReceptionID("https://turnychain.local/other/" + receptionID); got != "" {
		t.Fatalf("expected empty ID for an unrelated QR URL, got %q", got)
	}
}

func TestAnalyzePhotoReturnsOCRValidationDetail(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("parse multipart request: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		file, _, err := r.FormFile("file")
		if err != nil {
			t.Errorf("expected multipart field 'file': %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		_ = file.Close()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"detail": "No se pudo abrir la imagen",
		})
	}))
	defer server.Close()

	svc := &visionService{baseURL: server.URL, client: server.Client()}
	_, err := svc.AnalyzePhoto("recepcion.jpg", bytes.NewReader([]byte("not an image")))
	if !errors.Is(err, ErrInvalidPhoto) || !strings.Contains(err.Error(), "No se pudo abrir la imagen") {
		t.Fatalf("expected OCR detail in error, got %v", err)
	}
}

func TestAnalyzePhotoMapsOCRLinesToProductAndKeepsConfidence(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"text": "Costilla\n8\n+9",
			"qr_code": "https://turnychain.local/receptions/758fb97f-1cb7-4e8e-9ea1-a7e48bcbfb50",
			"lines": [
				{"text":"Costilla","score":0.95,"x":0.1,"y":0.26},
				{"text":"+9","score":0.59,"x":0.43,"y":0.264},
				{"text":"8","score":0.99,"x":0.34,"y":0.267}
			]
		}`))
	}))
	defer server.Close()

	svc := &visionService{baseURL: server.URL, client: server.Client()}
	analysis, err := svc.AnalyzePhoto("recepcion.png", bytes.NewReader([]byte("image")))
	if err != nil {
		t.Fatalf("analyze photo: %v", err)
	}

	if len(analysis.Weighings) != 2 {
		t.Fatalf("expected 2 weighings, got %d", len(analysis.Weighings))
	}
	if analysis.Weighings[0].WeightKg != 8 || analysis.Weighings[0].ItemName != "Costilla" {
		t.Fatalf("expected first weighing to map to Costilla, got %+v", analysis.Weighings[0])
	}
	if analysis.Weighings[1].WeightKg != 9 || analysis.Weighings[1].ItemName != "Costilla" ||
		analysis.Weighings[1].Confidence != 0.59 {
		t.Fatalf("expected low-confidence second weighing under Costilla, got %+v", analysis.Weighings[1])
	}
	if analysis.ReceptionID != "758fb97f-1cb7-4e8e-9ea1-a7e48bcbfb50" {
		t.Fatalf("expected reception ID from QR, got %q", analysis.ReceptionID)
	}
}

func TestAnalyzePhotoUsesStructuredVisionModelWeighings(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"text": "Costilla\n8\n+9",
			"vision_model_used": true,
			"vision_weighings": [
				{"weight_kg": 8.25, "item_name": "Costilla", "label": "8,25 kg"},
				{"weight_kg": 9.5, "item_name": "Panceta", "label": "9,50 kg"}
			],
			"lines": [
				{"text":"Costilla","score":0.95,"x":0.1,"y":0.26},
				{"text":"8","score":0.99,"x":0.34,"y":0.267}
			]
		}`))
	}))
	defer server.Close()

	svc := &visionService{baseURL: server.URL, client: server.Client()}
	analysis, err := svc.AnalyzePhoto("recepcion.png", bytes.NewReader([]byte("image")))
	if err != nil {
		t.Fatalf("analyze photo: %v", err)
	}

	if !analysis.VisionModelUsed {
		t.Fatal("expected the vision model source to be reported")
	}
	if len(analysis.Weighings) != 2 || analysis.TotalKg != 17.75 {
		t.Fatalf("expected structured vision weighings totaling 17.75 kg, got %+v", analysis)
	}
	if analysis.Weighings[1].ItemName != "Panceta" {
		t.Fatalf("expected vision model product mapping, got %+v", analysis.Weighings[1])
	}
}

func TestAnalyzePhotoMapsVisionRowLabelsToOCRProductColumns(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"text": "Costilla\nPanceta\nPesaje 01\n87\n20",
			"vision_model_used": true,
			"vision_weighings": [
				{"weight_kg": 87, "item_name": "Pesaje 01", "label": "Pesaje 01"},
				{"weight_kg": 20, "item_name": "Pesaje 01", "label": "Pesaje 01"}
			],
			"lines": [
				{"text":"Costilla","score":0.98,"x":0.35,"y":0.2},
				{"text":"Panceta","score":0.97,"x":0.65,"y":0.2},
				{"text":"Pesaje 01","score":0.99,"x":0.1,"y":0.3},
				{"text":"87","score":0.93,"x":0.35,"y":0.3},
				{"text":"20","score":0.95,"x":0.65,"y":0.3}
			]
		}`))
	}))
	defer server.Close()

	svc := &visionService{baseURL: server.URL, client: server.Client()}
	analysis, err := svc.AnalyzePhoto("recepcion.png", bytes.NewReader([]byte("image")))
	if err != nil {
		t.Fatalf("analyze photo: %v", err)
	}
	if len(analysis.Weighings) != 2 {
		t.Fatalf("expected 2 weighings, got %d: %+v", len(analysis.Weighings), analysis.Weighings)
	}
	if analysis.Weighings[0].ItemName != "Costilla" || analysis.Weighings[1].ItemName != "Panceta" {
		t.Fatalf("expected weights to map to their column headers, got %+v", analysis.Weighings)
	}
}
