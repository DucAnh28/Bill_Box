package ledger

import (
	"encoding/base64"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
)

// Cursor identifies the keyset pagination boundary (occurred_at DESC, id DESC).
type Cursor struct {
	OccurredAt time.Time
	ID         uuid.UUID
}

// EncodeCursor encodes an (occurred_at, id) pair into an opaque URL-safe keyset cursor.
func EncodeCursor(occurredAt time.Time, id uuid.UUID) string {
	raw := strconv.FormatInt(occurredAt.UTC().UnixNano(), 10) + "|" + id.String()
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

// DecodeCursor parses a keyset cursor produced by EncodeCursor.
func DecodeCursor(encoded string) (Cursor, error) {
	trimmed := strings.TrimSpace(encoded)
	if trimmed == "" {
		return Cursor{}, fmt.Errorf("%w: empty cursor", domain.ErrInvalidInput)
	}
	rawBytes, err := base64.RawURLEncoding.DecodeString(trimmed)
	if err != nil {
		return Cursor{}, fmt.Errorf("%w: invalid cursor encoding", domain.ErrInvalidInput)
	}
	parts := strings.Split(string(rawBytes), "|")
	if len(parts) != 2 {
		return Cursor{}, fmt.Errorf("%w: malformed cursor", domain.ErrInvalidInput)
	}
	nanos, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil {
		return Cursor{}, fmt.Errorf("%w: invalid cursor timestamp", domain.ErrInvalidInput)
	}
	id, err := uuid.Parse(parts[1])
	if err != nil {
		return Cursor{}, fmt.Errorf("%w: invalid cursor id", domain.ErrInvalidInput)
	}
	return Cursor{
		OccurredAt: time.Unix(0, nanos).UTC(),
		ID:         id,
	}, nil
}
