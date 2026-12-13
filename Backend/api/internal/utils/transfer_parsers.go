package utils

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/google/uuid"
)

// EmailTransferParser parsea un formato específico de correo de transferencia
// bancaria (Strategy + Open/Closed: para soportar un correo nuevo se agrega un
// parser sin tocar los existentes).
type EmailTransferParser interface {
	Parse(rawText string) (*domain.BankTransfer, error)
}

// transferParsers va del formato más específico al más genérico.
var transferParsers = []EmailTransferParser{
	bancolombiaBreBParser{},
	nequiEmailParser{},
}

// ParseTransferEmail intenta cada parser conocido y devuelve la primera
// transferencia que reconoce. Si ninguno aplica, devuelve error claro.
func ParseTransferEmail(rawText string) (*domain.BankTransfer, error) {
	for _, parser := range transferParsers {
		if transfer, err := parser.Parse(rawText); err == nil {
			return transfer, nil
		}
	}
	return nil, fmt.Errorf("ningún parser reconoció el correo como transferencia bancaria")
}

// ---------------------------------------------------------------------------
// Parser 1: Bancolombia "Alertas y Notificaciones" (Bre-B)
//
// Ejemplo real del correo:
//   Bancolombia: BARRIL DEL LOCO, recibiste un pago de WILLIAM ALEXANDER
//   HERNANDEZ PARRADO por $10.00 en tu cuenta *8753 conectado a la llave
//   @barrildelloco el 13/12/2026 a las 01:55.
// ---------------------------------------------------------------------------

// bancolombiaRegex captura remitente, monto, fecha y hora sobre el texto ya
// limpio. La cuenta "*xxxx" y la llave "@xxx" solo se usan como anclas de la
// frase (no se guardan: quedan en raw_text).
var bancolombiaRegex = regexp.MustCompile(`(?i)bancolombia:\s*(?:.+?),\s*recibiste un pago de\s+(.+?)\s+por\s+\$\s*([\d\.,]+)\s+en tu cuenta\s+\*?\d+\s+conectado a la llave\s+@?\S+\s+el\s+(\d{1,2}/\d{1,2}/\d{2,4}|\d{1,2}\s+de\s+\w+\s+de\s+\d{4})\s+a\s+las\s+(\d{1,2}:\d{2}(?:\s*(?:a\.?m\.?|p\.?m\.?))?)`)

type bancolombiaBreBParser struct{}

func (bancolombiaBreBParser) Parse(rawText string) (*domain.BankTransfer, error) {
	clean := cleanEmailText(rawText)
	matches := bancolombiaRegex.FindStringSubmatch(clean)
	if len(matches) < 5 {
		return nil, fmt.Errorf("formato de correo Bancolombia no reconocido")
	}

	amount, err := parseAmountEsCO(matches[2])
	if err != nil {
		return nil, fmt.Errorf("monto inválido en correo Bancolombia: %w", err)
	}

	transfer := &domain.BankTransfer{
		ID:        uuid.New().String(),
		Sender:    strings.TrimSpace(matches[1]),
		Amount:    amount,
		BankName:  "Bancolombia",
		IsUsed:    false,
		Timestamp: time.Now().In(colombiaZone()), // fallback
		RawText:   rawText,
	}

	if timestamp, err := parseDateTimeEsCO(matches[3], matches[4]); err == nil {
		transfer.Timestamp = timestamp
	}
	return transfer, nil
}

// ---------------------------------------------------------------------------
// Parser 2: formato histórico Nequi ("Recibiste $X de ... el ... desde el
// banco ..."). Delega en ParseNequiEmail para no duplicar lógica.
// ---------------------------------------------------------------------------

type nequiEmailParser struct{}

func (nequiEmailParser) Parse(rawText string) (*domain.BankTransfer, error) {
	return ParseNequiEmail(rawText)
}

// ---------------------------------------------------------------------------
// Helpers compartidos
// ---------------------------------------------------------------------------

// cleanEmailText quita HTML, entidades y espacios repetidos para que las
// regex no se rompan por saltos de línea o etiquetas.
func cleanEmailText(rawText string) string {
	htmlRe := regexp.MustCompile(`<[^>]*>`)
	spaceRe := regexp.MustCompile(`\s+`)

	clean := strings.ReplaceAll(rawText, "\n", " ")
	clean = strings.ReplaceAll(clean, "\r", " ")
	clean = htmlRe.ReplaceAllString(clean, " ")
	// Entidades HTML comunes (escritas con \x26 = "&" para evitar confusiones).
	clean = strings.ReplaceAll(clean, "\x26nbsp;", " ")
	clean = strings.ReplaceAll(clean, "\x26#39;", "'")
	clean = strings.ReplaceAll(clean, "\x26quot;", "\"")
	clean = strings.ReplaceAll(clean, "\x26amp;", "&")
	// Espacio duro y comillas tipograficas -> equivalentes simples.
	clean = normalizeSpaceLike(clean)
	clean = strings.ReplaceAll(clean, "\u2019", "'")
	clean = strings.ReplaceAll(clean, "\u2018", "'")
	clean = strings.ReplaceAll(clean, "\u201c", "\"")
	clean = strings.ReplaceAll(clean, "\u201d", "\"")
	clean = spaceRe.ReplaceAllString(clean, " ")
	return strings.TrimSpace(clean)
}

// parseAmountEsCO interpreta montos con separadores es-CO o estilo US:
//   - "30.000" / "30,000" / "1.234.567" / "1,234,567": si tras el separador
//     vienen grupos de 3 dígitos, son miles (30000, 1234567).
//   - "30.00" / "30,00" / "30,5": el último grupo no tiene 3 dígitos, así que
//     ese separador es decimal (30.00, 30.5).
//   - Si hay puntos y comas, el separador más a la derecha es el decimal
//     ("1.234,56" y "1,234.56" dan 1234.56).
//   - Un separador colgante al final ("30.000.") se ignora.
func parseAmountEsCO(raw string) (float64, error) {
	s := strings.TrimSpace(raw)
	s = strings.ReplaceAll(s, "$", "")
	s = strings.ReplaceAll(s, " ", "")
	s = strings.TrimRight(s, ".,")
	if s == "" {
		return 0, fmt.Errorf("monto vacío")
	}

	lastDot := strings.LastIndex(s, ".")
	lastComma := strings.LastIndex(s, ",")

	switch {
	case lastDot >= 0 && lastComma >= 0:
		// Mezcla de separadores: el más a la derecha es el decimal.
		if lastComma > lastDot {
			// es-CO: "1.234,56" -> 1234.56
			s = strings.ReplaceAll(s, ".", "")
			s = strings.Replace(s, ",", ".", 1)
			s = strings.ReplaceAll(s, ",", "")
		} else {
			// Estilo US: "1,234.56" -> 1234.56
			s = strings.ReplaceAll(s, ",", "")
			idx := strings.LastIndex(s, ".")
			s = strings.ReplaceAll(s[:idx], ".", "") + "." + s[idx+1:]
		}
	case lastComma >= 0:
		// Solo comas: "30,000" es 30 mil; "30,00" y "30,5" son decimales.
		if isThousandSeparated(s, ',') {
			s = strings.ReplaceAll(s, ",", "")
		} else {
			idx := strings.LastIndex(s, ",")
			s = strings.ReplaceAll(s[:idx], ",", "") + "." + s[idx+1:]
		}
	case lastDot >= 0:
		// Solo puntos: "30.000" es 30 mil; "30.00" es decimal.
		if isThousandSeparated(s, '.') {
			s = strings.ReplaceAll(s, ".", "")
		} else {
			idx := strings.LastIndex(s, ".")
			s = strings.ReplaceAll(s[:idx], ".", "") + "." + s[idx+1:]
		}
	}

	value, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, fmt.Errorf("no se pudo convertir el monto %q: %w", raw, err)
	}
	return value, nil
}

// isThousandSeparated indica si el separador actúa como miles: todos los grupos
// posteriores tienen exactamente 3 dígitos ("30.000", "1,234,567").
func isThousandSeparated(s string, sep byte) bool {
	parts := strings.Split(s, string(sep))
	if len(parts) < 2 || parts[0] == "" || !allDigits(parts[0]) {
		return false
	}
	for _, p := range parts[1:] {
		if len(p) != 3 || !allDigits(p) {
			return false
		}
	}
	return true
}

// Espacios duros habituales en correos bancarios (NBSP, NBSP fino, espacio fino).
var spaceLikeReplacer = strings.NewReplacer("\u00a0", " ", "\u202f", " ", "\u2009", " ")

// digitGroupRe une grupos de dígitos separados por un solo espacio ("30 000").
var digitGroupRe = regexp.MustCompile(`(\d) (\d{3})`)

// normalizeSpaceLike unifica los espacios duros (NBSP, NBSP fino, espacio fino)
// en espacio normal y une grupos de dígitos separados por un solo espacio
// ("30 000" -> "30000"), para que las regex de monto no se rompan con los
// separadores que usan los correos bancarios.
func normalizeSpaceLike(s string) string {
	s = spaceLikeReplacer.Replace(s)
	for digitGroupRe.MatchString(s) {
		s = digitGroupRe.ReplaceAllString(s, "$1$2")
	}
	return s
}

func allDigits(s string) bool {
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return len(s) > 0
}

// parseDateTimeEsCO combina fecha ("13/12/2026" o "26 de junio de 2026") y
// hora ("01:55" o "10:46 p.m") en una hora de Colombia (UTC-5).
func parseDateTimeEsCO(datePart, timePart string) (time.Time, error) {
	datePart = strings.ToLower(strings.TrimSpace(datePart))
	timePart = strings.ToLower(strings.TrimSpace(timePart))

	var day, year int
	var month time.Month

	if strings.Contains(datePart, "/") {
		parts := strings.Split(datePart, "/")
		if len(parts) < 3 {
			return time.Time{}, fmt.Errorf("fecha incompleta: %q", datePart)
		}
		day, _ = strconv.Atoi(parts[0])
		m, _ := strconv.Atoi(parts[1])
		month = time.Month(m)
		year, _ = strconv.Atoi(parts[2])
		if year < 100 {
			year += 2000
		}
	} else {
		var monthStr string
		if _, err := fmt.Sscanf(datePart, "%d de %s de %d", &day, &monthStr, &year); err != nil {
			return time.Time{}, fmt.Errorf("fecha no reconocida: %q", datePart)
		}
		monthMap := map[string]time.Month{
			"enero": time.January, "febrero": time.February, "marzo": time.March,
			"abril": time.April, "mayo": time.May, "junio": time.June,
			"julio": time.July, "agosto": time.August, "septiembre": time.September,
			"octubre": time.October, "noviembre": time.November, "diciembre": time.December,
		}
		month = monthMap[monthStr]
	}

	if day == 0 || month == 0 || year == 0 {
		return time.Time{}, fmt.Errorf("fecha no reconocida: %q", datePart)
	}

	timeRe := regexp.MustCompile(`(\d{1,2}):(\d{2})\s*([apm\. ]*)`)
	tm := timeRe.FindStringSubmatch(timePart)
	if len(tm) != 4 {
		return time.Time{}, fmt.Errorf("hora no reconocida: %q", timePart)
	}
	hour, _ := strconv.Atoi(tm[1])
	minute, _ := strconv.Atoi(tm[2])
	ampm := strings.ToLower(strings.ReplaceAll(tm[3], ".", ""))
	ampm = strings.ReplaceAll(ampm, " ", "")

	if strings.Contains(ampm, "pm") || strings.Contains(ampm, "p") {
		if hour < 12 {
			hour += 12
		}
	} else if strings.Contains(ampm, "am") || strings.Contains(ampm, "a") {
		if hour == 12 {
			hour = 0
		}
	}

	return time.Date(year, month, day, hour, minute, 0, 0, colombiaZone()), nil
}

// colombiaZone es la zona horaria fija de Colombia (UTC-5) que usan los
// correos del banco.
func colombiaZone() *time.Location {
	return time.FixedZone("UTC-5", -5*3600)
}
