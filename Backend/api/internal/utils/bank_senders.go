package utils

import "strings"

// Remitentes de alertas bancarias que se aceptan como fuente de pagos.
//
// - alertasynotificaciones@ayn.notificacionesbancolombia.com
//   (nuevo formato "Alertas y Notificaciones" de Bancolombia / Bre-B)
// - dominios históricos de alertas de Nequi y Bancolombia.
//
// Si el banco cambia el remitente, basta agregar su dominio aquí.
var trustedBankSenderDomains = []string{
	"notificacionesbancolombia.com",
	"bancolombia.com",
	"nequi.com",
}

// IsTrustedBankSender indica si el correo proviene de una alerta bancaria
// conocida. Un From vacío (webhook manual o pruebas) se acepta para no romper
// los flujos existentes.
func IsTrustedBankSender(from string) bool {
	addr := strings.ToLower(strings.TrimSpace(from))
	if addr == "" {
		return true
	}

	// Soporta formato de encabezado "Nombre <correo@dominio.com>".
	if i := strings.LastIndex(addr, "<"); i >= 0 {
		if j := strings.LastIndex(addr, ">"); j > i {
			addr = addr[i+1 : j]
		}
	}

	at := strings.LastIndex(addr, "@")
	if at < 0 || at == len(addr)-1 {
		return false
	}
	domain := addr[at+1:]

	for _, trusted := range trustedBankSenderDomains {
		if domain == trusted || strings.HasSuffix(domain, "."+trusted) {
			return true
		}
	}
	return false
}
