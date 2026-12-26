package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"os"
	"strings"
	"time"
)

// VisionProvider es un motor de lectura de fotos (patrón Strategy): una API
// de visión en la nube (Gemini, DeepSeek, Qwen-VL...) o el contenedor OCR
// local. Todas las implementaciones devuelven el mismo PhotoAnalysis, así la
// cadena de respaldo puede cambiar de motor sin tocar el resto del sistema.
type VisionProvider interface {
	// Name identifica el motor ("gemini-2.5-flash-lite", "ocr-local"...).
	Name() string
	Analyze(ctx context.Context, image []byte, filename string) (*PhotoAnalysis, error)
}

// ---------------------------------------------------------------------------
// Proveedor 1: OCR local (contenedor "ocr", RapidOCR sobre CPU).
// Respaldo sin costo ni internet: siempre disponible.
// ---------------------------------------------------------------------------

type localOCRProvider struct {
	baseURL string
	client  *http.Client
}

func newLocalOCRProvider() *localOCRProvider {
	base := strings.TrimSpace(os.Getenv("OCR_SERVICE_URL"))
	if base == "" {
		base = "http://ocr:8090"
	}
	return &localOCRProvider{
		baseURL: strings.TrimRight(base, "/"),
		client:  &http.Client{Timeout: 60 * time.Second},
	}
}

func (p *localOCRProvider) Name() string { return "ocr-local" }

func (p *localOCRProvider) Analyze(ctx context.Context, image []byte, filename string) (*PhotoAnalysis, error) {
	// Multipart hacia el microservicio OCR.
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

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/ocr", body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("servicio OCR no disponible: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("el servicio OCR respondió %d", resp.StatusCode)
	}

	var payload struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("respuesta OCR inválida: %w", err)
	}
	return extractWeighings(payload.Text), nil
}

// ---------------------------------------------------------------------------
// Proveedor 2: API de visión compatible con OpenAI.
// Funciona con Gemini (endpoint .../v1beta/openai), DeepSeek, Qwen-VL, Groq u
// OpenRouter: solo cambian vision_base_url + vision_model + vision_api_key.
// ---------------------------------------------------------------------------

// visionPrompt pide extracción estructurada de pesos en JSON estricto.
const visionPrompt = `Eres un extractor de datos para una recepción de mercancía. Analiza la foto (puede ser una pantalla de báscula, un ticket de pesaje, una planilla marcada a mano o una etiqueta) y extrae todos los pesos visibles.

Responde ÚNICAMENTE con un JSON válido, sin texto adicional y sin vallas de código, con exactamente esta forma:
{"weighings":[{"label":"descripción corta del producto o corte","weight_kg":12.4}],"raw_text":"todo el texto legible de la foto"}

Reglas:
- weight_kg siempre en kilogramos: convierte gramos (g) y libras (lb) a kg.
- Usa punto decimal en los números; no incluyas unidades dentro de weight_kg.
- No inventes pesos: incluye solo números que sean claramente pesos (con "kg", en una pantalla de báscula, en un ticket de pesaje o junto a un producto).
- Si un valor no es un peso (precios, fechas, teléfonos), no lo incluyas.
- label: el producto/corte más cercano al peso; si no hay, deja la cadena vacía.
- raw_text: transcribe todo el texto legible respetando los saltos de línea.`

type openaiCompatibleProvider struct {
	baseURL string // .../v1 o .../v1beta/openai
	model   string
	apiKey  string
	client  *http.Client
}

func newOpenAICompatibleProvider(baseURL, model, apiKey string) *openaiCompatibleProvider {
	return &openaiCompatibleProvider{
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		model:   strings.TrimSpace(model),
		apiKey:  strings.TrimSpace(apiKey),
		client:  &http.Client{Timeout: 40 * time.Second},
	}
}

func (p *openaiCompatibleProvider) Name() string { return p.model }

func (p *openaiCompatibleProvider) Analyze(ctx context.Context, image []byte, filename string) (*PhotoAnalysis, error) {
	if p.baseURL == "" || p.model == "" || p.apiKey == "" {
		return nil, fmt.Errorf("API de visión incompleta (falta base_url, model o api key)")
	}

	mime := http.DetectContentType(image)
	if !strings.HasPrefix(mime, "image/") {
		mime = "image/jpeg"
	}

	payload := map[string]interface{}{
		"model":      p.model,
		"max_tokens": 1200,
		"messages": []map[string]interface{}{
			{
				"role": "user",
				"content": []map[string]interface{}{
					{"type": "text", "text": visionPrompt},
					{"type": "image_url", "image_url": map[string]string{
						"url": fmt.Sprintf("data:%s;base64,%s", mime, base64.StdEncoding.EncodeToString(image)),
					}},
				},
			},
		},
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.apiKey)

	resp, err := p.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("la API de visión no respondió: %w", err)
	}
	defer resp.Body.Close()

	var parsed struct {
		Choices []struct {
			Message struct {
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, fmt.Errorf("respuesta de la API de visión inválida: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		detail := ""
		if parsed.Error != nil {
			detail = ": " + parsed.Error.Message
		}
		return nil, fmt.Errorf("la API de visión respondió %d%s", resp.StatusCode, detail)
	}
	if len(parsed.Choices) == 0 {
		return nil, fmt.Errorf("la API de visión no devolvió resultados")
	}

	content := messageContent(parsed.Choices[0].Message.Content)
	analysis, err := parseVisionJSON(content)
	if err != nil {
		// Último recurso: la heurística de regex sobre el texto del modelo.
		return extractWeighings(content), nil
	}
	return analysis, nil
}

// messageContent acepta content como string o como lista de bloques de texto
// (algunos proveedores devuelven [{type:"text", text:...}]).
func messageContent(raw json.RawMessage) string {
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	var parts []struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(raw, &parts); err == nil {
		var b strings.Builder
		for _, p := range parts {
			b.WriteString(p.Text)
			b.WriteString("\n")
		}
		return b.String()
	}
	return strings.TrimSpace(string(raw))
}

// parseVisionJSON interpreta la respuesta del modelo:
// {"weighings":[{"label":...,"weight_kg":...}],"raw_text":...}.
// Tolera vallas de código, comas decimales y pesos como cadena; si no logra
// pesajes en JSON, aplica la heurística de regex sobre el texto.
func parseVisionJSON(content string) (*PhotoAnalysis, error) {
	s := strings.TrimSpace(content)
	s = strings.TrimPrefix(s, "```json")
	s = strings.TrimPrefix(s, "```")
	s = strings.TrimSuffix(s, "```")
	s = strings.TrimSpace(s)

	start := strings.Index(s, "{")
	end := strings.LastIndex(s, "}")
	if start < 0 || end <= start {
		return nil, fmt.Errorf("la respuesta del modelo no contiene JSON")
	}

	var parsed struct {
		Weighings []struct {
			Label    string    `json:"label"`
			WeightKg flexFloat `json:"weight_kg"`
			Weight   flexFloat `json:"weight"`
		} `json:"weighings"`
		RawText string `json:"raw_text"`
	}
	if err := json.Unmarshal([]byte(s[start:end+1]), &parsed); err != nil {
		return nil, fmt.Errorf("JSON del modelo inválido: %w", err)
	}

	analysis := &PhotoAnalysis{RawText: parsed.RawText, Weighings: []PhotoWeighing{}}
	for _, w := range parsed.Weighings {
		value := float64(w.WeightKg)
		if value == 0 {
			value = float64(w.Weight)
		}
		if value <= 0 || value > 500 {
			continue
		}
		analysis.Weighings = append(analysis.Weighings, PhotoWeighing{
			WeightKg: value,
			Label:    strings.TrimSpace(w.Label),
		})
		analysis.TotalKg += value
	}

	if len(analysis.Weighings) == 0 {
		text := parsed.RawText
		if strings.TrimSpace(text) == "" {
			text = content
		}
		return extractWeighings(text), nil
	}
	return analysis, nil
}

// flexFloat acepta números JSON o cadenas ("12,4" / "12.4 kg") de los modelos.
type flexFloat float64

func (f *flexFloat) UnmarshalJSON(b []byte) error {
	s := strings.TrimSpace(string(b))
	if s == "null" || s == `""` {
		*f = 0
		return nil
	}
	s = strings.Trim(s, `"`)
	s = strings.TrimSpace(s)
	s = strings.TrimSpace(strings.TrimSuffix(strings.ToLower(s), "kg"))
	s = strings.TrimSpace(strings.TrimSuffix(s, "kilos"))
	value, err := parseWeight(s)
	if err != nil {
		// Tolerante: un valor ilegible no descarta la respuesta completa.
		*f = 0
		return nil
	}
	*f = flexFloat(value)
	return nil
}
