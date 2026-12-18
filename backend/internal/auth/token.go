package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/mail"
	"strings"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
)

const inviteTokenBytes = 32

// GenerateInviteToken creates a 256-bit random raw token and its lowercase SHA-256 hex digest.
// Only tokenHash is persisted in PostgreSQL; rawToken is transmitted exclusively via the invite email.
func GenerateInviteToken() (rawToken, tokenHash string, err error) {
	buf := make([]byte, inviteTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", "", fmt.Errorf("generate invite token: %w", err)
	}
	rawToken = base64.RawURLEncoding.EncodeToString(buf)
	tokenHash = HashInviteToken(rawToken)
	return rawToken, tokenHash, nil
}

// HashInviteToken returns the deterministic SHA-256 hex digest for an invite token.
func HashInviteToken(rawToken string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(rawToken)))
	return hex.EncodeToString(sum[:])
}

// GenerateBiometricToken creates a 256-bit random token and its SHA-256 hex digest for biometric sign-in.
func GenerateBiometricToken() (rawToken, tokenHash string, err error) {
	return GenerateInviteToken()
}

// HashBiometricToken returns the deterministic SHA-256 hex digest for a biometric session token.
func HashBiometricToken(rawToken string) string {
	return HashInviteToken(rawToken)
}

// NormalizeEmail validates and lowercases a bare email address.
func NormalizeEmail(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 254 {
		return "", fmt.Errorf("%w: invalid email address", domain.ErrInvalidInput)
	}
	if strings.ContainsAny(trimmed, "<>\r\n\t ") {
		return "", fmt.Errorf("%w: invalid email address", domain.ErrInvalidInput)
	}
	parsed, err := mail.ParseAddress(trimmed)
	if err != nil || parsed.Name != "" || !strings.EqualFold(parsed.Address, trimmed) {
		return "", fmt.Errorf("%w: invalid email address", domain.ErrInvalidInput)
	}
	at := strings.IndexByte(trimmed, '@')
	if at <= 0 {
		return "", fmt.Errorf("%w: invalid email address", domain.ErrInvalidInput)
	}
	domainPart := trimmed[at+1:]
	if !strings.Contains(domainPart, ".") || strings.HasPrefix(domainPart, ".") || strings.HasSuffix(domainPart, ".") {
		return "", fmt.Errorf("%w: invalid email domain", domain.ErrInvalidInput)
	}
	return strings.ToLower(trimmed), nil
}
