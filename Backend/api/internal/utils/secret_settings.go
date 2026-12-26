package utils

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"os"
	"strings"
)

// Manejo de settings secretas (App Password del correo, tokens, etc.):
//   - Por HTTP nunca sale el valor real: se devuelve SecretMask.
//   - En la BD se guarda cifrado con AES-256-GCM usando la master key
//     SETTINGS_ENCRYPTION_KEY (que vive solo en .env, nunca en la BD).

const (
	// SecretMask es lo que se devuelve por HTTP en lugar del valor real.
	SecretMask = "********"
	// secretPrefix marca los valores cifrados dentro de la columna value.
	secretPrefix = "enc:v1:"
)

// IsSecretSettingKey indica si una clave de settings contiene un secreto.
func IsSecretSettingKey(key string) bool {
	k := strings.ToLower(strings.TrimSpace(key))

	explicit := map[string]bool{
		"gmail_app_password": true,
		"vision_api_key":     true,
	}
	if explicit[k] {
		return true
	}
	for _, suffix := range []string{"_password", "_secret", "_token", "_api_key"} {
		if strings.HasSuffix(k, suffix) {
			return true
		}
	}
	return false
}

// MaskSecretValue oculta el valor real de un secreto para respuestas HTTP.
// Un valor vacío sigue devolviendo vacío (para saber si está configurado).
func MaskSecretValue(value string) string {
	if strings.TrimSpace(value) == "" {
		return ""
	}
	return SecretMask
}

// SecretsEncryptionEnabled indica si hay una master key configurada.
func SecretsEncryptionEnabled() bool {
	return strings.TrimSpace(os.Getenv("SETTINGS_ENCRYPTION_KEY")) != ""
}

// encryptionKey deriva una clave AES-256 de la master key de entorno.
func encryptionKey() ([]byte, error) {
	secret := strings.TrimSpace(os.Getenv("SETTINGS_ENCRYPTION_KEY"))
	if secret == "" {
		return nil, fmt.Errorf("SETTINGS_ENCRYPTION_KEY no configurada")
	}
	sum := sha256.Sum256([]byte(secret))
	return sum[:], nil
}

// IsEncryptedSecret indica si el valor guardado ya está cifrado.
func IsEncryptedSecret(value string) bool {
	return strings.HasPrefix(value, secretPrefix)
}

// EncryptSecret cifra un secreto en formato "enc:v1:<base64(nonce|texto)>".
func EncryptSecret(plain string) (string, error) {
	key, err := encryptionKey()
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plain), nil)
	return secretPrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

// DecryptSecret descifra un valor guardado. Un valor en texto plano (legado)
// se devuelve tal cual para no romper configuraciones existentes.
func DecryptSecret(stored string) (string, error) {
	if !IsEncryptedSecret(stored) {
		return stored, nil
	}
	key, err := encryptionKey()
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}

	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(stored, secretPrefix))
	if err != nil {
		return "", fmt.Errorf("secreto cifrado corrupto: %w", err)
	}
	nonceSize := gcm.NonceSize()
	if len(raw) < nonceSize {
		return "", fmt.Errorf("secreto cifrado incompleto")
	}
	plain, err := gcm.Open(nil, raw[:nonceSize], raw[nonceSize:], nil)
	if err != nil {
		return "", fmt.Errorf("no se pudo descifrar el secreto (¿cambió SETTINGS_ENCRYPTION_KEY?): %w", err)
	}
	return string(plain), nil
}
