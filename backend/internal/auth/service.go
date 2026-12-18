package auth

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/mailer"
	"github.com/google/uuid"
)

// InviteTTL is the validity window for a single-use onboarding invite (GLOSSARY.md).
const InviteTTL = 48 * time.Hour

// BiometricSessionTTL is the sliding 90-day validity window for an Android biometric token.
const BiometricSessionTTL = 90 * 24 * time.Hour

const (
	maxDisplayNameRunes         = 80
	maxDeviceLabelRunes         = 80
	maxBiometricSessionsPerUser = 5
)

// Repository defines strictly user/invite lifecycle persistence plus default category seeding
// on user creation. Admin methods never query categories, transactions, attachments, or receipt_jobs.
type Repository interface {
	GetUserByID(ctx context.Context, userID domain.UserID) (domain.User, error)
	GetUserByEmail(ctx context.Context, email string) (domain.User, error)
	ListUsers(ctx context.Context) ([]domain.User, error)
	CountActiveAdmins(ctx context.Context) (int, error)
	CreateUserWithDefaultCategories(
		ctx context.Context,
		userID domain.UserID,
		email string,
		displayName string,
		passwordHash string,
		role domain.Role,
		defaults []domain.DefaultCategorySpec,
	) (domain.User, error)
	UpdateUserAdminFields(ctx context.Context, userID domain.UserID, status *domain.UserStatus, role *domain.Role) (domain.User, error)

	CreateInvite(ctx context.Context, email string, invitedBy domain.UserID, tokenHash string, expiresAt time.Time) (domain.UserInvite, error)
	ListInvites(ctx context.Context) ([]domain.UserInvite, error)
	DeletePendingInvite(ctx context.Context, inviteID uuid.UUID) error
	AcceptInviteAndCreateUser(
		ctx context.Context,
		tokenHash string,
		displayName string,
		passwordHash string,
		now time.Time,
		defaults []domain.DefaultCategorySpec,
	) (domain.User, error)

	CreateBiometricSession(
		ctx context.Context,
		userID domain.UserID,
		tokenHash string,
		deviceLabel string,
		now time.Time,
		expiresAt time.Time,
		maxPerUser int,
	) (domain.BiometricSession, error)
	ConsumeBiometricSession(
		ctx context.Context,
		tokenHash string,
		now time.Time,
		nextExpiresAt time.Time,
	) (domain.User, error)
	DeleteBiometricSession(ctx context.Context, userID domain.UserID, sessionID uuid.UUID) error
}

// Option customizes Service behavior (primarily bcrypt cost and clock for tests).
type Option func(*Service)

// WithBcryptCost overrides the bcrypt hashing cost (useful for fast deterministic unit tests).
func WithBcryptCost(cost int) Option {
	return func(s *Service) {
		s.bcryptCost = cost
	}
}

// WithClock overrides the current-time source for deterministic tests.
func WithClock(now func() time.Time) Option {
	return func(s *Service) {
		if now != nil {
			s.now = now
		}
	}
}

// Service implements authentication, invite onboarding, and Zero-Peek admin lifecycle management.
type Service struct {
	repo       Repository
	tokens     *TokenManager
	mailer     mailer.Mailer
	appBaseURL string
	bcryptCost int
	now        func() time.Time
}

// NewService constructs an auth Service.
func NewService(repo Repository, tokens *TokenManager, mail mailer.Mailer, appBaseURL string, opts ...Option) *Service {
	svc := &Service{
		repo:       repo,
		tokens:     tokens,
		mailer:     mail,
		appBaseURL: strings.TrimRight(strings.TrimSpace(appBaseURL), "/"),
		bcryptCost: DefaultBcryptCost,
		now:        time.Now,
	}
	for _, opt := range opts {
		opt(svc)
	}
	return svc
}

// EnsureBootstrapAdmin idempotently creates an initial admin account and default categories
// when the configured bootstrap email does not yet exist.
func (s *Service) EnsureBootstrapAdmin(ctx context.Context, rawEmail, rawDisplayName, password string) error {
	email, err := NormalizeEmail(rawEmail)
	if err != nil {
		return err
	}
	displayName := strings.TrimSpace(rawDisplayName)
	if displayName == "" {
		displayName = "Admin"
	}
	if utf8.RuneCountInString(displayName) > maxDisplayNameRunes {
		return fmt.Errorf("%w: displayName must be at most %d characters", domain.ErrInvalidInput, maxDisplayNameRunes)
	}

	if _, err := s.repo.GetUserByEmail(ctx, email); err == nil {
		return nil
	} else if !errors.Is(err, domain.ErrNotFound) {
		return err
	}

	hash, err := HashPasswordWithCost(password, s.bcryptCost)
	if err != nil {
		return err
	}

	_, err = s.repo.CreateUserWithDefaultCategories(
		ctx,
		uuid.New(),
		email,
		displayName,
		hash,
		domain.RoleAdmin,
		domain.DefaultCategories(),
	)
	if errors.Is(err, domain.ErrEmailAlreadyRegistered) {
		return nil
	}
	return err
}

// Login authenticates an email/password pair and issues an HS256 JWT for active users.
func (s *Service) Login(ctx context.Context, rawEmail, password string) (string, domain.User, error) {
	email, err := NormalizeEmail(rawEmail)
	if err != nil || password == "" {
		VerifyDummyPassword(password)
		return "", domain.User{}, domain.ErrInvalidCredentials
	}

	user, err := s.repo.GetUserByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			VerifyDummyPassword(password)
			return "", domain.User{}, domain.ErrInvalidCredentials
		}
		return "", domain.User{}, err
	}

	if !VerifyPassword(user.PasswordHash, password) {
		return "", domain.User{}, domain.ErrInvalidCredentials
	}
	if user.Status != domain.UserStatusActive {
		return "", domain.User{}, domain.ErrAccountDisabled
	}

	token, err := s.tokens.Sign(user)
	if err != nil {
		return "", domain.User{}, err
	}
	return token, user, nil
}

// Authenticate validates a bearer JWT and reloads the live user to enforce immediate revocation
// when an admin disables an account or changes its role.
func (s *Service) Authenticate(ctx context.Context, bearerToken string) (domain.User, error) {
	claims, err := s.tokens.Verify(bearerToken)
	if err != nil {
		return domain.User{}, err
	}

	userID, err := uuid.Parse(claims.Subject)
	if err != nil {
		return domain.User{}, domain.ErrUnauthorized
	}

	user, err := s.repo.GetUserByID(ctx, userID)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			return domain.User{}, domain.ErrUnauthorized
		}
		return domain.User{}, err
	}
	if user.Status != domain.UserStatusActive {
		return domain.User{}, domain.ErrAccountDisabled
	}
	return user, nil
}

// AcceptInvite activates a member account using a 48h single-use invite token,
// seeds starter categories for that user, and issues an active JWT session.
func (s *Service) AcceptInvite(ctx context.Context, rawToken, rawDisplayName, password string) (string, domain.User, error) {
	token := strings.TrimSpace(rawToken)
	if token == "" {
		return "", domain.User{}, domain.ErrInviteInvalid
	}
	displayName := strings.TrimSpace(rawDisplayName)
	displayRunes := utf8.RuneCountInString(displayName)
	if displayRunes == 0 || displayRunes > maxDisplayNameRunes {
		return "", domain.User{}, fmt.Errorf("%w: displayName must be between 1 and %d characters", domain.ErrInvalidInput, maxDisplayNameRunes)
	}

	passwordHash, err := HashPasswordWithCost(password, s.bcryptCost)
	if err != nil {
		return "", domain.User{}, err
	}

	user, err := s.repo.AcceptInviteAndCreateUser(
		ctx,
		HashInviteToken(token),
		displayName,
		passwordHash,
		s.now().UTC(),
		domain.DefaultCategories(),
	)
	if err != nil {
		return "", domain.User{}, err
	}

	jwtToken, err := s.tokens.Sign(user)
	if err != nil {
		return "", domain.User{}, err
	}
	return jwtToken, user, nil
}

// CreateInvite allows an active admin to issue a 48h SHA-256 hashed invite and send its activation link.
// If email delivery fails, the pending invite record is rolled back.
func (s *Service) CreateInvite(ctx context.Context, caller domain.User, rawEmail string) (domain.UserInvite, error) {
	if caller.Role != domain.RoleAdmin {
		return domain.UserInvite{}, domain.ErrForbidden
	}
	email, err := NormalizeEmail(rawEmail)
	if err != nil {
		return domain.UserInvite{}, err
	}

	if _, err := s.repo.GetUserByEmail(ctx, email); err == nil {
		return domain.UserInvite{}, domain.ErrEmailAlreadyRegistered
	} else if !errors.Is(err, domain.ErrNotFound) {
		return domain.UserInvite{}, err
	}

	rawToken, tokenHash, err := GenerateInviteToken()
	if err != nil {
		return domain.UserInvite{}, err
	}

	expiresAt := s.now().UTC().Add(InviteTTL)
	inv, err := s.repo.CreateInvite(ctx, email, caller.ID, tokenHash, expiresAt)
	if err != nil {
		return domain.UserInvite{}, err
	}

	if s.mailer != nil {
		inviteURL := s.buildInviteURL(rawToken)
		if err := s.mailer.SendInvite(ctx, mailer.InviteEmail{
			To:            email,
			InviteURL:     inviteURL,
			InvitedByName: caller.DisplayName,
			ExpiresAt:     expiresAt,
		}); err != nil {
			rollbackCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			_ = s.repo.DeletePendingInvite(rollbackCtx, inv.ID)
			cancel()
			return domain.UserInvite{}, fmt.Errorf("%w: %v", domain.ErrMailDeliveryFailed, err)
		}
	}

	return inv, nil
}

// ListInvites returns invite metadata for admins only (Zero-Peek: no user financial data).
func (s *Service) ListInvites(ctx context.Context, caller domain.User) ([]domain.UserInvite, error) {
	if caller.Role != domain.RoleAdmin {
		return nil, domain.ErrForbidden
	}
	invites, err := s.repo.ListInvites(ctx)
	if err != nil {
		return nil, err
	}
	if invites == nil {
		return []domain.UserInvite{}, nil
	}
	return invites, nil
}

// RevokeInvite deletes an unaccepted invite.
func (s *Service) RevokeInvite(ctx context.Context, caller domain.User, inviteID uuid.UUID) error {
	if caller.Role != domain.RoleAdmin {
		return domain.ErrForbidden
	}
	return s.repo.DeletePendingInvite(ctx, inviteID)
}

// ListUsers returns account lifecycle metadata for admins only (Zero-Peek).
func (s *Service) ListUsers(ctx context.Context, caller domain.User) ([]domain.User, error) {
	if caller.Role != domain.RoleAdmin {
		return nil, domain.ErrForbidden
	}
	users, err := s.repo.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	if users == nil {
		return []domain.User{}, nil
	}
	return users, nil
}

// UpdateUser lets an admin enable/disable another account or change roles while preventing
// self-lockout and leaving zero active admins.
func (s *Service) UpdateUser(
	ctx context.Context,
	caller domain.User,
	targetID uuid.UUID,
	status *domain.UserStatus,
	role *domain.Role,
) (domain.User, error) {
	if caller.Role != domain.RoleAdmin {
		return domain.User{}, domain.ErrForbidden
	}
	if status == nil && role == nil {
		return domain.User{}, fmt.Errorf("%w: status or role is required", domain.ErrInvalidInput)
	}
	if status != nil && *status != domain.UserStatusActive && *status != domain.UserStatusDisabled {
		return domain.User{}, fmt.Errorf("%w: invalid status %q", domain.ErrInvalidInput, *status)
	}
	if role != nil && *role != domain.RoleAdmin && *role != domain.RoleMember {
		return domain.User{}, fmt.Errorf("%w: invalid role %q", domain.ErrInvalidInput, *role)
	}

	target, err := s.repo.GetUserByID(ctx, targetID)
	if err != nil {
		return domain.User{}, err
	}

	nextStatus := target.Status
	if status != nil {
		nextStatus = *status
	}
	nextRole := target.Role
	if role != nil {
		nextRole = *role
	}

	if caller.ID == targetID && (nextStatus != domain.UserStatusActive || nextRole != domain.RoleAdmin) {
		return domain.User{}, domain.ErrCannotModifyOwnAdminAccess
	}

	isCurrentlyActiveAdmin := target.Role == domain.RoleAdmin && target.Status == domain.UserStatusActive
	remainsActiveAdmin := nextRole == domain.RoleAdmin && nextStatus == domain.UserStatusActive
	if isCurrentlyActiveAdmin && !remainsActiveAdmin {
		activeAdmins, err := s.repo.CountActiveAdmins(ctx)
		if err != nil {
			return domain.User{}, err
		}
		if activeAdmins <= 1 {
			return domain.User{}, domain.ErrLastActiveAdmin
		}
	}

	return s.repo.UpdateUserAdminFields(ctx, targetID, status, role)
}

// EnrollBiometric creates a revocable 90-day biometric token bound to an active user.
func (s *Service) EnrollBiometric(ctx context.Context, userID domain.UserID, rawDeviceLabel string) (domain.BiometricSession, string, error) {
	user, err := s.repo.GetUserByID(ctx, userID)
	if err != nil {
		if errors.Is(err, domain.ErrNotFound) {
			return domain.BiometricSession{}, "", domain.ErrUnauthorized
		}
		return domain.BiometricSession{}, "", err
	}
	if user.Status != domain.UserStatusActive {
		return domain.BiometricSession{}, "", domain.ErrAccountDisabled
	}

	deviceLabel := strings.TrimSpace(rawDeviceLabel)
	if deviceLabel == "" {
		deviceLabel = "Android APK"
	}
	if utf8.RuneCountInString(deviceLabel) > maxDeviceLabelRunes {
		return domain.BiometricSession{}, "", fmt.Errorf("%w: deviceLabel must be at most %d characters", domain.ErrInvalidInput, maxDeviceLabelRunes)
	}

	rawToken, tokenHash, err := GenerateBiometricToken()
	if err != nil {
		return domain.BiometricSession{}, "", err
	}

	now := s.now().UTC()
	expiresAt := now.Add(BiometricSessionTTL)
	sess, err := s.repo.CreateBiometricSession(ctx, userID, tokenHash, deviceLabel, now, expiresAt, maxBiometricSessionsPerUser)
	if err != nil {
		return domain.BiometricSession{}, "", err
	}
	return sess, rawToken, nil
}

// LoginWithBiometric exchanges a valid biometric token for a fresh JWT and slides its 90-day TTL.
func (s *Service) LoginWithBiometric(ctx context.Context, rawToken string) (string, domain.User, error) {
	trimmed := strings.TrimSpace(rawToken)
	if trimmed == "" || len(trimmed) > 256 {
		return "", domain.User{}, domain.ErrUnauthorized
	}

	now := s.now().UTC()
	nextExpiresAt := now.Add(BiometricSessionTTL)
	user, err := s.repo.ConsumeBiometricSession(ctx, HashBiometricToken(trimmed), now, nextExpiresAt)
	if err != nil {
		return "", domain.User{}, err
	}

	jwtToken, err := s.tokens.Sign(user)
	if err != nil {
		return "", domain.User{}, err
	}
	return jwtToken, user, nil
}

// RevokeBiometric deletes a user-owned biometric session idempotently.
func (s *Service) RevokeBiometric(ctx context.Context, userID domain.UserID, sessionID uuid.UUID) error {
	return s.repo.DeleteBiometricSession(ctx, userID, sessionID)
}

func (s *Service) buildInviteURL(rawToken string) string {
	base := s.appBaseURL
	if base == "" {
		base = "http://127.0.0.1:8095"
	}
	return base + "/accept-invite?token=" + url.QueryEscape(rawToken)
}
