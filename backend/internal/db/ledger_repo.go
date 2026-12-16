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

const transactionSelectColumns = `
    id, user_id, category_id, type, status, amount_vnd, merchant_or_counterparty,
    counterparty_bank, counterparty_account, suggestion_source, note, occurred_at,
    attachment_id, created_at, updated_at, split_count, receipt_total_vnd,
    ARRAY(SELECT a.id::text FROM attachments a
          WHERE a.user_id = transactions.user_id AND a.receipt_parent_id = transactions.attachment_id
          ORDER BY a.receipt_position)`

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
		where = append(where, fmt.Sprintf(`(merchant_or_counterparty ILIKE $%d ESCAPE '\' OR note ILIKE $%d ESCAPE '\' OR counterparty_bank ILIKE $%d ESCAPE '\' OR counterparty_account ILIKE $%d ESCAPE '\')`, len(args), len(args), len(args), len(args)))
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
		SELECT %s
		FROM transactions
		WHERE %s
		ORDER BY occurred_at DESC, id DESC
		LIMIT $%d
	`, transactionSelectColumns, strings.Join(where, " AND "), limitIdx)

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
		SELECT `+transactionSelectColumns+`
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
	cols := []string{"user_id", "type", "status", "amount_vnd", "merchant_or_counterparty", "counterparty_bank", "counterparty_account", "note", "occurred_at"}
	placeholders := []string{"$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9"}
	args := []any{
		userID,
		string(input.Type),
		string(input.Status),
		input.AmountVND,
		input.MerchantOrCounterparty,
		input.CounterpartyBank,
		input.CounterpartyAccount,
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
		RETURNING %s
	`, strings.Join(cols, ", "), strings.Join(placeholders, ", "), transactionSelectColumns)

	return r.writeTransaction(ctx, userID, query, args, input.Attachments)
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
	if input.SplitCount != nil {
		args = append(args, *input.SplitCount, input.ReceiptTotalVND)
		setClauses = append(setClauses, fmt.Sprintf("split_count = $%d, receipt_total_vnd = $%d", len(args)-1, len(args)))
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
	if input.CounterpartyBank != nil {
		args = append(args, *input.CounterpartyBank)
		setClauses = append(setClauses, fmt.Sprintf("counterparty_bank = $%d", len(args)))
	}
	if input.CounterpartyAccount != nil {
		args = append(args, *input.CounterpartyAccount)
		setClauses = append(setClauses, fmt.Sprintf("counterparty_account = $%d", len(args)))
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
		RETURNING %s
	`, strings.Join(setClauses, ", "), transactionSelectColumns)

	return r.writeTransaction(ctx, userID, query, args, input.Attachments)
}

// The INSERT or UPDATE holds the row lock until all pages are attached.
// A fresh statement after acquiring the lock sees concurrent appends.
func (r *LedgerRepo) writeTransaction(ctx context.Context, userID domain.UserID, query string, args []any, atts []domain.Attachment) (domain.Transaction, error) {
	if len(atts) == 0 {
		item, err := scanTransaction(r.store.Pool.QueryRow(ctx, query, args...))
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.Transaction{}, domain.ErrNotFound
		}
		return item, err
	}
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return domain.Transaction{}, err
	}
	defer tx.Rollback(ctx)
	item, err := scanTransaction(tx.QueryRow(ctx, query, args...))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, domain.ErrNotFound
	}
	if err != nil {
		return domain.Transaction{}, err
	}
	if item.AttachmentID != nil {
		item, err = scanTransaction(tx.QueryRow(ctx, `SELECT `+transactionSelectColumns+` FROM transactions WHERE user_id=$1 AND id=$2`, userID, item.ID))
		if err != nil {
			return domain.Transaction{}, err
		}
	}
	if _, err := insertAttachments(ctx, userID, tx, atts, item.AttachmentID, len(item.AttachmentIDs)); err != nil {
		return domain.Transaction{}, err
	}
	if item.AttachmentID == nil {
		item.AttachmentID = &atts[0].ID
		if _, err := tx.Exec(ctx, `UPDATE transactions SET attachment_id=$3 WHERE user_id=$1 AND id=$2`, userID, item.ID, item.AttachmentID); err != nil {
			return domain.Transaction{}, err
		}
	}
	for _, a := range atts {
		item.AttachmentIDs = append(item.AttachmentIDs, a.ID.String())
	}
	return item, tx.Commit(ctx)
}

func (r *LedgerRepo) UpsertCounterpartyRule(ctx context.Context, userID domain.UserID, rule domain.CounterpartyRule) error {
	var err error
	if rule.CategoryID != nil {
		_, err = r.store.Pool.Exec(ctx, `
			INSERT INTO counterparty_rules (
				user_id, tx_type, counterparty_bank, counterparty_account,
				category_id, preferred_merchant, hit_count, last_used_at, created_at, updated_at
			)
			VALUES ($1, $2, $3, $4, $5, $6, 1, clock_timestamp(), clock_timestamp(), clock_timestamp())
			ON CONFLICT (user_id, tx_type, counterparty_bank, counterparty_account)
			DO UPDATE SET
				category_id = EXCLUDED.category_id,
				preferred_merchant = EXCLUDED.preferred_merchant,
				hit_count = counterparty_rules.hit_count + 1,
				last_used_at = clock_timestamp(),
				updated_at = clock_timestamp()
		`, userID, string(rule.Type), rule.CounterpartyBank, rule.CounterpartyAccount, *rule.CategoryID, rule.PreferredMerchant)
	} else {
		_, err = r.store.Pool.Exec(ctx, `
			INSERT INTO counterparty_rules (
				user_id, tx_type, counterparty_bank, counterparty_account,
				category_id, preferred_merchant, hit_count, last_used_at, created_at, updated_at
			)
			VALUES ($1, $2, $3, $4, NULL, $5, 1, clock_timestamp(), clock_timestamp(), clock_timestamp())
			ON CONFLICT (user_id, tx_type, counterparty_bank, counterparty_account)
			DO UPDATE SET
				category_id = NULL,
				preferred_merchant = EXCLUDED.preferred_merchant,
				hit_count = counterparty_rules.hit_count + 1,
				last_used_at = clock_timestamp(),
				updated_at = clock_timestamp()
		`, userID, string(rule.Type), rule.CounterpartyBank, rule.CounterpartyAccount, rule.PreferredMerchant)
	}
	if err != nil {
		return fmt.Errorf("upsert counterparty rule: %w", err)
	}
	return nil
}

func (r *LedgerRepo) FindCounterpartyRule(
	ctx context.Context,
	userID domain.UserID,
	txType domain.TransactionType,
	bank, account string,
) (domain.CounterpartyRule, bool, error) {
	return findCounterpartyRule(ctx, r.store, userID, txType, bank, account)
}

func (r *LedgerRepo) SyncDraftsForCounterpartyRule(
	ctx context.Context,
	userID domain.UserID,
	rule domain.CounterpartyRule,
) (int64, error) {
	if rule.CategoryID != nil {
		tag, err := r.store.Pool.Exec(ctx, `
			UPDATE transactions
			SET category_id = $5,
			    merchant_or_counterparty = CASE WHEN $6 <> '' THEN $6 ELSE merchant_or_counterparty END,
			    counterparty_bank = CASE WHEN counterparty_bank = '' AND $4 <> '' THEN $4 ELSE counterparty_bank END,
			    suggestion_source = 'account_memory',
			    updated_at = clock_timestamp()
			WHERE user_id = $1
			  AND status = 'draft_ai'
			  AND type = $2
			  AND counterparty_account = $3
			  AND ($4 = '' OR counterparty_bank = '' OR counterparty_bank = $4)
		`, userID, string(rule.Type), rule.CounterpartyAccount, rule.CounterpartyBank, *rule.CategoryID, rule.PreferredMerchant)
		if err != nil {
			return 0, fmt.Errorf("sync drafts for counterparty rule: %w", err)
		}
		return tag.RowsAffected(), nil
	}

	tag, err := r.store.Pool.Exec(ctx, `
		UPDATE transactions
		SET category_id = NULL,
		    merchant_or_counterparty = CASE WHEN $5 <> '' THEN $5 ELSE merchant_or_counterparty END,
		    counterparty_bank = CASE WHEN counterparty_bank = '' AND $4 <> '' THEN $4 ELSE counterparty_bank END,
		    suggestion_source = 'account_memory',
		    updated_at = clock_timestamp()
		WHERE user_id = $1
		  AND status = 'draft_ai'
		  AND type = $2
		  AND counterparty_account = $3
		  AND ($4 = '' OR counterparty_bank = '' OR counterparty_bank = $4)
	`, userID, string(rule.Type), rule.CounterpartyAccount, rule.CounterpartyBank, rule.PreferredMerchant)
	if err != nil {
		return 0, fmt.Errorf("sync drafts for counterparty rule: %w", err)
	}
	return tag.RowsAffected(), nil
}

func findCounterpartyRule(
	ctx context.Context,
	store *Store,
	userID domain.UserID,
	txType domain.TransactionType,
	bank, account string,
) (domain.CounterpartyRule, bool, error) {
	row := store.Pool.QueryRow(ctx, `
		SELECT id, user_id, tx_type, counterparty_bank, counterparty_account, category_id, preferred_merchant, hit_count, last_used_at, created_at, updated_at
		FROM counterparty_rules
		WHERE user_id = $1
		  AND tx_type = $2
		  AND counterparty_account = $3
		  AND ($4 = '' OR counterparty_bank = '' OR counterparty_bank = $4)
		ORDER BY last_used_at DESC,
		         CASE WHEN counterparty_bank = $4 THEN 0 ELSE 1 END ASC,
		         updated_at DESC
		LIMIT 1
	`, userID, string(txType), account, bank)

	rule, err := scanCounterpartyRule(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.CounterpartyRule{}, false, nil
	}
	if err != nil {
		return domain.CounterpartyRule{}, false, fmt.Errorf("find counterparty rule: %w", err)
	}
	return rule, true, nil
}

func (r *LedgerRepo) DeleteTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID) error {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var attachmentID *uuid.UUID
	err = tx.QueryRow(ctx, `
        DELETE FROM transactions WHERE user_id=$1 AND id=$2
        RETURNING attachment_id
    `, userID, txID).Scan(&attachmentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("delete transaction: %w", err)
	}
	if attachmentID != nil {
		if err := queueUnusedAttachments(ctx, userID, tx, "{"+attachmentID.String()+"}"); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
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
	var typ, status, suggestionSource string
	if err := row.Scan(
		&tx.ID,
		&tx.UserID,
		&tx.CategoryID,
		&typ,
		&status,
		&tx.AmountVND,
		&tx.MerchantOrCounterparty,
		&tx.CounterpartyBank,
		&tx.CounterpartyAccount,
		&suggestionSource,
		&tx.Note,
		&tx.OccurredAt,
		&tx.AttachmentID,
		&tx.CreatedAt,
		&tx.UpdatedAt,
		&tx.SplitCount, &tx.ReceiptTotalVND, &tx.AttachmentIDs,
	); err != nil {
		return domain.Transaction{}, err
	}
	tx.Type = domain.TransactionType(typ)
	tx.Status = domain.TransactionStatus(status)
	tx.SuggestionSource = domain.SuggestionSource(suggestionSource)
	if tx.AttachmentID != nil {
		tx.AttachmentIDs = append([]string{tx.AttachmentID.String()}, tx.AttachmentIDs...)
	}
	return tx, nil
}

func scanCounterpartyRule(row pgx.Row) (domain.CounterpartyRule, error) {
	var rule domain.CounterpartyRule
	var typ string
	if err := row.Scan(
		&rule.ID,
		&rule.UserID,
		&typ,
		&rule.CounterpartyBank,
		&rule.CounterpartyAccount,
		&rule.CategoryID,
		&rule.PreferredMerchant,
		&rule.HitCount,
		&rule.LastUsedAt,
		&rule.CreatedAt,
		&rule.UpdatedAt,
	); err != nil {
		return domain.CounterpartyRule{}, err
	}
	rule.Type = domain.TransactionType(typ)
	return rule, nil
}

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

func escapeLikePattern(q string) string {
	return likeEscaper.Replace(q)
}
