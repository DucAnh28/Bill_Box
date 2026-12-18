package db

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// AuthRepo implements auth.Repository against the configured schema-isolated PostgreSQL Store.
// Admin methods touch strictly users and user_invites (Zero-Peek Privacy).
type AuthRepo struct {
	store *Store
}

// NewAuthRepo constructs an AuthRepo backed by *Store.
func NewAuthRepo(store *Store) *AuthRepo {
	return &AuthRepo{store: store}
}

func (r *AuthRepo) GetUserByID(ctx context.Context, userID domain.UserID) (domain.User, error) {
	row := r.store.Pool.QueryRow(ctx, `
		SELECT id, email, display_name, password_hash, role, status, created_at, updated_at
		FROM users
		WHERE id = $1
	`, userID)

	u, err := scanUser(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.User{}, domain.ErrNotFound
	}
	return u, err
}

func (r *AuthRepo) GetUserByEmail(ctx context.Context, email string) (domain.User, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	row := r.store.Pool.QueryRow(ctx, `
		SELECT id, email, display_name, password_hash, role, status, created_at, updated_at
		FROM users
		WHERE LOWER(email) = $1
		LIMIT 1
	`, normalized)

	u, err := scanUser(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.User{}, domain.ErrNotFound
	}
	return u, err
}

func (r *AuthRepo) ListUsers(ctx context.Context) ([]domain.User, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT id, email, display_name, password_hash, role, status, created_at, updated_at
		FROM users
		ORDER BY created_at ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("list users: %w", err)
	}
	defer rows.Close()

	users := make([]domain.User, 0)
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, fmt.Errorf("scan user: %w", err)
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate users: %w", err)
	}
	return users, nil
}

func (r *AuthRepo) CountActiveAdmins(ctx context.Context) (int, error) {
	var count int
	err := r.store.Pool.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM users
		WHERE role = 'admin' AND status = 'active'
	`).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("count active admins: %w", err)
	}
	return count, nil
}

func (r *AuthRepo) CreateUserWithDefaultCategories(
	ctx context.Context,
	userID domain.UserID,
	email string,
	displayName string,
	passwordHash string,
	role domain.Role,
	defaults []domain.DefaultCategorySpec,
) (domain.User, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return domain.User{}, fmt.Errorf("begin create user tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	normalizedEmail := strings.ToLower(strings.TrimSpace(email))
	row := tx.QueryRow(ctx, `
		INSERT INTO users (id, email, display_name, password_hash, role, status)
		VALUES ($1, $2, $3, $4, $5, 'active')
		RETURNING id, email, display_name, password_hash, role, status, created_at, updated_at
	`, userID, normalizedEmail, displayName, passwordHash, string(role))

	u, err := scanUser(row)
	if err != nil {
		if isUniqueViolation(err) {
			return domain.User{}, domain.ErrEmailAlreadyRegistered
		}
		return domain.User{}, fmt.Errorf("insert user: %w", err)
	}

	if err := seedDefaultCategoriesTx(ctx, u.ID, tx, defaults); err != nil {
		return domain.User{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return domain.User{}, fmt.Errorf("commit create user tx: %w", err)
	}
	return u, nil
}

func (r *AuthRepo) UpdateUserAdminFields(
	ctx context.Context,
	userID domain.UserID,
	status *domain.UserStatus,
	role *domain.Role,
) (domain.User, error) {
	setClauses := []string{"updated_at = NOW()"}
	args := []any{userID}

	if status != nil {
		args = append(args, string(*status))
		setClauses = append(setClauses, fmt.Sprintf("status = $%d", len(args)))
	}
	if role != nil {
		args = append(args, string(*role))
		setClauses = append(setClauses, fmt.Sprintf("role = $%d", len(args)))
	}

	query := fmt.Sprintf(`
		UPDATE users
		SET %s
		WHERE id = $1
		RETURNING id, email, display_name, password_hash, role, status, created_at, updated_at
	`, strings.Join(setClauses, ", "))

	u, err := scanUser(r.store.Pool.QueryRow(ctx, query, args...))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.User{}, domain.ErrNotFound
	}
	return u, err
}

func (r *AuthRepo) CreateInvite(
	ctx context.Context,
	email string,
	invitedBy domain.UserID,
	tokenHash string,
	expiresAt time.Time,
) (domain.UserInvite, error) {
	normalizedEmail := strings.ToLower(strings.TrimSpace(email))
	row := r.store.Pool.QueryRow(ctx, `
		INSERT INTO user_invites (email, invited_by, token_hash, expires_at)
		VALUES ($1, $2, $3, $4)
		RETURNING id, email, invited_by, token_hash, expires_at, accepted_at, created_at
	`, normalizedEmail, invitedBy, tokenHash, expiresAt.UTC())

	inv, err := scanInvite(row)
	if err != nil {
		return domain.UserInvite{}, fmt.Errorf("insert invite: %w", err)
	}
	return inv, nil
}

func (r *AuthRepo) ListInvites(ctx context.Context) ([]domain.UserInvite, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT id, email, invited_by, token_hash, expires_at, accepted_at, created_at
		FROM user_invites
		ORDER BY created_at DESC
	`)
	if err != nil {
		return nil, fmt.Errorf("list invites: %w", err)
	}
	defer rows.Close()

	invites := make([]domain.UserInvite, 0)
	for rows.Next() {
		inv, err := scanInvite(rows)
		if err != nil {
			return nil, fmt.Errorf("scan invite: %w", err)
		}
		invites = append(invites, inv)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate invites: %w", err)
	}
	return invites, nil
}

func (r *AuthRepo) DeletePendingInvite(ctx context.Context, inviteID uuid.UUID) error {
	tag, err := r.store.Pool.Exec(ctx, `
		DELETE FROM user_invites
		WHERE id = $1 AND accepted_at IS NULL
	`, inviteID)
	if err != nil {
		return fmt.Errorf("delete pending invite: %w", err)
	}
	if tag.RowsAffected() > 0 {
		return nil
	}

	var acceptedAt *time.Time
	err = r.store.Pool.QueryRow(ctx, `
		SELECT accepted_at
		FROM user_invites
		WHERE id = $1
	`, inviteID).Scan(&acceptedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("check invite state: %w", err)
	}
	if acceptedAt != nil {
		return domain.ErrInviteAlreadyAccepted
	}
	return domain.ErrNotFound
}

func (r *AuthRepo) AcceptInviteAndCreateUser(
	ctx context.Context,
	tokenHash string,
	displayName string,
	passwordHash string,
	now time.Time,
	defaults []domain.DefaultCategorySpec,
) (domain.User, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return domain.User{}, fmt.Errorf("begin accept invite tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	nowUTC := now.UTC()
	var inviteID uuid.UUID
	var inviteEmail string
	err = tx.QueryRow(ctx, `
		UPDATE user_invites
		SET accepted_at = $1
		WHERE token_hash = $2 AND accepted_at IS NULL AND expires_at > $1
		RETURNING id, email
	`, nowUTC, tokenHash).Scan(&inviteID, &inviteEmail)
	if errors.Is(err, pgx.ErrNoRows) {
		var expiresAt time.Time
		var acceptedAt *time.Time
		lookupErr := tx.QueryRow(ctx, `
			SELECT expires_at, accepted_at
			FROM user_invites
			WHERE token_hash = $1
		`, tokenHash).Scan(&expiresAt, &acceptedAt)
		if errors.Is(lookupErr, pgx.ErrNoRows) {
			return domain.User{}, domain.ErrInviteInvalid
		}
		if lookupErr != nil {
			return domain.User{}, fmt.Errorf("lookup invite: %w", lookupErr)
		}
		if acceptedAt != nil {
			return domain.User{}, domain.ErrInviteAlreadyAccepted
		}
		if !expiresAt.After(nowUTC) {
			return domain.User{}, domain.ErrInviteExpired
		}
		return domain.User{}, domain.ErrInviteAlreadyAccepted
	}
	if err != nil {
		return domain.User{}, fmt.Errorf("claim invite: %w", err)
	}

	userID := uuid.New()
	normalizedEmail := strings.ToLower(strings.TrimSpace(inviteEmail))
	u, err := scanUser(tx.QueryRow(ctx, `
		INSERT INTO users (id, email, display_name, password_hash, role, status)
		VALUES ($1, $2, $3, $4, 'member', 'active')
		RETURNING id, email, display_name, password_hash, role, status, created_at, updated_at
	`, userID, normalizedEmail, displayName, passwordHash))
	if err != nil {
		if isUniqueViolation(err) {
			return domain.User{}, domain.ErrEmailAlreadyRegistered
		}
		return domain.User{}, fmt.Errorf("insert accepted user: %w", err)
	}

	if err := seedDefaultCategoriesTx(ctx, u.ID, tx, defaults); err != nil {
		return domain.User{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return domain.User{}, fmt.Errorf("commit accept invite tx: %w", err)
	}
	return u, nil
}

func (r *AuthRepo) CreateBiometricSession(
	ctx context.Context,
	userID domain.UserID,
	tokenHash string,
	deviceLabel string,
	now time.Time,
	expiresAt time.Time,
	maxPerUser int,
) (domain.BiometricSession, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return domain.BiometricSession{}, fmt.Errorf("begin create biometric session tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	nowUTC := now.UTC()
	if _, err := tx.Exec(ctx, `
		DELETE FROM user_biometric_sessions
		WHERE user_id = $1 AND expires_at <= $2
	`, userID, nowUTC); err != nil {
		return domain.BiometricSession{}, fmt.Errorf("prune expired biometric sessions: %w", err)
	}

	var sess domain.BiometricSession
	err = tx.QueryRow(ctx, `
		INSERT INTO user_biometric_sessions (user_id, token_hash, device_label, expires_at, last_used_at, created_at)
		VALUES ($1, $2, $3, $4, $5, $5)
		RETURNING id, user_id, token_hash, device_label, expires_at, last_used_at, created_at
	`, userID, tokenHash, deviceLabel, expiresAt.UTC(), nowUTC).Scan(
		&sess.ID,
		&sess.UserID,
		&sess.TokenHash,
		&sess.DeviceLabel,
		&sess.ExpiresAt,
		&sess.LastUsedAt,
		&sess.CreatedAt,
	)
	if err != nil {
		return domain.BiometricSession{}, fmt.Errorf("insert biometric session: %w", err)
	}

	if maxPerUser > 0 {
		if _, err := tx.Exec(ctx, `
			DELETE FROM user_biometric_sessions
			WHERE user_id = $1
			  AND id NOT IN (
			    SELECT id FROM user_biometric_sessions
			    WHERE user_id = $1
			    ORDER BY last_used_at DESC, created_at DESC
			    LIMIT $2
			  )
		`, userID, maxPerUser); err != nil {
			return domain.BiometricSession{}, fmt.Errorf("cap biometric sessions: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return domain.BiometricSession{}, fmt.Errorf("commit create biometric session tx: %w", err)
	}
	return sess, nil
}

func (r *AuthRepo) ConsumeBiometricSession(
	ctx context.Context,
	tokenHash string,
	now time.Time,
	nextExpiresAt time.Time,
) (domain.User, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return domain.User{}, fmt.Errorf("begin consume biometric session tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var sessionID uuid.UUID
	var expiresAt time.Time
	var u domain.User
	var role, status string
	err = tx.QueryRow(ctx, `
		SELECT s.id, s.expires_at, u.id, u.email, u.display_name, u.password_hash, u.role, u.status, u.created_at, u.updated_at
		FROM user_biometric_sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1
		FOR UPDATE OF s
	`, tokenHash).Scan(
		&sessionID,
		&expiresAt,
		&u.ID,
		&u.Email,
		&u.DisplayName,
		&u.PasswordHash,
		&role,
		&status,
		&u.CreatedAt,
		&u.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.User{}, domain.ErrUnauthorized
	}
	if err != nil {
		return domain.User{}, fmt.Errorf("lookup biometric session: %w", err)
	}
	u.Role = domain.Role(role)
	u.Status = domain.UserStatus(status)

	nowUTC := now.UTC()
	if !expiresAt.After(nowUTC) {
		if _, delErr := tx.Exec(ctx, `
			DELETE FROM user_biometric_sessions
			WHERE id = $1 AND user_id = $2
		`, sessionID, u.ID); delErr != nil {
			return domain.User{}, fmt.Errorf("delete expired biometric session: %w", delErr)
		}
		if commitErr := tx.Commit(ctx); commitErr != nil {
			return domain.User{}, fmt.Errorf("commit expired biometric session cleanup: %w", commitErr)
		}
		return domain.User{}, domain.ErrUnauthorized
	}

	if u.Status != domain.UserStatusActive {
		return domain.User{}, domain.ErrAccountDisabled
	}

	if _, err := tx.Exec(ctx, `
		UPDATE user_biometric_sessions
		SET last_used_at = $1, expires_at = $2
		WHERE id = $3 AND user_id = $4
	`, nowUTC, nextExpiresAt.UTC(), sessionID, u.ID); err != nil {
		return domain.User{}, fmt.Errorf("refresh biometric session: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return domain.User{}, fmt.Errorf("commit consume biometric session tx: %w", err)
	}
	return u, nil
}

func (r *AuthRepo) DeleteBiometricSession(ctx context.Context, userID domain.UserID, sessionID uuid.UUID) error {
	if _, err := r.store.Pool.Exec(ctx, `
		DELETE FROM user_biometric_sessions
		WHERE user_id = $1 AND id = $2
	`, userID, sessionID); err != nil {
		return fmt.Errorf("delete biometric session: %w", err)
	}
	return nil
}

// seedDefaultCategoriesTx inserts starter categories scoped strictly to userID.
func seedDefaultCategoriesTx(
	ctx context.Context,
	userID domain.UserID,
	tx pgx.Tx,
	defaults []domain.DefaultCategorySpec,
) error {
	for _, cat := range defaults {
		if _, err := tx.Exec(ctx, `
			INSERT INTO categories (user_id, name, type, icon, color, is_default)
			VALUES ($1, $2, $3, $4, $5, TRUE)
			ON CONFLICT (user_id, type, LOWER(name)) DO NOTHING
		`, userID, cat.Name, string(cat.Type), cat.Icon, cat.Color); err != nil {
			return fmt.Errorf("seed default category %q: %w", cat.Name, err)
		}
	}
	return nil
}

func scanUser(row pgx.Row) (domain.User, error) {
	var u domain.User
	var role, status string
	if err := row.Scan(
		&u.ID,
		&u.Email,
		&u.DisplayName,
		&u.PasswordHash,
		&role,
		&status,
		&u.CreatedAt,
		&u.UpdatedAt,
	); err != nil {
		return domain.User{}, err
	}
	u.Role = domain.Role(role)
	u.Status = domain.UserStatus(status)
	return u, nil
}

func scanInvite(row pgx.Row) (domain.UserInvite, error) {
	var inv domain.UserInvite
	if err := row.Scan(
		&inv.ID,
		&inv.Email,
		&inv.InvitedBy,
		&inv.TokenHash,
		&inv.ExpiresAt,
		&inv.AcceptedAt,
		&inv.CreatedAt,
	); err != nil {
		return domain.UserInvite{}, err
	}
	return inv, nil
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
