package service

// EmailProcessor is an interface for processing incoming emails.
// Following SOLID (Interface Segregation and Dependency Inversion), the IMAP service
// only depends on this interface to deliver the parsed text.
type EmailProcessor interface {
	// ProcessEmail recibe el remitente (From), el asunto y el cuerpo del
	// correo. El remitente permite filtrar solo alertas bancarias conocidas
	// (ej. alertasynotificaciones@ayn.notificacionesbancolombia.com).
	ProcessEmail(from string, subject string, body string) error
}
