package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// VisionProvider es un motor de lectura de fotos (patrón Strategy): una API
// de visión en la nube (Gemini, DeepSeek, Qwen-VL...) que complementa el
// microservicio OCR local (Ollama/Qwen2.5-VL o RapidOCR) que usa el propio
// visionService como respaldo. Cada implementación devuelve el mismo
// PhotoAnalysis, así la cadena de respaldo cambia de motor sin tocar nada más.
type VisionProvider interface {
	// Name identifica el motor ("gemini-2.5-flash-lite", "deepseek-flash"...).
	Name() string
	Analyze(ctx context.Context, image []byte, filename string) (*PhotoAnalysis, error)
}

// ---------------------------------------------------------------------------
// Proveedor: API de visión compatible con OpenAI.
// Funciona con Gemini (endpoint .../v1beta/openai), DeepSeek, Qwen-VL, Groq u
// OpenRouter: solo cambian vision_base_url + vision_model + vision_api_key.
// ---------------------------------------------------------------------------

// visionPrompt pide extracción estructurada de pesos en JSON estricto.
const visionPrompt = `Eres un extractor de datos para una recepción de mercancía. Analiza la foto (puede ser una pantalla de báscula, un ticket de pesaje, una planilla marcada a mano o una etiqueta) y extrae todos los pesos visibles.

Responde ÚNICAMENTE con un JSON válido, sin texto adicional y sin vallas de código, con exactamente esta forma:
{"weighings":[{"item_name":"producto o corte","label":"descripción corta","weight_kg":12.4}],"supplier_name":"proveedor","temperature_c":4.5,"received_by_name":"nombre de quien firma o recibe","raw_text":"todo el texto legible de la foto"}

Formato de pesajes de la foto (muy importante):
- En las planillas impresas los PRODUCTOS van en las COLUMNAS de una tabla (por ejemplo: COSTILLA, PANCETA, BONDIOLA, FALDA) y cada FILA es un pesaje ("Pesaje 01", "Pesaje 02"...).
- Cada valor pertenece al producto de SU COLUMNA y a la fila de su izquierda: item_name = producto de la columna, label = la fila ("Pesaje 01").
- Las filas "TOTAL (kg)" y "BOLSAS" no son pesajes: nunca las incluyas.
- Los pesos pueden ser números grandes (1000, 20000): inclúyelos tal cual, en kg. No descartes ningún valor por ser grande.

Reglas:
- weight_kg siempre en kilogramos: convierte gramos (g) y libras (lb) a kg.
- Usa punto decimal en los números; no incluyas unidades dentro de weight_kg.
- No inventes pesos: incluye solo números que sean claramente pesos (con "kg", en una pantalla de báscula, en un ticket de pesaje, en la tabla de pesajes o junto a un producto).
- Si un valor no es un peso (precios, fechas, teléfonos, folios), no lo incluyas.
- item_name: el producto/corte más cercano al peso; si no hay, deja la cadena vacía.
- label: la fila o etiqueta del pesaje (por ejemplo "Pesaje 01"); si no hay, deja la cadena vacía.
- supplier_name: el proveedor escrito en el formato ("Proveedor:"); vacío si no aparece.
- temperature_c: la temperatura en °C ("Temp.:"); null si no aparece.
- received_by_name: el nombre escrito junto a "Firma quien recibe" o "Recibido por" (puede estar a mano); vacío si no se lee.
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

// doWithRetry envía la petición con un reintento ante fallos transitorios
// (errores de red o 5xx). Los 4xx son del cliente y no se repiten: reintentar
// una key inválida o un prompt rechazado solo gasta tiempo y dinero.
func (p *openaiCompatibleProvider) doWithRetry(ctx context.Context, requestBody []byte) (*http.Response, error) {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(500 * time.Millisecond):
			}
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL+"/chat/completions", bytes.NewReader(requestBody))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+p.apiKey)

		resp, err := p.client.Do(req)
		if err != nil {
			lastErr = fmt.Errorf("la API de visión no respondió: %w", err)
			continue
		}
		if resp.StatusCode >= 500 {
			// Cuerpo consumido y cerrado antes del reintento.
			_, _ = io.Copy(io.Discard, resp.Body)
			resp.Body.Close()
			lastErr = fmt.Errorf("la API de visión respondió %d", resp.StatusCode)
			continue
		}
		return resp, nil
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("la API de visión no respondió")
	}
	return nil, lastErr
}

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

	resp, err := p.doWithRetry(ctx, body)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, fmt.Errorf("no se pudo leer la respuesta de la API de visión: %w", err)
	}
	// Algunos proveedores (Gemini) envuelven la respuesta en un array JSON:
	// [{"error": {...}}] o [{"choices": [...]}]. Se normaliza antes de leerla.
	raw = firstJSONValue(raw)

	var envelope struct {
		Choices []struct {
			Message json.RawMessage `json:"message"`
		} `json:"choices"`
		Error json.RawMessage `json:"error"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, fmt.Errorf("respuesta de la API de visión inválida: %w%s", err, bodySnippet(raw))
	}
	if len(envelope.Error) > 0 && string(envelope.Error) != "null" {
		return nil, fmt.Errorf("la API de visión respondió %d: %s%s", resp.StatusCode, errorMessage(envelope.Error), authHint(resp.StatusCode))
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("la API de visión respondió %d%s", resp.StatusCode, bodySnippet(raw))
	}
	if len(envelope.Choices) == 0 {
		return nil, fmt.Errorf("la API de visión no devolvió resultados%s", bodySnippet(raw))
	}

	content := messageText(envelope.Choices[0].Message)
	analysis, err := parseVisionJSON(content)
	if err != nil {
		// Último recurso: la heurística de regex sobre el texto del modelo.
		fallback := extractWeighings(content, nil)
		fillFormFields(fallback, content)
		return fallback, nil
	}
	return analysis, nil
}

// firstJSONValue normaliza cuerpos JSON envueltos en array (como los errores
// de Gemini): [{"error":...}] -> {"error":...}. Un array vacío se lee como
// objeto vacío para que el error posterior sea claro.
func firstJSONValue(raw []byte) []byte {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '[' {
		return raw
	}
	var items []json.RawMessage
	if err := json.Unmarshal(trimmed, &items); err != nil {
		return raw
	}
	if len(items) == 0 {
		return []byte("{}")
	}
	return items[0]
}

// errorMessage extrae el mensaje de un campo "error" tolerando sus formas:
// {"message":"..."} / "texto" / lo que sea que devuelva el proveedor.
func errorMessage(raw json.RawMessage) string {
	var obj struct {
		Message string `json:"message"`
		Status  string `json:"status"`
	}
	if err := json.Unmarshal(raw, &obj); err == nil && strings.TrimSpace(obj.Message) != "" {
		if strings.TrimSpace(obj.Status) != "" {
			return obj.Message + " (" + obj.Status + ")"
		}
		return obj.Message
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil && strings.TrimSpace(s) != "" {
		return s
	}
	return strings.TrimSpace(string(raw))
}

// bodySnippet recorta el cuerpo de la respuesta para mostrarlo en errores
// (así un formato desconocido se diagnostica de inmediato).
func bodySnippet(raw []byte) string {
	s := strings.TrimSpace(string(raw))
	if s == "" {
		return ""
	}
	if len(s) > 200 {
		s = s[:200] + "…"
	}
	return " — respuesta: " + s
}

// authHint aclara los errores de autenticación de Gemini: las keys nuevas
// tardan ~1 minuto en activarse y las keys sin restricciones son rechazadas
// (deben estar restringidas a la API de Gemini).
func authHint(status int) string {
	if status == http.StatusUnauthorized || status == http.StatusForbidden {
		return " — si la key es nueva, espera ~1 minuto y reintenta; además la key debe estar restringida a la API de Gemini (AI Studio → API keys → 'Restrict to Gemini API only')"
	}
	return ""
}

// messageText extrae el texto del "message" de un choice: puede venir como
// objeto {content: "..."} o {content: [{text:...}]}, como lista de partes o
// como string directo.
func messageText(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var obj struct {
		Content json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(raw, &obj); err == nil && len(obj.Content) > 0 && string(obj.Content) != "null" {
		return messageContent(obj.Content)
	}
	return messageContent(raw)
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
// {"weighings":[{"item_name":...,"label":...,"weight_kg":...}],"raw_text":...}.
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
			Label      string    `json:"label"`
			ItemName   string    `json:"item_name"`
			WeightKg   flexFloat `json:"weight_kg"`
			Weight     flexFloat `json:"weight"`
			Confidence flexFloat `json:"confidence"`
		} `json:"weighings"`
		SupplierName   string    `json:"supplier_name"`
		TemperatureC   flexFloat `json:"temperature_c"`
		ReceivedByName string    `json:"received_by_name"`
		RawText        string    `json:"raw_text"`
	}
	if err := json.Unmarshal([]byte(s[start:end+1]), &parsed); err != nil {
		return nil, fmt.Errorf("JSON del modelo inválido: %w", err)
	}

	analysis := &PhotoAnalysis{
		RawText:        parsed.RawText,
		ReceptionFolio: extractReceptionFolio(parsed.RawText),
		Weighings:      []PhotoWeighing{},
		SupplierName:   strings.TrimSpace(parsed.SupplierName),
		ReceivedByName: strings.TrimSpace(parsed.ReceivedByName),
	}
	// temperature_c puede venir como número o cadena ("4,5"); 0 = no trajo.
	if parsed.TemperatureC != 0 {
		temp := float64(parsed.TemperatureC)
		analysis.TemperatureC = &temp
	}
	for _, w := range parsed.Weighings {
		value := float64(w.WeightKg)
		if value == 0 {
			value = float64(w.Weight)
		}
		if value <= 0 || value > maxWeighingKg {
			continue
		}
		analysis.Weighings = append(analysis.Weighings, PhotoWeighing{
			WeightKg:   value,
			Label:      strings.TrimSpace(w.Label),
			ItemName:   strings.TrimSpace(w.ItemName),
			Confidence: float64(w.Confidence),
		})
		analysis.TotalKg += value
	}

	if len(analysis.Weighings) == 0 {
		text := parsed.RawText
		if strings.TrimSpace(text) == "" {
			text = content
		}
		fallback := extractWeighings(text, nil)
		fillFormFields(fallback, text)
		return fallback, nil
	}
	// Lo que el modelo no trajo estructurado se completa del texto reconocido.
	fillFormFields(analysis, parsed.RawText)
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
