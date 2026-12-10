package auth

import (
	"fmt"
	"sync"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"golang.org/x/crypto/bcrypt"
)

const (
	// DefaultBcryptCost balances security and HomeServer CPU cost without CGO.
	DefaultBcryptCost = 12
	minPasswordBytes  = 8
	maxPasswordBytes  = 72
)

var (
	dummyHashOnce sync.Once
	dummyHash     []byte
)

// ValidatePassword checks BillBox password length bounds (bcrypt enforces a 72-byte ceiling).
func ValidatePassword(password string) error {
	if len(password) < minPasswordBytes {
		return fmt.Errorf("%w: password must be at least %d characters", domain.ErrInvalidInput, minPasswordBytes)
	}
	if len(password) > maxPasswordBytes {
		return fmt.Errorf("%w: password must be at most %d bytes", domain.ErrInvalidInput, maxPasswordBytes)
	}
	return nil
}

// HashPassword hashes a password using bcrypt with DefaultBcryptCost.
func HashPassword(password string) (string, error) {
	return HashPasswordWithCost(password, DefaultBcryptCost)
}

// HashPasswordWithCost hashes a password using the supplied bcrypt cost.
func HashPasswordWithCost(password string, cost int) (string, error) {
	if err := ValidatePassword(password); err != nil {
		return "", err
	}
	if cost < bcrypt.MinCost || cost > bcrypt.MaxCost {
		cost = DefaultBcryptCost
	}
	hashed, err := bcrypt.GenerateFromPassword([]byte(password), cost)
	if err != nil {
		return "", fmt.Errorf("hash password: %w", err)
	}
	return string(hashed), nil
}

// VerifyPassword compares a stored bcrypt digest against a candidate plaintext password.
func VerifyPassword(hash, password string) bool {
	if hash == "" || len(password) == 0 || len(password) > maxPasswordBytes {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) == nil
}

// VerifyDummyPassword performs a constant-work bcrypt check for unknown emails to curb user enumeration.
func VerifyDummyPassword(password string) {
	dummyHashOnce.Do(func() {
		hashed, err := bcrypt.GenerateFromPassword([]byte("billbox-dummy-password-check"), bcrypt.DefaultCost)
		if err == nil {
			dummyHash = hashed
		}
	})
	if len(dummyHash) > 0 && len(password) <= maxPasswordBytes {
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(password))
	}
}
