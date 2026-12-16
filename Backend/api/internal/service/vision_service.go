package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// PhotoWeighing es un pesaje detectado automáticamente en una foto
// (ticket de báscula, planilla marcada, etiqueta de bolsa...).
type PhotoWeighing struct {
	WeightKg float64 `json:"weight_kg"`
	Label    string  `json:"label"`
}

// PhotoAnalysis es el resultado de la lectura de una foto.
type PhotoAnalysis struct {
	RawText   string           `json:"raw_text"`
	Weighings []PhotoWeighing  `json:"weighings"`
	TotalKg   float64          `json:"total_kg"`
}

// VisionService lee fotos con el modelo de visión LOCAL (microservicio OCR).
// Sin API keys ni pagos: el contenedor "ocr" corre en el propio servidor.
type VisionService interface {
	AnalyzePhoto(filename string, content io.Reader) (*PhotoAnalysis, error)
}

type visionService struct {
	baseURL string
	client  *http.Client
}

func NewVisionService() VisionService {
	base := strings.TrimSpace(os.Getenv("OCR_SERVICE_URL"))
	if base == "" {
		base = "http://ocr:8090"
	}
	return &visionService{
		baseURL: strings.TrimRight(base, "/"),
		client:  &http.Client{Timeout: 60 * time.Second},
	}
}

// AnalyzePhoto envía la imagen al OCR local y extrae los pesos que encuentra.
func (s *visionService) AnalyzePhoto(filename string, content io.Reader) (*PhotoAnalysis, error) {
	// Arma el multipart hacia el microservicio OCR.
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		return nil, err
	}
	if _, err := io.Copy(part, content); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}

	resp, err := s.client.Post(s.baseURL+"/ocr", writer.FormDataContentType(), body)
	if err != nil {
		return nil, fmt.Errorf("servicio OCR no disponible: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("el servicio OCR respondió %d", resp.StatusCode)
	}

	var payload struct {
		Text  string `json:"text"`
		Lines []struct {
			Text string `json:"text"`
		} `json:"lines"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("respuesta OCR inválida: %w", err)
	}

	return extractWeighings(payload.Text), nil
}

// weightRegex detecta pesos típicos de báscula: "12,40 kg", "12.4 kg", "12,40".
var weightRegex = regexp.MustCompile(`(?i)(\d{1,4}(?:[.,]\d{1,3})?)\s*(kg|kgs|kilos?)?`)

// extractWeighings busca los pesos en el texto reconocido y arma un borrador.
// Heurística: primero los números con "kg"; si no hay, los decimales sueltos.
func extractWeighings(text string) *PhotoAnalysis {
	analysis := &PhotoAnalysis{RawText: text, Weighings: []PhotoWeighing{}}

	type candidate struct {
		weight float64
		label  string
	}
	candidates := make([]candidate, 0)

	for _, line := range strings.Split(text, "\n") {
		matches := weightRegex.FindAllStringSubmatch(line, -1)
		for _, m := range matches {
			value, err := parseWeight(m[1])
			if err != nil || value <= 0 || value > 500 {
				continue
			}
			hasUnit := len(m) > 2 && strings.TrimSpace(m[2]) != ""
			// Sin unidad, solo se aceptan números con decimales (pesos de báscula).
			if !hasUnit && !strings.ContainsAny(m[1], ".,") {
				continue
			}
			label := strings.TrimSpace(weightRegex.ReplaceAllString(line, ""))
			candidates = append(candidates, candidate{weight: value, label: label})
		}
	}

	seen := make(map[string]bool)
	for _, c := range candidates {
		key := strconv.FormatFloat(c.weight, 'f', 3, 64)
		if seen[key] {
			continue
		}
		seen[key] = true
		analysis.Weighings = append(analysis.Weighings, PhotoWeighing{WeightKg: c.weight, Label: c.label})
		analysis.TotalKg += c.weight
	}

	return analysis
}

// parseWeight interpreta números es-CO ("12,40" o "12.40" → 12.4).
func parseWeight(raw string) (float64, error) {
	s := strings.TrimSpace(raw)
	if strings.Contains(s, ",") {
		s = strings.ReplaceAll(s, ".", "")
		s = strings.Replace(s, ",", ".", 1)
	}
	return strconv.ParseFloat(s, 64)
}
