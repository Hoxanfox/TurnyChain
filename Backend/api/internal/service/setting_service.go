package service

import (
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"os"
	"path/filepath"
	"strings"

	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/domain"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/repository"
	"github.com/Hoxanfox/TurnyChain/Backend/api/internal/utils"
	wshub "github.com/Hoxanfox/TurnyChain/Backend/api/internal/websocket"
)

type SettingService interface {
	GetSetting(key string) (*domain.Setting, error)
	GetAllSettings() ([]domain.Setting, error)
	UpsertSetting(key string, value string) error
	UploadSettingImage(key string, file *multipart.FileHeader) (string, error)
	// UpgradePlaintextSecrets cifra en sitio los secretos guardados en texto
	// plano por versiones anteriores (migración de arranque).
	UpgradePlaintextSecrets() error
}

type settingService struct {
	repo repository.SettingRepository
	hub  *wshub.Hub
}

func NewSettingService(repo repository.SettingRepository, hub *wshub.Hub) SettingService {
	return &settingService{repo: repo, hub: hub}
}

func (s *settingService) GetSetting(key string) (*domain.Setting, error) {
	setting, err := s.repo.GetSetting(key)
	if err != nil || setting == nil {
		return setting, err
	}
	// Los secretos se guardan cifrados: aquí se descifran para uso interno.
	if utils.IsSecretSettingKey(key) {
		if plain, dErr := utils.DecryptSecret(setting.Value); dErr == nil {
			setting.Value = plain
		}
	}
	return setting, nil
}

func (s *settingService) GetAllSettings() ([]domain.Setting, error) {
	settings, err := s.repo.GetAllSettings()
	if err != nil {
		return nil, err
	}
	for i := range settings {
		if utils.IsSecretSettingKey(settings[i].Key) {
			if plain, dErr := utils.DecryptSecret(settings[i].Value); dErr == nil {
				settings[i].Value = plain
			}
		}
	}
	return settings, nil
}

func (s *settingService) UpsertSetting(key string, value string) error {
	// Las claves secretas se guardan cifradas en la BD (AES-256-GCM).
	storedValue := value
	if utils.IsSecretSettingKey(key) && strings.TrimSpace(value) != "" && utils.SecretsEncryptionEnabled() {
		encrypted, err := utils.EncryptSecret(value)
		if err != nil {
			return fmt.Errorf("no se pudo cifrar el secreto: %w", err)
		}
		storedValue = encrypted
	}

	err := s.repo.UpsertSetting(key, storedValue)
	if err == nil && s.hub != nil {
		// Nunca se emite el valor real de un secreto por WebSocket.
		broadcastValue := value
		if utils.IsSecretSettingKey(key) {
			broadcastValue = utils.MaskSecretValue(value)
		}
		s.hub.BroadcastMessage("setting_updated", map[string]interface{}{
			"key":   key,
			"value": broadcastValue,
		})
	}
	return err
}

// UpgradePlaintextSecrets migra secretos en texto plano a formato cifrado.
// Solo actúa si hay master key configurada; si no, avisa en el log.
func (s *settingService) UpgradePlaintextSecrets() error {
	if !utils.SecretsEncryptionEnabled() {
		log.Println("[settings] SETTINGS_ENCRYPTION_KEY sin configurar: los secretos quedan en texto plano en la BD")
		return nil
	}

	all, err := s.repo.GetAllSettings()
	if err != nil {
		return err
	}
	for _, setting := range all {
		if !utils.IsSecretSettingKey(setting.Key) || strings.TrimSpace(setting.Value) == "" {
			continue
		}
		if utils.IsEncryptedSecret(setting.Value) {
			continue
		}
		encrypted, err := utils.EncryptSecret(setting.Value)
		if err != nil {
			return err
		}
		if err := s.repo.UpsertSetting(setting.Key, encrypted); err != nil {
			return err
		}
		log.Printf("[settings] Secreto %q cifrado en reposo\n", setting.Key)
	}
	return nil
}

func (s *settingService) UploadSettingImage(key string, file *multipart.FileHeader) (string, error) {
	// Solo permitimos ciertos keys, cada uno con las extensiones que le
	// corresponden (imágenes para logo/QR, audio para el ringtone de llamados).
	allowedExts := map[string][]string{
		"qr_code":                   {".png", ".jpg", ".jpeg", ".webp", ".gif"},
		"logo":                      {".png", ".jpg", ".jpeg", ".webp", ".gif"},
		"staff_call_ringtone_audio": {".mp3", ".wav", ".ogg", ".m4a", ".aac"},
	}
	exts, ok := allowedExts[key]
	if !ok {
		return "", fmt.Errorf("invalid setting key for file upload")
	}

	ext := strings.ToLower(filepath.Ext(file.Filename))
	validExt := false
	for _, e := range exts {
		if e == ext {
			validExt = true
			break
		}
	}
	if !validExt {
		return "", fmt.Errorf("invalid file extension %q for key %q", ext, key)
	}

	// Límite de 10 MB: evita llenar el disco con archivos gigantes.
	if file.Size > 10<<20 {
		return "", fmt.Errorf("file too large (max 10MB)")
	}

	uploadDir := "./uploads/settings"
	if err := os.MkdirAll(uploadDir, os.ModePerm); err != nil {
		return "", err
	}

	ext := filepath.Ext(file.Filename)
	// Sobrescribimos siempre con el mismo nombre para ahorrar espacio, o añadimos un hash.
	// Para limpiar caché del navegador en el frontend, retornaremos una URL con un query string ?v=time
	// Guardaremos el archivo con el nombre del key.
	fileName := fmt.Sprintf("%s%s", key, ext)
	filePath := filepath.Join(uploadDir, fileName)

	src, err := file.Open()
	if err != nil {
		return "", err
	}
	defer src.Close()

	dst, err := os.Create(filePath)
	if err != nil {
		return "", err
	}
	defer dst.Close()

	if _, err = io.Copy(dst, src); err != nil {
		return "", err
	}

	// Format URL to be saved in DB
	fileUrl := fmt.Sprintf("/api/static/settings/%s", fileName)
	
	err = s.UpsertSetting(key, fileUrl)
	if err != nil {
		return "", err
	}

	return fileUrl, nil
}
