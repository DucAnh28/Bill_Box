package db

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// LedgerRepo implements ledger.Repository inside DB_SCHEMA with strict WHERE user_id = $1 scoping.
type LedgerRepo struct {
	store *Store
}

// NewLedgerRepo constructs a LedgerRepo backed by *Store.
func NewLedgerRepo(store *Store) *LedgerRepo {
	return &LedgerRepo{store: store}
}

func (r *LedgerRepo) ListCategories(ctx context.Context, userID domain.UserID, txType *domain.TransactionType) ([]domain.Category, error) {
	where := []string{"user_id = $1"}
	args := []any{userID}
	if txType != nil {
		args = append(args, string(*txType))
		where = append(where, fmt.Sprintf("type = $%d", len(args)))
	}

	query := fmt.Sprintf(`
		SELECT id, user_id, name, type, icon, color, is_default, created_at
		FROM categories
		WHERE %s
		ORDER BY type ASC, is_default DESC, LOWER(name) ASC
	`, strings.Join(where, " AND "))

	rows, err := r.store.Pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list categories: %w", err)
	}
	defer rows.Close()

	items := make([]domain.Category, 0)
	for rows.Next() {
		cat, err := scanCategory(rows)
		if err != nil {
			return nil, fmt.Errorf("scan category: %w", err)
		}
		items = append(items, cat)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate categories: %w", err)
	}
	return items, nil
}

func (r *LedgerRepo) GetCategory(ctx context.Context, userID domain.UserID, categoryID uuid.UUID) (domain.Category, error) {
	row := r.store.Pool.QueryRow(ctx, `
		SELECT id, user_id, name, type, icon, color, is_default, created_at
		FROM categories
		WHERE user_id = $1 AND id = $2
	`, userID, categoryID)

	cat, err := scanCategory(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Category{}, domain.ErrNotFound
	}
	return cat, err
}

func (r *LedgerRepo) CreateCategory(ctx context.Context, userID domain.UserID, input ledger.CreateCategoryInput) (domain.Category, error) {
	row := r.store.Pool.QueryRow(ctx, `
		INSERT INTO categories (user_id, name, type, icon, color, is_default)
		VALUES ($1, $2, $3, $4, $5, FALSE)
		RETURNING id, user_id, name, type, icon, color, is_default, created_at
	`, userID, input.Name, string(input.Type), input.Icon, input.Color)

	cat, err := scanCategory(row)
	if err != nil {
		if isUniqueViolation(err) {
			return domain.Category{}, domain.ErrCategoryNameExists
		}
		return domain.Category{}, fmt.Errorf("insert category: %w", err)
	}
	return cat, nil
}

func (r *LedgerRepo) UpdateCategory(
	ctx context.Context,
	userID domain.UserID,
	categoryID uuid.UUID,
	input ledger.UpdateCategoryInput,
) (domain.Category, error) {
	setClauses := make([]string, 0, 3)
	args := []any{userID, categoryID}

	if input.Name != nil {
		args = append(args, *input.Name)
		setClauses = append(setClauses, fmt.Sprintf("name = $%d", len(args)))
	}
	if input.Icon != nil {
		args = append(args, *input.Icon)
		setClauses = append(setClauses, fmt.Sprintf("icon = $%d", len(args)))
	}
	if input.Color != nil {
		args = append(args, *input.Color)
		setClauses = append(setClauses, fmt.Sprintf("color = $%d", len(args)))
	}
	if len(setClauses) == 0 {
		return domain.Category{}, domain.ErrInvalidInput
	}

	query := fmt.Sprintf(`
		UPDATE categories
		SET %s
		WHERE user_id = $1 AND id = $2
		RETURNING id, user_id, name, type, icon, color, is_default, created_at
	`, strings.Join(setClauses, ", "))

	cat, err := scanCategory(r.store.Pool.QueryRow(ctx, query, args...))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.Category{}, domain.ErrNotFound
		}
		if isUniqueViolation(err) {
			return domain.Category{}, domain.ErrCategoryNameExists
		}
		return domain.Category{}, fmt.Errorf("update category: %w", err)
	}
	return cat, nil
}

func (r *LedgerRepo) DeleteCategory(ctx context.Context, userID domain.UserID, categoryID uuid.UUID) error {
	tag, err := r.store.Pool.Exec(ctx, `
		DELETE FROM categories
		WHERE user_id = $1 AND id = $2
	`, userID, categoryID)
	if err != nil {
		return fmt.Errorf("delete category: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func (r *LedgerRepo) ListTransactions(ctx context.Context, userID domain.UserID, filter ledger.TransactionFilter) ([]domain.Transaction, error) {
	where := []string{"user_id = $1"}
	args := []any{userID}

	if filter.From != nil {
		args = append(args, filter.From.UTC())
		where = append(where, fmt.Sprintf("occurred_at >= $%d", len(args)))
	}
	if filter.To != nil {
		args = append(args, filter.To.UTC())
		where = append(where, fmt.Sprintf("occurred_at <= $%d", len(args)))
	}
	if filter.Type != nil {
		args = append(args, string(*filter.Type))
		where = append(where, fmt.Sprintf("type = $%d", len(args)))
	}
	if filter.Status != nil {
		args = append(args, string(*filter.Status))
		where = append(where, fmt.Sprintf("status = $%d", len(args)))
	}
	if filter.Uncategorized {
		where = append(where, "category_id IS NULL")
	} else if filter.CategoryID != nil {
		args = append(args, *filter.CategoryID)
		where = append(where, fmt.Sprintf("category_id = $%d", len(args)))
	}
	if filter.Query != "" {
		pattern := "%" + escapeLikePattern(filter.Query) + "%"
		args = append(args, pattern)
		where = append(where, fmt.Sprintf(`(merchant_or_counterparty ILIKE $%d ESCAPE '\' OR note ILIKE $%d ESCAPE '\')`, len(args), len(args)))
	}
	if filter.Cursor != nil {
		args = append(args, filter.Cursor.OccurredAt.UTC())
		tsIdx := len(args)
		args = append(args, filter.Cursor.ID)
		idIdx := len(args)
		where = append(where, fmt.Sprintf("(occurred_at < $%d OR (occurred_at = $%d AND id < $%d))", tsIdx, tsIdx, idIdx))
	}

	args = append(args, filter.Limit+1)
	limitIdx := len(args)

	query := fmt.Sprintf(`
		SELECT id, user_id, category_id, type, status, amount_vnd, merchant_or_counterparty, note, occurred_at, attachment_id, created_at, updated_at
		FROM transactions
		WHERE %s
		ORDER BY occurred_at DESC, id DESC
		LIMIT $%d
	`, strings.Join(where, " AND "), limitIdx)

	rows, err := r.store.Pool.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list transactions: %w", err)
	}
	defer rows.Close()

	items := make([]domain.Transaction, 0)
	for rows.Next() {
		tx, err := scanTransaction(rows)
		if err != nil {
			return nil, fmt.Errorf("scan transaction: %w", err)
		}
		items = append(items, tx)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate transactions: %w", err)
	}
	return items, nil
}

func (r *LedgerRepo) GetTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID) (domain.Transaction, error) {
	row := r.store.Pool.QueryRow(ctx, `
		SELECT id, user_id, category_id, type, status, amount_vnd, merchant_or_counterparty, note, occurred_at, attachment_id, created_at, updated_at
		FROM transactions
		WHERE user_id = $1 AND id = $2
	`, userID, txID)

	tx, err := scanTransaction(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, domain.ErrNotFound
	}
	return tx, err
}

func (r *LedgerRepo) CreateTransaction(ctx context.Context, userID domain.UserID, input ledger.CreateTransactionInput) (domain.Transaction, error) {
	cols := []string{"user_id", "type", "status", "amount_vnd", "merchant_or_counterparty", "note", "occurred_at"}
	placeholders := []string{"$1", "$2", "$3", "$4", "$5", "$6", "$7"}
	args := []any{
		userID,
		string(input.Type),
		string(input.Status),
		input.AmountVND,
		input.MerchantOrCounterparty,
		input.Note,
		input.OccurredAt.UTC(),
	}

	if input.CategoryID != nil {
		args = append(args, *input.CategoryID)
		cols = append(cols, "category_id")
		placeholders = append(placeholders, fmt.Sprintf("$%d", len(args)))
	}

	query := fmt.Sprintf(`
		INSERT INTO transactions (%s)
		VALUES (%s)
		RETURNING id, user_id, category_id, type, status, amount_vnd, merchant_or_counterparty, note, occurred_at, attachment_id, created_at, updated_at
	`, strings.Join(cols, ", "), strings.Join(placeholders, ", "))

	tx, err := scanTransaction(r.store.Pool.QueryRow(ctx, query, args...))
	if err != nil {
		return domain.Transaction{}, fmt.Errorf("insert transaction: %w", err)
	}
	return tx, nil
}

func (r *LedgerRepo) UpdateTransaction(
	ctx context.Context,
	userID domain.UserID,
	txID uuid.UUID,
	input ledger.UpdateTransactionInput,
) (domain.Transaction, error) {
	setClauses := []string{"updated_at = NOW()"}
	args := []any{userID, txID}

	if input.Type != nil {
		args = append(args, string(*input.Type))
		setClauses = append(setClauses, fmt.Sprintf("type = $%d", len(args)))
	}
	if input.AmountVND != nil {
		args = append(args, *input.AmountVND)
		setClauses = append(setClauses, fmt.Sprintf("amount_vnd = $%d", len(args)))
	}
	if input.CategoryIDSet {
		if input.CategoryID == nil {
			setClauses = append(setClauses, "category_id = NULL")
		} else {
			args = append(args, *input.CategoryID)
			setClauses = append(setClauses, fmt.Sprintf("category_id = $%d", len(args)))
		}
	}
	if input.MerchantOrCounterparty != nil {
		args = append(args, *input.MerchantOrCounterparty)
		setClauses = append(setClauses, fmt.Sprintf("merchant_or_counterparty = $%d", len(args)))
	}
	if input.Note != nil {
		args = append(args, *input.Note)
		setClauses = append(setClauses, fmt.Sprintf("note = $%d", len(args)))
	}
	if input.OccurredAt != nil {
		args = append(args, input.OccurredAt.UTC())
		setClauses = append(setClauses, fmt.Sprintf("occurred_at = $%d", len(args)))
	}
	if input.Status != nil {
		args = append(args, string(*input.Status))
		setClauses = append(setClauses, fmt.Sprintf("status = $%d", len(args)))
	}

	query := fmt.Sprintf(`
		UPDATE transactions
		SET %s
		WHERE user_id = $1 AND id = $2
		RETURNING id, user_id, category_id, type, status, amount_vnd, merchant_or_counterparty, note, occurred_at, attachment_id, created_at, updated_at
	`, strings.Join(setClauses, ", "))

	tx, err := scanTransaction(r.store.Pool.QueryRow(ctx, query, args...))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, domain.ErrNotFound
	}
	if err != nil {
		return domain.Transaction{}, fmt.Errorf("update transaction: %w", err)
	}
	return tx, nil
}

func (r *LedgerRepo) DeleteTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID) error {
	tag, err := r.store.Pool.Exec(ctx, `
		DELETE FROM transactions
		WHERE user_id = $1 AND id = $2
	`, userID, txID)
	if err != nil {
		return fmt.Errorf("delete transaction: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func (r *LedgerRepo) SumConfirmedByMonth(ctx context.Context, userID domain.UserID, startUTC, endUTC time.Time) ([]ledger.MonthlyBucketTotal, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT TO_CHAR(occurred_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') AS month_key,
		       type,
		       COALESCE(SUM(amount_vnd), 0)::BIGINT AS total_vnd
		FROM transactions
		WHERE user_id = $1
		  AND status = 'confirmed'
		  AND occurred_at >= $2
		  AND occurred_at < $3
		GROUP BY month_key, type
		ORDER BY month_key ASC
	`, userID, startUTC.UTC(), endUTC.UTC())
	if err != nil {
		return nil, fmt.Errorf("sum confirmed by month: %w", err)
	}
	defer rows.Close()

	buckets := make([]ledger.MonthlyBucketTotal, 0)
	for rows.Next() {
		var b ledger.MonthlyBucketTotal
		var typ string
		if err := rows.Scan(&b.Month, &typ, &b.TotalVND); err != nil {
			return nil, fmt.Errorf("scan monthly bucket: %w", err)
		}
		b.Type = domain.TransactionType(typ)
		buckets = append(buckets, b)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate monthly buckets: %w", err)
	}
	return buckets, nil
}

func (r *LedgerRepo) SummarizeDrafts(ctx context.Context, userID domain.UserID) (ledger.DraftAggregate, error) {
	var agg ledger.DraftAggregate
	err := r.store.Pool.QueryRow(ctx, `
		SELECT COUNT(*)::INT, COALESCE(SUM(amount_vnd), 0)::BIGINT
		FROM transactions
		WHERE user_id = $1 AND status = 'draft_ai'
	`, userID).Scan(&agg.Count, &agg.TotalVND)
	if err != nil {
		return ledger.DraftAggregate{}, fmt.Errorf("summarize drafts: %w", err)
	}
	return agg, nil
}

func (r *LedgerRepo) SumConfirmedExpensesByCategory(
	ctx context.Context,
	userID domain.UserID,
	startUTC, endUTC time.Time,
) ([]domain.CategorySpendSummary, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT t.category_id,
		       COALESCE(c.name, 'Chưa phân loại') AS category_name,
		       COALESCE(c.color, '#8E7CA0') AS category_color,
		       COALESCE(SUM(t.amount_vnd), 0)::BIGINT AS total_vnd
		FROM transactions t
		LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
		WHERE t.user_id = $1
		  AND t.status = 'confirmed'
		  AND t.type = 'expense'
		  AND t.occurred_at >= $2
		  AND t.occurred_at < $3
		GROUP BY t.category_id, c.name, c.color
		ORDER BY total_vnd DESC, category_name ASC
	`, userID, startUTC.UTC(), endUTC.UTC())
	if err != nil {
		return nil, fmt.Errorf("sum expenses by category: %w", err)
	}
	defer rows.Close()

	items := make([]domain.CategorySpendSummary, 0)
	for rows.Next() {
		var item domain.CategorySpendSummary
		if err := rows.Scan(&item.CategoryID, &item.CategoryName, &item.Color, &item.TotalVND); err != nil {
			return nil, fmt.Errorf("scan category spend summary: %w", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate category spend summaries: %w", err)
	}
	return items, nil
}

func scanCategory(row pgx.Row) (domain.Category, error) {
	var c domain.Category
	var typ string
	if err := row.Scan(
		&c.ID,
		&c.UserID,
		&c.Name,
		&typ,
		&c.Icon,
		&c.Color,
		&c.IsDefault,
		&c.CreatedAt,
	); err != nil {
		return domain.Category{}, err
	}
	c.Type = domain.TransactionType(typ)
	return c, nil
}

func scanTransaction(row pgx.Row) (domain.Transaction, error) {
	var tx domain.Transaction
	var typ, status string
	if err := row.Scan(
		&tx.ID,
		&tx.UserID,
		&tx.CategoryID,
		&typ,
		&status,
		&tx.AmountVND,
		&tx.MerchantOrCounterparty,
		&tx.Note,
		&tx.OccurredAt,
		&tx.AttachmentID,
		&tx.CreatedAt,
		&tx.UpdatedAt,
	); err != nil {
		return domain.Transaction{}, err
	}
	tx.Type = domain.TransactionType(typ)
	tx.Status = domain.TransactionStatus(status)
	return tx, nil
}

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func escapeLikePattern(q string) string {
	return likeEscaper.Replace(q)
}
