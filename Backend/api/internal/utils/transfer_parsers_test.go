package utils

import (
	"testing"
	"time"
)

// Texto literal del correo real "Alertas y Notificaciones" de Bancolombia
// (Bre-B), capturado el 13/12/2026.
const bancolombiaEmailSample = `
Listo! Todo salio bien con tus movimientos

Bancolombia: BARRIL DEL LOCO, recibiste un pago de WILLIAM ALEXANDER HERNANDEZ PARRADO por $10.00 en tu cuenta *8753 conectado a la llave @barrildelloco el 13/12/2026 a las 01:55. Con llaves esde una y gratis. Dudas al 018000912345.

La seguridad la logramos entre todos.
Tu equipo Bancolombia.
`

// Formato histórico de Nequi.
const nequiEmailSample = `
Recibiste $ 25.000 de Juan Perez el 26 de junio de 2026 a las 10:46 p.m desde el banco Bancolombia.
`

func TestParseTransferEmailBancolombia(t *testing.T) {
	transfer, err := ParseTransferEmail(bancolombiaEmailSample)
	if err != nil {
		t.Fatalf("esperaba parsear el correo Bancolombia, obtuve error: %v", err)
	}

	if transfer.Sender != "WILLIAM ALEXANDER HERNANDEZ PARRADO" {
		t.Errorf("remitente incorrecto: %q", transfer.Sender)
	}
	if transfer.Amount != 10.0 {
		t.Errorf("monto incorrecto: %v (esperado 10)", transfer.Amount)
	}
	if transfer.BankName != "Bancolombia" {
		t.Errorf("banco incorrecto: %q", transfer.BankName)
	}

	// 13/12/2026 01:55 (UTC-5)
	expected := time.Date(2026, time.December, 13, 1, 55, 0, 0, colombiaZone())
	if !transfer.Timestamp.Equal(expected) {
		t.Errorf("timestamp incorrecto: %v (esperado %v)", transfer.Timestamp, expected)
	}
}

func TestParseTransferEmailNequi(t *testing.T) {
	transfer, err := ParseTransferEmail(nequiEmailSample)
	if err != nil {
		t.Fatalf("esperaba parsear el correo Nequi, obtuve error: %v", err)
	}

	if transfer.Sender != "Juan Perez" {
		t.Errorf("remitente incorrecto: %q", transfer.Sender)
	}
	if transfer.Amount != 25000.0 {
		t.Errorf("monto incorrecto: %v (esperado 25000)", transfer.Amount)
	}
	if transfer.BankName != "Bancolombia" {
		t.Errorf("banco incorrecto: %q", transfer.BankName)
	}

	expected := time.Date(2026, time.June, 26, 22, 46, 0, 0, colombiaZone())
	if !transfer.Timestamp.Equal(expected) {
		t.Errorf("timestamp incorrecto: %v (esperado %v)", transfer.Timestamp, expected)
	}
}

// $ 30,000 (coma estilo US) son 30 mil, no 30 pesos.
func TestParseTransferEmailNequiMilesConComa(t *testing.T) {
	transfer, err := ParseTransferEmail("Recibiste $ 30,000 de Juan Perez el 26 de junio de 2026 a las 10:46 p.m desde el banco Bancolombia.")
	if err != nil {
		t.Fatalf("esperaba parsear el correo, obtuve error: %v", err)
	}
	if transfer.Amount != 30000.0 {
		t.Errorf("monto incorrecto: %v (esperado 30000)", transfer.Amount)
	}
}

// Los correos bancarios usan espacios duros (NBSP) como separadores.
func TestParseTransferEmailNequiEspacioDuro(t *testing.T) {
	transfer, err := ParseTransferEmail("Recibiste $\u00a030.000 de Juan Perez el 26 de junio de 2026 a las 10:46 p.m desde el banco Bancolombia.")
	if err != nil {
		t.Fatalf("esperaba parsear el correo, obtuve error: %v", err)
	}
	if transfer.Amount != 30000.0 {
		t.Errorf("monto incorrecto: %v (esperado 30000)", transfer.Amount)
	}

	// NBSP como separador de miles dentro del número
	transfer, err = ParseTransferEmail("Recibiste $ 30\u00a0000 de Juan Perez el 26 de junio de 2026 a las 10:46 p.m desde el banco Bancolombia.")
	if err != nil {
		t.Fatalf("esperaba parsear el correo, obtuve error: %v", err)
	}
	if transfer.Amount != 30000.0 {
		t.Errorf("monto incorrecto: %v (esperado 30000)", transfer.Amount)
	}
}

func TestParseTransferEmailDesconocido(t *testing.T) {
	if _, err := ParseTransferEmail("Hola, este es un correo personal sin pagos."); err == nil {
		t.Error("esperaba error para un correo que no es transferencia")
	}
}

func TestParseAmountEsCO(t *testing.T) {
	cases := []struct {
		raw      string
		expected float64
	}{
		{"10.00", 10.0},     // 10 pesos con centavos (grupo final != 3 digitos)
		{"10.000", 10000.0}, // separador de miles
		{"1.234.567", 1234567.0},
		{"1.234,56", 1234.56}, // coma decimal
		{"25.000", 25000.0},
		{"10", 10.0},
		{"30,000", 30000.0},   // estilo US: coma con grupo de 3 = miles
		{"1,234,567", 1234567.0},
		{"1,234.56", 1234.56}, // estilo US: coma miles + punto decimal
		{"30,00", 30.0},       // coma decimal de 2 cifras
		{"30,5", 30.5},        // coma decimal de 1 cifra
		{"30.000.", 30000.0},  // separador colgante al final
		{"$ 30.000", 30000.0}, // con símbolo de moneda
	}
	for _, c := range cases {
		got, err := parseAmountEsCO(c.raw)
		if err != nil {
			t.Errorf("parseAmountEsCO(%q) dio error: %v", c.raw, err)
			continue
		}
		if got != c.expected {
			t.Errorf("parseAmountEsCO(%q) = %v, esperado %v", c.raw, got, c.expected)
		}
	}
}

func TestIsTrustedBankSender(t *testing.T) {
	cases := []struct {
		from     string
		expected bool
	}{
		{"alertasynotificaciones@ayn.notificacionesbancolombia.com", true},
		{"Alertas y Notificaciones <alertasynotificaciones@ayn.notificacionesbancolombia.com>", true},
		{"notificaciones@nequi.com", true},
		{"amigo@gmail.com", false},
		{"", true}, // webhook/manual: sin From se acepta
	}
	for _, c := range cases {
		if got := IsTrustedBankSender(c.from); got != c.expected {
			t.Errorf("IsTrustedBankSender(%q) = %v, esperado %v", c.from, got, c.expected)
		}
	}
}
