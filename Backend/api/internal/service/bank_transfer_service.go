package service

import (
	"errors"
	"time"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/utils"
)

// ErrUntrustedSender indica que el correo no viene de un remitente bancario
// conocido y se ignora a propósito (no es una alerta de pago).
var ErrUntrustedSender = errors.New("remitente no confiable: correo ignorado")

// ErrDuplicateTransfer indica que esa transferencia ya estaba registrada (el
// mismo correo se procesó antes) y no se vuelve a insertar.
var ErrDuplicateTransfer = errors.New("transferencia duplicada: ya registrada")

type BankTransferService interface {
	ProcessEmailWebhook(rawText string) (*domain.BankTransfer, error)
	ProcessBankEmail(from, rawText string) (*domain.BankTransfer, error)
	GetPaginatedRecent(offset, limit int) ([]domain.BankTransfer, int, error)
	GetUnusedByAmount(amount float64) ([]domain.BankTransfer, error)
	MarkAsUsed(transferID string, orderID string) error
	SearchTransfers(startTime, endTime time.Time, amount *float64, offset, limit int) ([]domain.BankTransfer, int, error)
}

type bankTransferService struct {
	repo repository.BankTransferRepository
}

func NewBankTransferService(repo repository.BankTransferRepository) BankTransferService {
	return &bankTransferService{repo: repo}
}

func (s *bankTransferService) ProcessEmailWebhook(rawText string) (*domain.BankTransfer, error) {
	// Parse the email text (prueba cada formato conocido: Bancolombia Bre-B,
	// Nequi histórico, y los que se agreguen).
	transfer, err := utils.ParseTransferEmail(rawText)
	if err != nil {
		return nil, err
	}

	// Save to DB (con deduplicación por hash del correo original)
	if err := s.repo.Create(transfer); err != nil {
		if errors.Is(err, repository.ErrDuplicateTransfer) {
			return nil, ErrDuplicateTransfer
		}
		return nil, err
	}

	return transfer, nil
}

// ProcessBankEmail procesa un correo entrante del IMAP validando primero que
// el remitente sea una alerta bancaria conocida (allowlist).
func (s *bankTransferService) ProcessBankEmail(from, rawText string) (*domain.BankTransfer, error) {
	if !utils.IsTrustedBankSender(from) {
		return nil, ErrUntrustedSender
	}
	return s.ProcessEmailWebhook(rawText)
}

func (s *bankTransferService) GetPaginatedRecent(offset, limit int) ([]domain.BankTransfer, int, error) {
	return s.repo.GetPaginatedRecent(offset, limit)
}

func (s *bankTransferService) GetUnusedByAmount(amount float64) ([]domain.BankTransfer, error) {
	return s.repo.GetUnusedByAmount(amount)
}

func (s *bankTransferService) MarkAsUsed(transferID string, orderID string) error {
	return s.repo.MarkAsUsed(transferID, orderID)
}

func (s *bankTransferService) SearchTransfers(startTime, endTime time.Time, amount *float64, offset, limit int) ([]domain.BankTransfer, int, error) {
	return s.repo.SearchTransfers(startTime, endTime, amount, offset, limit)
}

