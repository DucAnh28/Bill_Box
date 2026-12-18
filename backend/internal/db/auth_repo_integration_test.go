package db_test

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/db"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

func TestAuthRepoPostgreSQLIntegration(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dsn == "" {
		t.Skip("skipping DB integration test: DATABASE_URL is empty")
	}

	schema := strings.TrimSpace(os.Getenv("DB_SCHEMA"))
	if schema == "" {
		schema = "billbox_test"
	}
	if schema == "billbox_prod" {
		t.Fatalf("refusing to execute integration test against DB_SCHEMA=billbox_prod")
	}

	cfg := config.Config{
		DatabaseURL: dsn,
		DBSchema:    schema,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	store, err := db.Open(ctx, cfg)
	if err != nil {
		t.Fatalf("db.Open(%s): %v", schema, err)
	}
	defer store.Close()

	repo := db.NewAuthRepo(store)
	suffix := uuid.NewString()[:8]
	adminEmail := "phase1-admin-" + suffix + "@example.com"
	memberEmail := "phase1-member-" + suffix + "@example.com"

	adminHash, err := auth.HashPasswordWithCost("AdminPass123!", bcrypt.MinCost)
	if err != nil {
		t.Fatalf("HashPasswordWithCost: %v", err)
	}
	adminID := uuid.New()

	t.Cleanup(func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanCancel()
		_, _ = store.Pool.Exec(cleanCtx, `DELETE FROM user_invites WHERE LOWER(email) IN ($1, $2)`, adminEmail, memberEmail)
		_, _ = store.Pool.Exec(cleanCtx, `DELETE FROM users WHERE LOWER(email) IN ($1, $2)`, adminEmail, memberEmail)
	})

	adminUser, err := repo.CreateUserWithDefaultCategories(
		ctx,
		adminID,
		strings.ToUpper(adminEmail),
		"Test Admin",
		adminHash,
		domain.RoleAdmin,
		domain.DefaultCategories(),
	)
	if err != nil {
		t.Fatalf("CreateUserWithDefaultCategories: %v", err)
	}
	if adminUser.Email != adminEmail {
		t.Fatalf("expected lowercased email %q, got %q", adminEmail, adminUser.Email)
	}

	// Duplicate email case-insensitively must fail.
	if _, err := repo.CreateUserWithDefaultCategories(
		ctx,
		uuid.New(),
		strings.ToUpper(adminEmail),
		"Dup Admin",
		adminHash,
		domain.RoleAdmin,
		domain.DefaultCategories(),
	); !errors.Is(err, domain.ErrEmailAlreadyRegistered) {
		t.Fatalf("expected ErrEmailAlreadyRegistered on duplicate email, got %v", err)
	}

	rawToken, tokenHash, err := auth.GenerateInviteToken()
	if err != nil || rawToken == "" {
		t.Fatalf("GenerateInviteToken: %v", err)
	}
	inv, err := repo.CreateInvite(ctx, memberEmail, adminUser.ID, tokenHash, time.Now().UTC().Add(48*time.Hour))
	if err != nil {
		t.Fatalf("CreateInvite: %v", err)
	}

	memberHash, _ := auth.HashPasswordWithCost("MemberPass123!", bcrypt.MinCost)
	memberUser, err := repo.AcceptInviteAndCreateUser(ctx, tokenHash, "Thành viên Test", memberHash, time.Now().UTC(), domain.DefaultCategories())
	if err != nil {
		t.Fatalf("AcceptInviteAndCreateUser: %v", err)
	}
	if memberUser.Role != domain.RoleMember || memberUser.Status != domain.UserStatusActive {
		t.Fatalf("unexpected member user: %+v", memberUser)
	}

	var catCount int
	if err := store.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM categories WHERE user_id = $1`, memberUser.ID).Scan(&catCount); err != nil {
		t.Fatalf("count seeded categories: %v", err)
	}
	if catCount != len(domain.DefaultCategories()) {
		t.Fatalf("expected %d seeded categories, got %d", len(domain.DefaultCategories()), catCount)
	}

	// Re-using or revoking an already accepted invite must return ErrInviteAlreadyAccepted.
	if _, err := repo.AcceptInviteAndCreateUser(ctx, tokenHash, "Replay", memberHash, time.Now().UTC(), domain.DefaultCategories()); !errors.Is(err, domain.ErrInviteAlreadyAccepted) {
		t.Fatalf("expected ErrInviteAlreadyAccepted, got %v", err)
	}
	if err := repo.DeletePendingInvite(ctx, inv.ID); !errors.Is(err, domain.ErrInviteAlreadyAccepted) {
		t.Fatalf("expected ErrInviteAlreadyAccepted on revoke, got %v", err)
	}

	// Biometric session round-trip, sliding refresh, cross-user revoke guard, and owner delete.
	bioRaw, bioHash, err := auth.GenerateBiometricToken()
	if err != nil || bioRaw == "" {
		t.Fatalf("GenerateBiometricToken: %v", err)
	}
	now := time.Now().UTC()
	bioSess, err := repo.CreateBiometricSession(ctx, memberUser.ID, bioHash, "Galaxy S23+", now, now.Add(auth.BiometricSessionTTL), 5)
	if err != nil {
		t.Fatalf("CreateBiometricSession: %v", err)
	}
	gotUser, err := repo.ConsumeBiometricSession(ctx, bioHash, now.Add(time.Hour), now.Add(time.Hour+auth.BiometricSessionTTL))
	if err != nil || gotUser.ID != memberUser.ID {
		t.Fatalf("ConsumeBiometricSession: err=%v user=%+v", err, gotUser)
	}
	if err := repo.DeleteBiometricSession(ctx, adminUser.ID, bioSess.ID); err != nil {
		t.Fatalf("cross-tenant DeleteBiometricSession: %v", err)
	}
	if _, err := repo.ConsumeBiometricSession(ctx, bioHash, now.Add(2*time.Hour), now.Add(2*time.Hour+auth.BiometricSessionTTL)); err != nil {
		t.Fatalf("cross-tenant delete must keep member biometric session usable: %v", err)
	}
	if err := repo.DeleteBiometricSession(ctx, memberUser.ID, bioSess.ID); err != nil {
		t.Fatalf("owner DeleteBiometricSession: %v", err)
	}
	if _, err := repo.ConsumeBiometricSession(ctx, bioHash, now.Add(3*time.Hour), now.Add(3*time.Hour+auth.BiometricSessionTTL)); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized after owner biometric revoke, got %v", err)
	}
}
