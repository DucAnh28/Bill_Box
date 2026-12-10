package auth

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
)

const (
	tokenIssuer      = "billbox"
	minJWTSecretSize = 16
)

// Claims defines the HS256 JWT payload issued by BillBox.
type Claims struct {
	Subject   string      `json:"sub"`
	Role      domain.Role `json:"role"`
	Issuer    string      `json:"iss"`
	IssuedAt  int64       `json:"iat"`
	ExpiresAt int64       `json:"exp"`
}

type jwtHeader struct {
	Alg string `json:"alg"`
	Typ string `json:"typ"`
}

// TokenManager signs and verifies pure-Go HS256 JWT tokens using Go stdlib HMAC-SHA256.
type TokenManager struct {
	secret []byte
	ttl    time.Duration
	now    func() time.Time
}

// NewTokenManager validates secret strength and returns a TokenManager.
func NewTokenManager(secret string, ttl time.Duration) (*TokenManager, error) {
	if len(strings.TrimSpace(secret)) < minJWTSecretSize {
		return nil, fmt.Errorf("%w: JWT_SECRET must be at least %d characters", domain.ErrAuthNotConfigured, minJWTSecretSize)
	}
	if ttl <= 0 {
		return nil, fmt.Errorf("%w: JWT TTL must be positive", domain.ErrAuthNotConfigured)
	}
	return &TokenManager{
		secret: []byte(secret),
		ttl:    ttl,
		now:    time.Now,
	}, nil
}

// Sign issues a signed HS256 JWT for an authenticated active user.
func (m *TokenManager) Sign(user domain.User) (string, error) {
	if m == nil || len(m.secret) == 0 {
		return "", domain.ErrAuthNotConfigured
	}
	now := m.now().UTC()
	claims := Claims{
		Subject:   user.ID.String(),
		Role:      user.Role,
		Issuer:    tokenIssuer,
		IssuedAt:  now.Unix(),
		ExpiresAt: now.Add(m.ttl).Unix(),
	}

	hdrBytes, err := json.Marshal(jwtHeader{Alg: "HS256", Typ: "JWT"})
	if err != nil {
		return "", fmt.Errorf("marshal jwt header: %w", err)
	}
	claimsBytes, err := json.Marshal(claims)
	if err != nil {
		return "", fmt.Errorf("marshal jwt claims: %w", err)
	}

	signingInput := base64.RawURLEncoding.EncodeToString(hdrBytes) + "." + base64.RawURLEncoding.EncodeToString(claimsBytes)
	sig := m.signInput(signingInput)
	return signingInput + "." + base64.RawURLEncoding.EncodeToString(sig), nil
}

// Verify parses and validates an HS256 JWT signature, algorithm header, issuer, and expiry.
func (m *TokenManager) Verify(token string) (Claims, error) {
	if m == nil || len(m.secret) == 0 {
		return Claims{}, domain.ErrAuthNotConfigured
	}

	parts := strings.Split(strings.TrimSpace(token), ".")
	if len(parts) != 3 {
		return Claims{}, domain.ErrUnauthorized
	}

	hdrBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return Claims{}, domain.ErrUnauthorized
	}
	var hdr jwtHeader
	if err := json.Unmarshal(hdrBytes, &hdr); err != nil {
		return Claims{}, domain.ErrUnauthorized
	}
	if hdr.Alg != "HS256" || (hdr.Typ != "" && !strings.EqualFold(hdr.Typ, "JWT")) {
		return Claims{}, domain.ErrUnauthorized
	}

	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		return Claims{}, domain.ErrUnauthorized
	}
	expectedSig := m.signInput(parts[0] + "." + parts[1])
	if !hmac.Equal(sigBytes, expectedSig) {
		return Claims{}, domain.ErrUnauthorized
	}

	claimsBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Claims{}, domain.ErrUnauthorized
	}
	var claims Claims
	if err := json.Unmarshal(claimsBytes, &claims); err != nil {
		return Claims{}, domain.ErrUnauthorized
	}
	if claims.Issuer != tokenIssuer {
		return Claims{}, domain.ErrUnauthorized
	}
	if _, err := uuid.Parse(claims.Subject); err != nil {
		return Claims{}, domain.ErrUnauthorized
	}
	if claims.Role != domain.RoleAdmin && claims.Role != domain.RoleMember {
		return Claims{}, domain.ErrUnauthorized
	}
	if claims.ExpiresAt <= m.now().UTC().Unix() {
		return Claims{}, domain.ErrUnauthorized
	}

	return claims, nil
}

func (m *TokenManager) signInput(input string) []byte {
	mac := hmac.New(sha256.New, m.secret)
	_, _ = mac.Write([]byte(input))
	return mac.Sum(nil)
}
