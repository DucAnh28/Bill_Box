package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/mailer"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

type memoryAuthRepo struct {
	mu                sync.Mutex
	users             map[uuid.UUID]domain.User
	invites           map[uuid.UUID]domain.UserInvite
	categories        map[uuid.UUID][]domain.DefaultCategorySpec
	biometricSessions map[uuid.UUID]domain.BiometricSession
}

func newMemoryAuthRepo() *memoryAuthRepo {
	return &memoryAuthRepo{
		users:             make(map[uuid.UUID]domain.User),
		invites:           make(map[uuid.UUID]domain.UserInvite),
		categories:        make(map[uuid.UUID][]domain.DefaultCategorySpec),
		biometricSessions: make(map[uuid.UUID]domain.BiometricSession),
	}
}

func (r *memoryAuthRepo) GetUserByID(_ context.Context, userID domain.UserID) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	u, ok := r.users[userID]
	if !ok {
		return domain.User{}, domain.ErrNotFound
	}
	return u, nil
}

func (r *memoryAuthRepo) GetUserByEmail(_ context.Context, email string) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.users {
		if strings.EqualFold(u.Email, email) {
			return u, nil
		}
	}
	return domain.User{}, domain.ErrNotFound
}

func (r *memoryAuthRepo) ListUsers(_ context.Context) ([]domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.User, 0, len(r.users))
	for _, u := range r.users {
		out = append(out, u)
	}
	return out, nil
}

func (r *memoryAuthRepo) CountActiveAdmins(_ context.Context) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, u := range r.users {
		if u.Role == domain.RoleAdmin && u.Status == domain.UserStatusActive {
			n++
		}
	}
	return n, nil
}

func (r *memoryAuthRepo) CreateUserWithDefaultCategories(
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

func (r *memoryAuthRepo) UpdateUserAdminFields(
	_ context.Context,
	userID domain.UserID,
	status *domain.UserStatus,
	role *domain.Role,
) (domain.User, error) {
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

func (r *memoryAuthRepo) CreateInvite(
	_ context.Context,
	email string,
	invitedBy domain.UserID,
	tokenHash string,
	expiresAt time.Time,
) (domain.UserInvite, error) {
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

func (r *memoryAuthRepo) ListInvites(_ context.Context) ([]domain.UserInvite, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.UserInvite, 0, len(r.invites))
	for _, inv := range r.invites {
		out = append(out, inv)
	}
	return out, nil
}

func (r *memoryAuthRepo) DeletePendingInvite(_ context.Context, inviteID uuid.UUID) error {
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

func (r *memoryAuthRepo) AcceptInviteAndCreateUser(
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

func (r *memoryAuthRepo) CreateBiometricSession(
	_ context.Context,
	userID domain.UserID,
	tokenHash, deviceLabel string,
	now, expiresAt time.Time,
	maxPerUser int,
) (domain.BiometricSession, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	nowUTC := now.UTC()
	for id, s := range r.biometricSessions {
		if s.UserID == userID && !s.ExpiresAt.After(nowUTC) {
			delete(r.biometricSessions, id)
		}
	}
	sess := domain.BiometricSession{
		ID:          uuid.New(),
		UserID:      userID,
		TokenHash:   tokenHash,
		DeviceLabel: deviceLabel,
		ExpiresAt:   expiresAt.UTC(),
		LastUsedAt:  nowUTC,
		CreatedAt:   nowUTC,
	}
	r.biometricSessions[sess.ID] = sess
	if maxPerUser > 0 {
		var owned []domain.BiometricSession
		for _, s := range r.biometricSessions {
			if s.UserID == userID {
				owned = append(owned, s)
			}
		}
		for len(owned) > maxPerUser {
			oldestIdx := 0
			for i := 1; i < len(owned); i++ {
				if owned[i].LastUsedAt.Before(owned[oldestIdx].LastUsedAt) {
					oldestIdx = i
				}
			}
			delete(r.biometricSessions, owned[oldestIdx].ID)
			owned = append(owned[:oldestIdx], owned[oldestIdx+1:]...)
		}
	}
	return sess, nil
}

func (r *memoryAuthRepo) ConsumeBiometricSession(
	_ context.Context,
	tokenHash string,
	now, nextExpiresAt time.Time,
) (domain.User, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	nowUTC := now.UTC()
	for id, s := range r.biometricSessions {
		if s.TokenHash != tokenHash {
			continue
		}
		if !s.ExpiresAt.After(nowUTC) {
			delete(r.biometricSessions, id)
			return domain.User{}, domain.ErrUnauthorized
		}
		u, ok := r.users[s.UserID]
		if !ok {
			return domain.User{}, domain.ErrUnauthorized
		}
		if u.Status != domain.UserStatusActive {
			return domain.User{}, domain.ErrAccountDisabled
		}
		s.LastUsedAt = nowUTC
		s.ExpiresAt = nextExpiresAt.UTC()
		r.biometricSessions[id] = s
		return u, nil
	}
	return domain.User{}, domain.ErrUnauthorized
}

func (r *memoryAuthRepo) DeleteBiometricSession(_ context.Context, userID domain.UserID, sessionID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if s, ok := r.biometricSessions[sessionID]; ok && s.UserID == userID {
		delete(r.biometricSessions, sessionID)
	}
	return nil
}

type mockMailer struct {
	mu   sync.Mutex
	sent []mailer.InviteEmail
	err  error
}

func (m *mockMailer) SendInvite(_ context.Context, msg mailer.InviteEmail) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.err != nil {
		return m.err
	}
	m.sent = append(m.sent, msg)
	return nil
}

func (m *mockMailer) LastToken() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.sent) == 0 {
		return ""
	}
	u, err := url.Parse(m.sent[len(m.sent)-1].InviteURL)
	if err != nil {
		return ""
	}
	return u.Query().Get("token")
}

func setupPhase1TestHarness(t *testing.T) (http.Handler, *memoryAuthRepo, *mockMailer, *time.Time, *auth.Service) {
	t.Helper()
	repo := newMemoryAuthRepo()
	mail := &mockMailer{}
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)

	tm, err := auth.NewTokenManager("test-secret-key-at-least-32-bytes!", 24*time.Hour)
	if err != nil {
		t.Fatalf("NewTokenManager: %v", err)
	}
	svc := auth.NewService(repo, tm, mail, "https://billbox.example.com",
		auth.WithBcryptCost(bcrypt.MinCost),
		auth.WithClock(func() time.Time { return now }),
	)

	if err := svc.EnsureBootstrapAdmin(context.Background(), "admin@billbox.local", "Boss Admin", "AdminPass123!"); err != nil {
		t.Fatalf("EnsureBootstrapAdmin: %v", err)
	}

	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{
		DBHealth: stubDBChecker{connected: true},
		Auth:     svc,
	})
	return router, repo, mail, &now, svc
}

func doJSONRequest(t *testing.T, router http.Handler, method, path, bearer string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal request body: %v", err)
		}
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestPhase1AuthAndAdminZeroPeekFlows(t *testing.T) {
	router, repo, mail, nowPtr, _ := setupPhase1TestHarness(t)

	// 1. Unknown fields / malformed JSON rejected with 400.
	rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/login", "", map[string]any{
		"email":    "admin@billbox.local",
		"password": "AdminPass123!",
		"extra":    true,
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on unknown JSON field, got %d", rec.Code)
	}

	// 2. Wrong password returns 401.
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    "admin@billbox.local",
		"password": "WrongPassword!",
	})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on wrong credentials, got %d", rec.Code)
	}

	// 3. Admin login succeeds (case-insensitive email) and never leaks passwordHash.
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    "  ADMIN@billbox.local ",
		"password": "AdminPass123!",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on admin login, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "passwordHash") {
		t.Fatalf("login response leaked passwordHash: %s", rec.Body.String())
	}
	var adminSession authSessionResponse
	if err := json.NewDecoder(rec.Body).Decode(&adminSession); err != nil {
		t.Fatalf("decode login response: %v", err)
	}
	adminToken := adminSession.Token
	if adminSession.User.Role != domain.RoleAdmin || adminToken == "" {
		t.Fatalf("unexpected admin session: %+v", adminSession)
	}

	// 4. GET /api/v1/auth/me validates bearer token.
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/auth/me", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token on /auth/me, got %d", rec.Code)
	}
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/auth/me", adminToken, nil); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /auth/me, got %d", rec.Code)
	}

	// 5. Admin creates an invite (tokenHash omitted from JSON, raw token delivered to Mailer).
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/admin/invites", adminToken, map[string]string{
		"email": "Member@Example.com",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on create invite, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "tokenHash") {
		t.Fatalf("invite response leaked tokenHash: %s", rec.Body.String())
	}
	var createdInv adminInviteResponse
	if err := json.NewDecoder(rec.Body).Decode(&createdInv); err != nil {
		t.Fatalf("decode invite response: %v", err)
	}
	rawInviteToken := mail.LastToken()
	if rawInviteToken == "" {
		t.Fatalf("expected mailer to receive raw invite token")
	}

	// 6. Invitee accepts invite -> 201 Created, receives JWT, default categories seeded.
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/accept-invite", "", map[string]string{
		"token":       rawInviteToken,
		"displayName": "Minh Anh",
		"password":    "MemberPass123!",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on accept-invite, got %d: %s", rec.Code, rec.Body.String())
	}
	var memberSession authSessionResponse
	if err := json.NewDecoder(rec.Body).Decode(&memberSession); err != nil {
		t.Fatalf("decode member session: %v", err)
	}
	memberToken := memberSession.Token
	if memberSession.User.Role != domain.RoleMember {
		t.Fatalf("expected member role, got %s", memberSession.User.Role)
	}
	if len(repo.categories[memberSession.User.ID]) != len(domain.DefaultCategories()) {
		t.Fatalf("expected %d default categories seeded for member", len(domain.DefaultCategories()))
	}

	// 7. Re-using or revoking accepted invite returns 409 Conflict.
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/accept-invite", "", map[string]string{
		"token":       rawInviteToken,
		"displayName": "Replay",
		"password":    "MemberPass123!",
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 on invite replay, got %d", rec.Code)
	}
	rec = doJSONRequest(t, router, http.MethodDelete, "/api/v1/admin/invites/"+createdInv.Invite.ID.String(), adminToken, nil)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 when revoking accepted invite, got %d", rec.Code)
	}

	// 8. Member cannot access any /api/v1/admin/* endpoint (403 Forbidden).
	for _, tc := range []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, "/api/v1/admin/invites", nil},
		{http.MethodPost, "/api/v1/admin/invites", map[string]string{"email": "other@example.com"}},
		{http.MethodGet, "/api/v1/admin/users", nil},
		{http.MethodPatch, "/api/v1/admin/users/" + adminSession.User.ID.String(), map[string]string{"status": "disabled"}},
	} {
		rec = doJSONRequest(t, router, tc.method, tc.path, memberToken, tc.body)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("member %s %s expected 403, got %d", tc.method, tc.path, rec.Code)
		}
	}

	// 9. Admin lists invites & users cleanly.
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/admin/invites", adminToken, nil); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on list invites, got %d", rec.Code)
	}
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/admin/users", adminToken, nil); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on list users, got %d", rec.Code)
	}

	// 10. Pending invite revocation (204) and missing revoke (404).
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/admin/invites", adminToken, map[string]string{
		"email": "revoke@example.com",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on second invite, got %d", rec.Code)
	}
	var secondInv adminInviteResponse
	_ = json.NewDecoder(rec.Body).Decode(&secondInv)
	if rec := doJSONRequest(t, router, http.MethodDelete, "/api/v1/admin/invites/"+secondInv.Invite.ID.String(), adminToken, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 on revoke pending invite, got %d", rec.Code)
	}
	if rec := doJSONRequest(t, router, http.MethodDelete, "/api/v1/admin/invites/"+secondInv.Invite.ID.String(), adminToken, nil); rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 on deleting missing invite, got %d", rec.Code)
	}

	// 11. Expired invite returns 410 Gone.
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/admin/invites", adminToken, map[string]string{
		"email": "expire@example.com",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on expire invite, got %d", rec.Code)
	}
	expiredToken := mail.LastToken()
	*nowPtr = nowPtr.Add(49 * time.Hour)
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/accept-invite", "", map[string]string{
		"token":       expiredToken,
		"displayName": "Late User",
		"password":    "LatePass123!",
	})
	if rec.Code != http.StatusGone {
		t.Fatalf("expected 410 Gone on expired invite, got %d", rec.Code)
	}

	// 12. Mailer failure rolls back pending invite and returns 502.
	mail.err = errors.New("gmail unavailable")
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/admin/invites", adminToken, map[string]string{
		"email": "failmail@example.com",
	})
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 on mailer failure, got %d", rec.Code)
	}
	for _, inv := range repo.invites {
		if inv.Email == "failmail@example.com" {
			t.Fatalf("expected failed-mail invite to be rolled back")
		}
	}
	mail.err = nil

	// 13. Self-disable / last-active-admin guard returns 400.
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/admin/users/"+adminSession.User.ID.String(), adminToken, map[string]string{
		"status": "disabled",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on admin self-disable, got %d", rec.Code)
	}

	// 14. Immediate revocation when member is disabled (login -> 403, active JWT -> 401).
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/admin/users/"+memberSession.User.ID.String(), adminToken, map[string]string{
		"status": "disabled",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 disabling member, got %d: %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/auth/me", memberToken, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected immediate 401 on disabled member JWT, got %d", rec.Code)
	}
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    "member@example.com",
		"password": "MemberPass123!",
	})
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on disabled member login, got %d", rec.Code)
	}

	// 15. Re-enable member, promote to admin, issue second admin JWT, then demote -> immediate 403 on /admin/*.
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/admin/users/"+memberSession.User.ID.String(), adminToken, map[string]string{
		"status": "active",
		"role":   "admin",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 promoting member, got %d", rec.Code)
	}
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    "member@example.com",
		"password": "MemberPass123!",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 logging in promoted admin, got %d", rec.Code)
	}
	var promotedSession authSessionResponse
	_ = json.NewDecoder(rec.Body).Decode(&promotedSession)

	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/admin/users/"+memberSession.User.ID.String(), adminToken, map[string]string{
		"role": "member",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 demoting second admin, got %d", rec.Code)
	}
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/admin/users", promotedSession.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected immediate 403 on demoted admin's old JWT, got %d", rec.Code)
	}
}

func TestAuthUnavailableReturns503WhenUnconfigured(t *testing.T) {
	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{})

	rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    "a@b.com",
		"password": "password123",
	})
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on unconfigured auth login, got %d", rec.Code)
	}

	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/auth/me", "some-token", nil)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on unconfigured /auth/me, got %d", rec.Code)
	}
}

func TestBiometricHTTPFlowAndTenantIsolation(t *testing.T) {
	router, repo, mail, _, _ := setupPhase1TestHarness(t)

	// 1. Admin logs in and enrolls a biometric device token -> 201 Created.
	rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    "admin@billbox.local",
		"password": "AdminPass123!",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("admin login: %d", rec.Code)
	}
	var adminSess authSessionResponse
	_ = json.NewDecoder(rec.Body).Decode(&adminSess)

	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/biometric/enroll", adminSess.Token, map[string]string{
		"deviceLabel": "Android APK",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 on biometric enroll, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "tokenHash") {
		t.Fatalf("enroll response leaked tokenHash: %s", rec.Body.String())
	}
	var enrolled biometricEnrollResponse
	if err := json.NewDecoder(rec.Body).Decode(&enrolled); err != nil {
		t.Fatalf("decode enroll response: %v", err)
	}
	if enrolled.SessionID == uuid.Nil || enrolled.BiometricToken == "" {
		t.Fatalf("unexpected enroll payload: %+v", enrolled)
	}

	// 2. Public /auth/biometric/login exchanges token for a valid JWT usable on /auth/me.
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/biometric/login", "", map[string]string{
		"biometricToken": enrolled.BiometricToken,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on biometric login, got %d: %s", rec.Code, rec.Body.String())
	}
	var bioSess authSessionResponse
	_ = json.NewDecoder(rec.Body).Decode(&bioSess)
	if bioSess.User.ID != adminSess.User.ID || bioSess.Token == "" {
		t.Fatalf("unexpected biometric login response: %+v", bioSess)
	}
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/auth/me", bioSess.Token, nil); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /auth/me with biometric JWT, got %d", rec.Code)
	}

	// 3. Another user cannot revoke admin's biometric session.
	_ = doJSONRequest(t, router, http.MethodPost, "/api/v1/admin/invites", adminSess.Token, map[string]string{
		"email": "member-bio@example.com",
	})
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/accept-invite", "", map[string]string{
		"token":       mail.LastToken(),
		"displayName": "Member Bio",
		"password":    "MemberPass123!",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("accept invite: %d", rec.Code)
	}
	var memberSess authSessionResponse
	_ = json.NewDecoder(rec.Body).Decode(&memberSess)

	rec = doJSONRequest(t, router, http.MethodDelete, "/api/v1/auth/biometric/"+enrolled.SessionID.String(), memberSess.Token, nil)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("expected idempotent 204 on cross-tenant delete, got %d", rec.Code)
	}
	if _, ok := repo.biometricSessions[enrolled.SessionID]; !ok {
		t.Fatalf("cross-tenant delete must not remove admin's biometric session")
	}

	// 4. Owner revokes session -> 204 and subsequent biometric login returns 401.
	rec = doJSONRequest(t, router, http.MethodDelete, "/api/v1/auth/biometric/"+enrolled.SessionID.String(), adminSess.Token, nil)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 on owner biometric delete, got %d", rec.Code)
	}
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/auth/biometric/login", "", map[string]string{
		"biometricToken": enrolled.BiometricToken,
	})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after biometric revoke, got %d", rec.Code)
	}
}
