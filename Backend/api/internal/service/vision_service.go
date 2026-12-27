package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

var ErrInvalidPhoto = errors.New("imagen inválida")

// PhotoWeighing es un pesaje detectado automáticamente en una foto
// (ticket de báscula, planilla marcada, etiqueta de bolsa...).
type PhotoWeighing struct {
	WeightKg   float64 `json:"weight_kg"`
	Label      string  `json:"label"`
	ItemName   string  `json:"item_name,omitempty"`
	Confidence float64 `json:"confidence,omitempty"`
}

// PhotoAnalysis es el resultado de la lectura de una foto.
type PhotoAnalysis struct {
	RawText         string          `json:"raw_text"`
	ReceptionFolio  string          `json:"reception_folio,omitempty"`
	ReceptionID     string          `json:"reception_id,omitempty"`
	Weighings       []PhotoWeighing `json:"weighings"`
	TotalKg         float64         `json:"total_kg"`
	VisionModelUsed bool            `json:"vision_model_used,omitempty"`
	// Engine indica qué motor leyó la foto: el modelo de la API
	// ("gemini-2.5-flash-lite", "deepseek-flash"...), "ollama-local" (modelo
	// visual local) o "ocr-local" (RapidOCR).
	Engine string `json:"engine,omitempty"`
	// Fallback marca que se usó el motor local porque la API de visión falló
	// (modo auto). FallbackReason trae el motivo, para avisar al usuario.
	Fallback       bool   `json:"fallback,omitempty"`
	FallbackReason string `json:"fallback_reason,omitempty"`
	// Cached marca las lecturas repetidas: la misma foto no se paga dos veces.
	Cached bool `json:"cached,omitempty"`
	// Campos del formato leídos de la foto: proveedor, temperatura y el
	// nombre de quien firma/recibe (aunque sea manuscrito).
	SupplierName   string   `json:"supplier_name,omitempty"`
	TemperatureC   *float64 `json:"temperature_c,omitempty"`
	ReceivedByName string   `json:"received_by_name,omitempty"`
}

// VisionService lee fotos con el modelo de visión LOCAL (microservicio OCR).
// Sin API keys ni pagos: el contenedor "ocr" corre en el propio servidor.
type VisionService interface {
	AnalyzePhoto(filename string, content io.Reader) (*PhotoAnalysis, error)
}

type visionService struct {
	baseURL  string
	client   *http.Client
	settings SettingService
	cache    *analysisCache
}

// Valores por defecto de la cadena de visión: Gemini vía su endpoint
// compatible con OpenAI (se puede cambiar a DeepSeek, Qwen-VL, Groq...).
// gemini-3.5-flash-lite es el modelo actual barato para análisis de
// documentos/fotos (gemini-2.5-flash-lite sigue disponible por si acaso).
const (
	defaultVisionProvider = "auto"
	defaultVisionBaseURL  = "https://generativelanguage.googleapis.com/v1beta/openai"
	defaultVisionModel    = "gemini-3.5-flash-lite"
)

type visionConfig struct {
	Mode    string // auto | api | local
	BaseURL string
	Model   string
	APIKey  string
}

// loadConfig resuelve la configuración: settings (BD) -> entorno -> default.
func (s *visionService) loadConfig() visionConfig {
	return visionConfig{
		Mode:    strings.ToLower(strings.TrimSpace(s.resolveSetting("vision_provider", defaultVisionProvider))),
		BaseURL: s.resolveSetting("vision_base_url", defaultVisionBaseURL),
		Model:   s.resolveSetting("vision_model", defaultVisionModel),
		APIKey:  s.resolveSetting("vision_api_key", ""),
	}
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

// visionTimeout es el tope de espera de la lectura (setting
// vision_timeout_seconds / VISION_TIMEOUT_SECONDS, default 45 s).
func (s *visionService) visionTimeout() time.Duration {
	secs, err := strconv.Atoi(s.resolveSetting("vision_timeout_seconds", "45"))
	if err != nil || secs <= 0 || secs > 300 {
		secs = 45
	}
	return time.Duration(secs) * time.Second
}

// NewVisionService crea el servicio de visión. settings puede ser nil (solo
// se leerán las variables de entorno).
func NewVisionService(settings SettingService) VisionService {
	base := strings.TrimSpace(os.Getenv("OCR_SERVICE_URL"))
	if base == "" {
		base = "http://ocr:8090"
	}
	return &visionService{
		baseURL:  strings.TrimRight(base, "/"),
		client:   &http.Client{Timeout: 120 * time.Second},
		settings: settings,
		cache:    newAnalysisCache(100),
	}
}

// AnalyzePhoto envía la imagen al OCR local y extrae los pesos que encuentra.
// AnalyzePhoto lee la foto con la cadena de respaldo:
//  1. API de visión en la nube (Gemini, DeepSeek, Qwen-VL...) si está
//     configurada y el modo no es "local".
//  2. Respaldo: microservicio OCR local (Ollama/Qwen2.5-VL o RapidOCR).
func (s *visionService) AnalyzePhoto(filename string, content io.Reader) (*PhotoAnalysis, error) {
	image, err := io.ReadAll(content)
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer la foto: %w", err)
	}
	if len(image) == 0 {
		return nil, fmt.Errorf("la foto está vacía")
	}

	cfg := s.loadConfig()
	ctx, cancel := context.WithTimeout(context.Background(), s.visionTimeout())
	defer cancel()

	// Caché: la misma foto con la misma configuración no se paga dos veces.
	cacheKey := ""
	if s.cache != nil {
		cacheKey = s.cache.key(image, cfg.Mode+"|"+cfg.BaseURL+"|"+cfg.Model)
		if cached, ok := s.cache.Get(cacheKey); ok {
			cached.Cached = true
			return &cached, nil
		}
	}

	fallbackReason := ""

	// 1) API de visión en la nube.
	if cfg.Mode != "local" && cfg.APIKey != "" {
		provider := newOpenAICompatibleProvider(cfg.BaseURL, cfg.Model, cfg.APIKey)
		analysis, apiErr := provider.Analyze(ctx, image, filename)
		if apiErr == nil {
			analysis.Engine = provider.Name()
			if cacheKey != "" {
				s.cache.Put(cacheKey, *analysis)
			}
			return analysis, nil
		}
		if cfg.Mode == "api" {
			// Modo estricto: sin respaldo local.
			return nil, fmt.Errorf("la API de visión falló: %w", apiErr)
		}
		// Modo auto: se cae al OCR local y se avisa el motivo.
		fallbackReason = apiErr.Error()
	}

	if cfg.Mode == "api" {
		return nil, fmt.Errorf("falta la API key de visión (configura vision_api_key)")
	}

	// 2) Respaldo local: microservicio OCR (Ollama/Qwen2.5-VL o RapidOCR).
	analysis, err := s.analyzeWithOCRService(filename, image)
	if err != nil {
		return nil, err
	}
	if fallbackReason != "" {
		analysis.Fallback = true
		analysis.FallbackReason = fallbackReason
	}
	if cacheKey != "" {
		s.cache.Put(cacheKey, *analysis)
	}
	return analysis, nil
}

// analyzeWithOCRService envía la imagen al microservicio OCR local y arma el
// análisis (pesos por fila/columna, folio y QR).
func (s *visionService) analyzeWithOCRService(filename string, image []byte) (*PhotoAnalysis, error) {
	// Arma el multipart hacia el microservicio OCR.
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		return nil, err
	}
	if _, err := part.Write(image); err != nil {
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
		responseBody, err := io.ReadAll(io.LimitReader(resp.Body, 4096))
		if err != nil {
			return nil, fmt.Errorf("el servicio OCR respondió %d y no se pudo leer el detalle: %w", resp.StatusCode, err)
		}
		var errorPayload struct {
			Detail string `json:"detail"`
		}
		if json.Unmarshal(responseBody, &errorPayload) == nil && strings.TrimSpace(errorPayload.Detail) != "" {
			if resp.StatusCode == http.StatusBadRequest {
				return nil, fmt.Errorf("%w: %s", ErrInvalidPhoto, errorPayload.Detail)
			}
			return nil, fmt.Errorf("el servicio OCR respondió %d: %s", resp.StatusCode, errorPayload.Detail)
		}
		if resp.StatusCode == http.StatusBadRequest {
			return nil, ErrInvalidPhoto
		}
		return nil, fmt.Errorf("el servicio OCR respondió %d", resp.StatusCode)
	}

	var payload struct {
		Text            string          `json:"text"`
		Lines           []ocrLine       `json:"lines"`
		QRCode          string          `json:"qr_code"`
		VisionModelUsed bool            `json:"vision_model_used"`
		VisionWeighings []PhotoWeighing `json:"vision_weighings"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("respuesta OCR inválida: %w", err)
	}

	var analysis *PhotoAnalysis
	if payload.VisionModelUsed {
		ocrAnalysis := extractWeighings(payload.Text, payload.Lines)
		ocrItemsByWeight := make(map[int64][]string)
		for _, weighing := range ocrAnalysis.Weighings {
			if weighing.ItemName == "" {
				continue
			}
			key := int64(math.Round(weighing.WeightKg * 1000))
			ocrItemsByWeight[key] = append(ocrItemsByWeight[key], weighing.ItemName)
		}
		analysis = &PhotoAnalysis{
			RawText:         payload.Text,
			ReceptionFolio:  extractReceptionFolio(payload.Text),
			Weighings:       []PhotoWeighing{},
			VisionModelUsed: true,
		}
		for _, weighing := range payload.VisionWeighings {
			if math.IsNaN(weighing.WeightKg) || math.IsInf(weighing.WeightKg, 0) ||
				weighing.WeightKg <= 0 || weighing.WeightKg > 500 {
				continue
			}
			if strings.TrimSpace(weighing.ItemName) == "" || isWeighingRowLabel(weighing.ItemName) {
				key := int64(math.Round(weighing.WeightKg * 1000))
				if candidates := ocrItemsByWeight[key]; len(candidates) > 0 {
					weighing.ItemName = candidates[0]
					ocrItemsByWeight[key] = candidates[1:]
				} else {
					weighing.ItemName = ""
				}
			}
			analysis.Weighings = append(analysis.Weighings, weighing)
			analysis.TotalKg += weighing.WeightKg
		}
	} else {
		analysis = extractWeighings(payload.Text, payload.Lines)
	}
	analysis.ReceptionID = extractReceptionID(payload.QRCode)
	fillFormFields(analysis, payload.Text)
	if analysis.VisionModelUsed {
		analysis.Engine = "ollama-local"
	} else {
		analysis.Engine = "ocr-local"
	}
	return analysis, nil
}

// ---------------------------------------------------------------------------
// Comparación de motores (Fase 2): la misma foto leída por la API de visión y
// por el OCR local, con latencias, para elegir el motor con datos reales.
// ---------------------------------------------------------------------------

// VisionEngineResult resume la lectura de un motor en la herramienta de
// comparación.
type VisionEngineResult struct {
	Engine    string         `json:"engine"`
	LatencyMS int64          `json:"latency_ms"`
	Analysis  *PhotoAnalysis `json:"analysis,omitempty"`
	Error     string         `json:"error,omitempty"`
}

// VisionComparison trae la misma foto leída por los dos motores.
type VisionComparison struct {
	Cloud VisionEngineResult `json:"cloud"`
	Local VisionEngineResult `json:"local"`
}

// VisionComparator es la comparación de motores. Interfaz aparte (segregación
// de interfaces) para no acoplar a los consumidores de VisionService.
type VisionComparator interface {
	CompareEngines(filename string, content io.Reader) (*VisionComparison, error)
}

// CompareEngines ejecuta la misma foto contra la API de visión y contra el
// OCR local, sin importar el modo configurado. Cada motor puede fallar por
// separado: el error va en su propio resultado.
func (s *visionService) CompareEngines(filename string, content io.Reader) (*VisionComparison, error) {
	image, err := io.ReadAll(content)
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer la foto: %w", err)
	}
	if len(image) == 0 {
		return nil, fmt.Errorf("la foto está vacía")
	}

	cfg := s.loadConfig()
	comparison := &VisionComparison{}

	// Motor 1: API de visión en la nube.
	cloudStart := time.Now()
	if cfg.APIKey != "" {
		ctx, cancel := context.WithTimeout(context.Background(), s.visionTimeout())
		provider := newOpenAICompatibleProvider(cfg.BaseURL, cfg.Model, cfg.APIKey)
		analysis, apiErr := provider.Analyze(ctx, image, filename)
		cancel()
		comparison.Cloud.LatencyMS = time.Since(cloudStart).Milliseconds()
		if apiErr != nil {
			comparison.Cloud.Engine = provider.Name()
			comparison.Cloud.Error = apiErr.Error()
		} else {
			analysis.Engine = provider.Name()
			comparison.Cloud.Engine = provider.Name()
			comparison.Cloud.Analysis = analysis
		}
	} else {
		comparison.Cloud.Error = "sin API key configurada (vision_api_key)"
	}

	// Motor 2: OCR local (Ollama/Qwen2.5-VL o RapidOCR).
	localStart := time.Now()
	analysis, localErr := s.analyzeWithOCRService(filename, image)
	comparison.Local.LatencyMS = time.Since(localStart).Milliseconds()
	if localErr != nil {
		comparison.Local.Engine = "ocr-service"
		comparison.Local.Error = localErr.Error()
	} else {
		comparison.Local.Engine = analysis.Engine
		comparison.Local.Analysis = analysis
	}

	return comparison, nil
}

type ocrLine struct {
	Text  string  `json:"text"`
	Score float64 `json:"score"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
}

type detectedWeighing struct {
	weighing PhotoWeighing
	rowY     float64
	x        float64
	y        float64
}

var bareIntegerLineRegex = regexp.MustCompile(`^\+?\d{1,6}$`)
var productLabelExclusionRegex = regexp.MustCompile(`(?i)(recepci[oó]n|mercanc[ií]a|control|bodega|pesajes?|bolsas?|producto|proveedor|temp|firma|escanea|folio|hoja|total|kg\b|^\s*n[º°.]|^\s*rec\b|^\s*\d)`)
var weighingRowLabelRegex = regexp.MustCompile(`(?i)^\s*(?:pesaje|peso|bolsa)\s*(?:n[.º°o]*\s*)?[#º°.-]?\s*\d+\s*$`)
var lettersRegex = regexp.MustCompile(`\pL`)
var receptionFolioRegex = regexp.MustCompile(`(?i)\bREC[\s-]*(\d{4})[\s-]+(\d+)\b`)

func extractWeighings(text string, lines []ocrLine) *PhotoAnalysis {
	analysis := &PhotoAnalysis{
		RawText:        text,
		ReceptionFolio: extractReceptionFolio(text),
		Weighings:      []PhotoWeighing{},
	}
	if len(lines) == 0 {
		detected := make([]detectedWeighing, 0)
		for _, line := range strings.Split(text, "\n") {
			detected = append(detected, extractLineWeighings(line, false, 0, "")...)
		}
		return finalizePhotoAnalysis(analysis, detected)
	}

	productLabels := make([]ocrLine, 0)
	for _, line := range lines {
		if !hasWeightValue(line.Text) && isProductLabel(line.Text) {
			productLabels = append(productLabels, line)
		}
	}
	productHeaders := findProductHeaderRow(productLabels)

	detected := make([]detectedWeighing, 0)
	for _, line := range lines {
		itemName := ""
		rowY := line.Y
		var productLabel ocrLine
		var matched bool
		if len(productHeaders) > 1 {
			productLabel, matched = nearestProductColumn(line.X, productHeaders)
		} else {
			productLabel, matched = nearestProductLabel(line.Y, productLabels)
		}
		if matched {
			itemName = strings.TrimSpace(productLabel.Text)
			if len(productHeaders) <= 1 {
				rowY = productLabel.Y
			}
		}
		lineWeighings := extractLineWeighings(line.Text, true, line.Score, itemName)
		for i := range lineWeighings {
			lineWeighings[i].rowY = rowY
			lineWeighings[i].x = line.X
			lineWeighings[i].y = line.Y
		}
		detected = append(detected, lineWeighings...)
	}

	return finalizePhotoAnalysis(analysis, detected)
}

func extractReceptionFolio(text string) string {
	match := receptionFolioRegex.FindStringSubmatch(text)
	if len(match) != 3 {
		return ""
	}
	sequence, err := strconv.ParseUint(match[2], 10, 64)
	if err != nil {
		return ""
	}
	return fmt.Sprintf("REC-%s-%06d", match[1], sequence)
}

func extractReceptionID(qrCode string) string {
	parsedURL, err := url.Parse(qrCode)
	if err != nil {
		return ""
	}
	pathSegments := strings.Split(strings.Trim(parsedURL.Path, "/"), "/")
	if len(pathSegments) < 2 || pathSegments[len(pathSegments)-2] != "receptions" {
		return ""
	}
	id, err := uuid.Parse(pathSegments[len(pathSegments)-1])
	if err != nil {
		return ""
	}
	return id.String()
}

// weightRegex detecta pesos típicos de báscula: "12,40 kg", "12.4 kg", "12,40",
// "1000", "20000". Se aceptan hasta 6 dígitos enteros: hay piezas de más de
// 500 kg y no deben descartarse (p. ej. 1000 kg o 20000 kg).
var weightRegex = regexp.MustCompile(`(?i)(\d{1,6}(?:[.,]\d{1,3})?)\s*(kg|kgs|kilos?)?`)

// maxWeighingKg es el tope de cordura para un peso (100 toneladas): descarta
// basura como identificadores, pero deja pasar cualquier pieza real.
const maxWeighingKg = 100000

func hasWeightValue(line string) bool {
	return len(extractLineWeighings(line, true, 0, "")) > 0
}

func isProductLabel(line string) bool {
	line = strings.TrimSpace(line)
	return line != "" && !isWeighingRowLabel(line) &&
		lettersRegex.MatchString(line) && !productLabelExclusionRegex.MatchString(line)
}

func isWeighingRowLabel(line string) bool {
	return weighingRowLabelRegex.MatchString(strings.TrimSpace(line))
}

func findProductHeaderRow(labels []ocrLine) []ocrLine {
	var best []ocrLine
	bestSpread := 0.0
	for _, anchor := range labels {
		row := make([]ocrLine, 0, len(labels))
		minX, maxX := anchor.X, anchor.X
		for _, label := range labels {
			if math.Abs(label.Y-anchor.Y) <= 0.035 {
				row = append(row, label)
				if label.X < minX {
					minX = label.X
				}
				if label.X > maxX {
					maxX = label.X
				}
			}
		}
		spread := maxX - minX
		if len(row) > len(best) || (len(row) == len(best) && spread > bestSpread) {
			best = row
			bestSpread = spread
		}
	}
	if len(best) < 2 || bestSpread < 0.08 {
		return nil
	}
	return best
}

func nearestProductColumn(x float64, headers []ocrLine) (ocrLine, bool) {
	var nearest ocrLine
	bestDistance := math.MaxFloat64
	minimumGap := math.MaxFloat64
	for i, header := range headers {
		distance := math.Abs(header.X - x)
		if distance < bestDistance {
			bestDistance = distance
			nearest = header
		}
		for j := i + 1; j < len(headers); j++ {
			gap := math.Abs(header.X - headers[j].X)
			if gap > 0 && gap < minimumGap {
				minimumGap = gap
			}
		}
	}
	if minimumGap == math.MaxFloat64 || bestDistance > minimumGap/2+0.02 {
		return ocrLine{}, false
	}
	return nearest, true
}

func nearestProductLabel(y float64, labels []ocrLine) (ocrLine, bool) {
	const maxVerticalDistance = 0.035
	var nearest ocrLine
	matched := false
	bestDistance := maxVerticalDistance
	for _, label := range labels {
		distance := label.Y - y
		if distance < 0 {
			distance = -distance
		}
		if distance <= bestDistance {
			bestDistance = distance
			nearest = label
			matched = true
		}
	}
	return nearest, matched
}

func extractLineWeighings(line string, allowBareInteger bool, confidence float64, itemName string) []detectedWeighing {
	matches := weightRegex.FindAllStringSubmatch(line, -1)
	hasExplicitUnit := false
	for _, match := range matches {
		if len(match) > 2 && strings.TrimSpace(match[2]) != "" {
			hasExplicitUnit = true
			break
		}
	}

	out := make([]detectedWeighing, 0, len(matches))
	for _, match := range matches {
		value, err := parseWeight(match[1])
		if err != nil || value <= 0 || value > maxWeighingKg {
			continue
		}
		hasUnit := len(match) > 2 && strings.TrimSpace(match[2]) != ""
		if hasExplicitUnit && !hasUnit {
			continue
		}
		if !hasUnit && !strings.ContainsAny(match[1], ".,") &&
			(!allowBareInteger || !bareIntegerLineRegex.MatchString(strings.TrimSpace(line))) {
			continue
		}
		label := strings.Trim(strings.TrimSpace(weightRegex.ReplaceAllString(line, "")), " +:;,-._")
		out = append(out, detectedWeighing{
			weighing: PhotoWeighing{
				WeightKg:   value,
				Label:      label,
				ItemName:   itemName,
				Confidence: confidence,
			},
		})
	}
	return out
}

func finalizePhotoAnalysis(analysis *PhotoAnalysis, detected []detectedWeighing) *PhotoAnalysis {
	sort.SliceStable(detected, func(i, j int) bool {
		return detected[i].rowY < detected[j].rowY
	})
	for start := 0; start < len(detected); {
		end := start + 1
		for end < len(detected) && detected[end].rowY-detected[start].rowY <= 0.015 {
			end++
		}
		sort.SliceStable(detected[start:end], func(i, j int) bool {
			if detected[start+i].x != detected[start+j].x {
				return detected[start+i].x < detected[start+j].x
			}
			return detected[start+i].y < detected[start+j].y
		})
		start = end
	}
	for _, candidate := range detected {
		analysis.Weighings = append(analysis.Weighings, candidate.weighing)
		analysis.TotalKg += candidate.weighing.WeightKg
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

// Campos del formato impreso en el texto reconocido (Proveedor:, Temp.:,
// Firma quien recibe:...).
var (
	supplierFieldRegex = regexp.MustCompile(`(?i)proveedor\s*:?\s*([^\n·|]{2,60})`)
	tempFieldRegex     = regexp.MustCompile(`(?i)temp(?:eratura)?\.?\s*:?\s*(-?\d{1,2}(?:[.,]\d{1,2})?)`)
	receivedFieldRegex = regexp.MustCompile(`(?i)(?:firma(?:\s+quien\s+recibe)?|recibido\s+por)\s*:?\s*([^\n·|]{2,60})`)
)

// cleanFieldValue limpia rayas/guiones de relleno del formato impreso: un
// campo sin llenar no aporta nada.
func cleanFieldValue(raw string) string {
	s := strings.TrimSpace(raw)
	s = strings.Trim(s, " _.-:;·|")
	s = strings.TrimSpace(s)
	if strings.Trim(s, "_- .") == "" {
		return ""
	}
	return s
}

// fillFormFields completa proveedor, temperatura y firma desde el texto
// reconocido. Solo rellena campos vacíos: si el modelo ya los trajo
// estructurados, esos tienen prioridad.
func fillFormFields(analysis *PhotoAnalysis, text string) {
	if analysis.SupplierName == "" {
		if m := supplierFieldRegex.FindStringSubmatch(text); len(m) == 2 {
			analysis.SupplierName = cleanFieldValue(m[1])
		}
	}
	if analysis.TemperatureC == nil {
		if m := tempFieldRegex.FindStringSubmatch(text); len(m) == 2 {
			if v, err := parseWeight(m[1]); err == nil {
				analysis.TemperatureC = &v
			}
		}
	}
	if analysis.ReceivedByName == "" {
		if m := receivedFieldRegex.FindStringSubmatch(text); len(m) == 2 {
			analysis.ReceivedByName = cleanFieldValue(m[1])
		}
	}
}
