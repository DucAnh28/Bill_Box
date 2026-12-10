package auth

import (
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/mailer"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

func TestPasswordHashingAndValidation(t *testing.T) {
	if _, err := HashPasswordWithCost("short", bcrypt.MinCost); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("expected short password error, got %v", err)
	}
	if _, err := HashPasswordWithCost(strings.Repeat("a", 73), bcrypt.MinCost); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("expected >72 byte password error, got %v", err)
	}

	hash, err := HashPasswordWithCost("CorrectHorse1!", bcrypt.MinCost)
	if err != nil {
		t.Fatalf("unexpected hash error: %v", err)
	}
	if !VerifyPassword(hash, "CorrectHorse1!") {
		t.Fatalf("expected VerifyPassword to match")
	}
	if VerifyPassword(hash, "WrongPassword!") {
		t.Fatalf("expected VerifyPassword to reject wrong password")
	}
	if VerifyPassword(hash, strings.Repeat("a", 73)) {
		t.Fatalf("expected VerifyPassword to reject >72 byte password")
	}
}

func TestTokenManagerSignAndVerify(t *testing.T) {
	if _, err := NewTokenManager("too-short", time.Hour); !errors.Is(err, domain.ErrAuthNotConfigured) {
		t.Fatalf("expected short JWT secret to fail, got %v", err)
	}

	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	mgr, err := NewTokenManager("0123456789abcdef0123456789abcdef", 2*time.Hour)
	if err != nil {
		t.Fatalf("NewTokenManager error: %v", err)
	}
	mgr.now = func() time.Time { return now }

	user := domain.User{
		ID:   uuid.New(),
		Role: domain.RoleMember,
	}

	tok, err := mgr.Sign(user)
	if err != nil {
		t.Fatalf("Sign error: %v", err)
	}
	claims, err := mgr.Verify(tok)
	if err != nil {
		t.Fatalf("Verify error: %v", err)
	}
	if claims.Subject != user.ID.String() || claims.Role != domain.RoleMember {
		t.Fatalf("unexpected claims: %+v", claims)
	}

	// Tampered signature must fail.
	parts := strings.Split(tok, ".")
	tampered := parts[0] + "." + parts[1] + ".tamperedSignature"
	if _, err := mgr.Verify(tampered); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected tampered token rejection, got %v", err)
	}

	// alg:none must fail even with matching structure.
	noneHdr := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))
	if _, err := mgr.Verify(noneHdr + "." + parts[1] + "."); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected alg=none rejection, got %v", err)
	}

	// Expired token must fail.
	mgr.now = func() time.Time { return now.Add(3 * time.Hour) }
	if _, err := mgr.Verify(tok); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected expired token rejection, got %v", err)
	}
}

func TestInviteTokenAndEmailNormalization(t *testing.T) {
	raw, hash, err := GenerateInviteToken()
	if err != nil {
		t.Fatalf("GenerateInviteToken error: %v", err)
	}
	if raw == "" || len(hash) != 64 || hash == raw {
		t.Fatalf("unexpected invite token/hash pair")
	}
	if HashInviteToken("  "+raw+"  ") != hash {
		t.Fatalf("HashInviteToken did not match generated hash")
	}

	normalized, err := NormalizeEmail("  DucAnh.User@Example.COM ")
	if err != nil || normalized != "ducanh.user@example.com" {
		t.Fatalf("unexpected normalized email %q err=%v", normalized, err)
	}
	for _, bad := range []string{"", "nodomain", "bad@localhost", "Name <a@b.com>", "a@b.com\r\nBcc:x@y.com"} {
		if _, err := NormalizeEmail(bad); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("expected NormalizeEmail(%q) to fail, got %v", bad, err)
		}
	}
}

type stubRepo struct {
	mu         sync.Mutex
	users      map[uuid.UUID]domain.User
	invites    map[uuid.UUID]domain.UserInvite
	categories map[uuid.UUID][]domain.DefaultCategorySpec
}

func newStubRepo() *stubRepo {
	return &stubRepo{
		users:      make(map[uuid.UUID]domain.User),
		invites:    make(map[uuid.UUID]domain.UserInvite),
		categories: make(map[uuid.UUID][]domain.DefaultCategorySpec),
	}
}

func (r *stubRepo) GetUserByID(_ context.Context, userID domain.UserID) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	u, ok := r.users[userID]
	if !ok {
		return domain.User{}, domain.ErrNotFound
	}
	return u, nil
}

func (r *stubRepo) GetUserByEmail(_ context.Context, email string) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.users {
		if strings.EqualFold(u.Email, email) {
			return u, nil
		}
	}
	return domain.User{}, domain.ErrNotFound
}

func (r *stubRepo) ListUsers(_ context.Context) ([]domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.User, 0, len(r.users))
	for _, u := range r.users {
		out = append(out, u)
	}
	return out, nil
}

func (r *stubRepo) CountActiveAdmins(_ context.Context) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	count := 0
	for _, u := range r.users {
		if u.Role == domain.RoleAdmin && u.Status == domain.UserStatusActive {
			count++
		}
	}
	return count, nil
}

func (r *stubRepo) CreateUserWithDefaultCategories(
	_ context.Context,
	userID domain.UserID,
	email, displayName, passwordHash string,
	role domain.Role,
	defaults []domain.DefaultCategorySpec,
) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.users {
		if strings.EqualFold(u.Email, email) {
			return domain.User{}, domain.ErrEmailAlreadyRegistered
		}
	}
	now := time.Now().UTC()
	u := domain.User{
		ID:           userID,
		Email:        strings.ToLower(email),
		DisplayName:  displayName,
		PasswordHash: passwordHash,
		Role:         role,
		Status:       domain.UserStatusActive,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	r.users[u.ID] = u
	r.categories[u.ID] = append([]domain.DefaultCategorySpec{}, defaults...)
	return u, nil
}

func (r *stubRepo) UpdateUserAdminFields(_ context.Context, userID domain.UserID, status *domain.UserStatus, role *domain.Role) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	u, ok := r.users[userID]
	if !ok {
		return domain.User{}, domain.ErrNotFound
	}
	if status != nil {
		u.Status = *status
	}
	if role != nil {
		u.Role = *role
	}
	u.UpdatedAt = time.Now().UTC()
	r.users[userID] = u
	return u, nil
}

func (r *stubRepo) CreateInvite(_ context.Context, email string, invitedBy domain.UserID, tokenHash string, expiresAt time.Time) (domain.UserInvite, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	inv := domain.UserInvite{
		ID:        uuid.New(),
		Email:     strings.ToLower(email),
		InvitedBy: invitedBy,
		TokenHash: tokenHash,
		ExpiresAt: expiresAt,
		CreatedAt: time.Now().UTC(),
	}
	r.invites[inv.ID] = inv
	return inv, nil
}

func (r *stubRepo) ListInvites(_ context.Context) ([]domain.UserInvite, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.UserInvite, 0, len(r.invites))
	for _, inv := range r.invites {
		out = append(out, inv)
	}
	return out, nil
}

func (r *stubRepo) DeletePendingInvite(_ context.Context, inviteID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	inv, ok := r.invites[inviteID]
	if !ok {
		return domain.ErrNotFound
	}
	if inv.AcceptedAt != nil {
		return domain.ErrInviteAlreadyAccepted
	}
	delete(r.invites, inviteID)
	return nil
}

func (r *stubRepo) AcceptInviteAndCreateUser(
	_ context.Context,
	tokenHash, displayName, passwordHash string,
	now time.Time,
	defaults []domain.DefaultCategorySpec,
) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for id, inv := range r.invites {
		if inv.TokenHash != tokenHash {
			continue
		}
		if inv.AcceptedAt != nil {
			return domain.User{}, domain.ErrInviteAlreadyAccepted
		}
		if !inv.ExpiresAt.After(now) {
			return domain.User{}, domain.ErrInviteExpired
		}
		for _, u := range r.users {
			if strings.EqualFold(u.Email, inv.Email) {
				return domain.User{}, domain.ErrEmailAlreadyRegistered
			}
		}
		acceptedAt := now
		inv.AcceptedAt = &acceptedAt
		r.invites[id] = inv

		u := domain.User{
			ID:           uuid.New(),
			Email:        inv.Email,
			DisplayName:  displayName,
			PasswordHash: passwordHash,
			Role:         domain.RoleMember,
			Status:       domain.UserStatusActive,
			CreatedAt:    now,
			UpdatedAt:    now,
		}
		r.users[u.ID] = u
		r.categories[u.ID] = append([]domain.DefaultCategorySpec{}, defaults...)
		return u, nil
	}
	return domain.User{}, domain.ErrInviteInvalid
}

type spyMailer struct {
	sent []mailer.InviteEmail
	err  error
}

func (m *spyMailer) SendInvite(_ context.Context, msg mailer.InviteEmail) error {
	if m.err != nil {
		return m.err
	}
	m.sent = append(m.sent, msg)
	return nil
}

func TestServiceBootstrapInviteAndGuards(t *testing.T) {
	ctx := context.Background()
	repo := newStubRepo()
	mail := &spyMailer{}
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)

	tm, err := NewTokenManager("secret-key-at-least-16-chars", 24*time.Hour)
	if err != nil {
		t.Fatalf("NewTokenManager error: %v", err)
	}
	tm.now = func() time.Time { return now }

	svc := NewService(repo, tm, mail, "https://billbox.example.com",
		WithBcryptCost(bcrypt.MinCost),
		WithClock(func() time.Time { return now }),
	)

	// Bootstrap admin idempotently.
	if err := svc.EnsureBootstrapAdmin(ctx, "Admin@Example.com", "Admin User", "AdminPass123!"); err != nil {
		t.Fatalf("EnsureBootstrapAdmin first call error: %v", err)
	}
	if err := svc.EnsureBootstrapAdmin(ctx, "admin@example.com", "Admin User", "AdminPass123!"); err != nil {
		t.Fatalf("EnsureBootstrapAdmin second call error: %v", err)
	}
	if len(repo.users) != 1 {
		t.Fatalf("expected exactly 1 admin user, got %d", len(repo.users))
	}

	adminJWT, adminUser, err := svc.Login(ctx, "ADMIN@example.com", "AdminPass123!")
	if err != nil || adminJWT == "" {
		t.Fatalf("admin Login failed: %v", err)
	}
	if len(repo.categories[adminUser.ID]) != len(domain.DefaultCategories()) {
		t.Fatalf("expected default categories seeded for bootstrap admin")
	}

	// Self-disable / self-demote / last-admin guard.
	disabled := domain.UserStatusDisabled
	if _, err := svc.UpdateUser(ctx, adminUser, adminUser.ID, &disabled, nil); !errors.Is(err, domain.ErrCannotModifyOwnAdminAccess) {
		t.Fatalf("expected ErrCannotModifyOwnAdminAccess, got %v", err)
	}

	// Create invite & roll back if mail fails.
	mail.err = errors.New("smtp down")
	if _, err := svc.CreateInvite(ctx, adminUser, "newmember@example.com"); !errors.Is(err, domain.ErrMailDeliveryFailed) {
		t.Fatalf("expected ErrMailDeliveryFailed, got %v", err)
	}
	if len(repo.invites) != 0 {
		t.Fatalf("expected pending invite to roll back on mail error, got %d", len(repo.invites))
	}
}
