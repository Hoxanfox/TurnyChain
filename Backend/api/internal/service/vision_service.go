package service

import (
	"context"
	"fmt"
	"io"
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
	RawText   string          `json:"raw_text"`
	Weighings []PhotoWeighing `json:"weighings"`
	TotalKg   float64         `json:"total_kg"`
	// Engine indica qué motor leyó la foto: el modelo de la API
	// ("gemini-2.5-flash-lite", "deepseek-flash"...) o "ocr-local" cuando se
	// usó el respaldo sin nube.
	Engine string `json:"engine,omitempty"`
}

// VisionService lee fotos de pesaje (báscula, tickets, planillas) con la
// cadena de motores configurada.
type VisionService interface {
	AnalyzePhoto(filename string, content io.Reader) (*PhotoAnalysis, error)
}

// visionService orquesta los proveedores de visión (Strategy) con cadena de
// respaldo: primero la API de visión configurada (Gemini, DeepSeek, Qwen-VL...)
// y, si falla o no hay API key, el OCR local del contenedor "ocr".
//
// Configuración (settings en BD, o variables de entorno como respaldo):
//
//	vision_provider  auto | api | local   (default: auto)
//	vision_base_url  endpoint compatible con OpenAI (default: Gemini)
//	vision_model     nombre del modelo    (default: gemini-2.5-flash-lite)
//	vision_api_key   secreto (cifrado en BD, enmascarado por HTTP)
type visionService struct {
	settings SettingService
	local    VisionProvider
}

// NewVisionService crea el servicio de visión. settings puede ser nil (solo
// se leerán las variables de entorno).
func NewVisionService(settings SettingService) VisionService {
	return &visionService{settings: settings, local: newLocalOCRProvider()}
}

// Valores por defecto: Gemini vía su endpoint compatible con OpenAI.
const (
	defaultVisionProvider = "auto"
	defaultVisionBaseURL  = "https://generativelanguage.googleapis.com/v1beta/openai"
	defaultVisionModel    = "gemini-2.5-flash-lite"
)

type visionConfig struct {
	Mode    string // auto | api | local
	BaseURL string
	Model   string
	APIKey  string
}

// loadConfig resuelve la configuración: settings (BD) → entorno → default.
func (s *visionService) loadConfig() visionConfig {
	cfg := visionConfig{
		Mode:    strings.ToLower(strings.TrimSpace(s.resolveSetting("vision_provider", defaultVisionProvider))),
		BaseURL: s.resolveSetting("vision_base_url", defaultVisionBaseURL),
		Model:   s.resolveSetting("vision_model", defaultVisionModel),
		APIKey:  s.resolveSetting("vision_api_key", ""),
	}
	return cfg
}

// resolveSetting busca primero en settings (los secretos salen descifrados) y
// luego en el entorno (VISION_PROVIDER, VISION_API_KEY...).
func (s *visionService) resolveSetting(key, fallback string) string {
	if s.settings != nil {
		if st, err := s.settings.GetSetting(key); err == nil && st != nil && strings.TrimSpace(st.Value) != "" {
			return strings.TrimSpace(st.Value)
		}
	}
	if v := strings.TrimSpace(os.Getenv(strings.ToUpper(key))); v != "" {
		return v
	}
	return fallback
}

// AnalyzePhoto lee la foto con la cadena de respaldo:
//  1. API de visión configurada (si el modo no es "local" y hay API key).
//  2. Respaldo: OCR local (salvo modo "api", que es estricto).
func (s *visionService) AnalyzePhoto(filename string, content io.Reader) (*PhotoAnalysis, error) {
	image, err := io.ReadAll(content)
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer la foto: %w", err)
	}
	if len(image) == 0 {
		return nil, fmt.Errorf("la foto está vacía")
	}

	cfg := s.loadConfig()
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	// 1) API de visión en la nube.
	if cfg.Mode != "local" && cfg.APIKey != "" {
		provider := newOpenAICompatibleProvider(cfg.BaseURL, cfg.Model, cfg.APIKey)
		analysis, apiErr := provider.Analyze(ctx, image, filename)
		if apiErr == nil {
			analysis.Engine = provider.Name()
			return analysis, nil
		}
		if cfg.Mode == "api" {
			// Modo estricto: sin respaldo local.
			return nil, fmt.Errorf("la API de visión falló: %w", apiErr)
		}
		// Modo auto: se cae al OCR local.
	}

	if cfg.Mode == "api" {
		return nil, fmt.Errorf("falta la API key de visión (configura vision_api_key)")
	}

	// 2) Respaldo: OCR local del contenedor "ocr".
	analysis, err := s.local.Analyze(ctx, image, filename)
	if err != nil {
		return nil, err
	}
	analysis.Engine = s.local.Name()
	return analysis, nil
}

// weightRegex detecta pesos típicos de báscula: "12,40 kg", "12.4 kg", "12,40".
var weightRegex = regexp.MustCompile(`(?i)(\d{1,4}(?:[.,]\d{1,3})?)\s*(kg|kgs|kilos?)?`)

// extractWeighings busca los pesos en el texto reconocido y arma un borrador.
// Heurística: primero los números con "kg"; si no hay, los decimales sueltos.
// Es el fallback de los proveedores (OCR local y respaldo del parser JSON).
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
