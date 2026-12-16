package db

import (
	"context"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
)

// Both reads and pin mutations must match the same manual entries. Deposit
// settlement currently identifies its generated income by a fixed note.
const manualHistory = `
	SELECT id, amount_vnd, category_id, occurred_at, created_at,
	       btrim(merchant_or_counterparty) AS merchant,
	       lower(normalize(btrim(merchant_or_counterparty))) AS merchant_key
	FROM transactions
	WHERE user_id = $1 AND type = $2 AND status = 'confirmed'
	  AND suggestion_source = ''
	  AND NOT EXISTS (
	      SELECT 1 FROM receipt_jobs j
	      WHERE j.user_id=$1 AND j.attachment_id=transactions.attachment_id
	  )
	  AND counterparty_bank = '' AND counterparty_account = ''
	  AND btrim(merchant_or_counterparty) <> ''
	  AND NOT (type = 'income' AND note = 'Lãi tiền gửi')`

func (r *LedgerRepo) ListTransactionSuggestions(ctx context.Context, userID domain.UserID, txType domain.TransactionType, prefix string) ([]domain.TransactionSuggestion, error) {
	// Strip Vietnamese combining marks only for prefix matching. Distinct
	// names retain their accents when grouping and storing pins.
	rows, err := r.store.Pool.Query(ctx, `
		WITH history AS (`+manualHistory+`),
		latest AS (
			SELECT DISTINCT ON (merchant_key) merchant_key, merchant, amount_vnd, category_id,
			       occurred_at, COUNT(*) OVER (PARTITION BY merchant_key) AS uses
			FROM history
			WHERE $3 = '' OR starts_with(
				translate(normalize(merchant_key, NFD), U&'đ\0300\0301\0302\0303\0306\0309\031B\0323', 'd'),
				translate(normalize(lower($3), NFD), U&'đ\0300\0301\0302\0303\0306\0309\031B\0323', 'd'))
			ORDER BY merchant_key, occurred_at DESC, created_at DESC, id DESC
		)
		SELECT l.merchant, l.amount_vnd, l.category_id, p.user_id IS NOT NULL AS pinned
		FROM latest l
		LEFT JOIN transaction_pins p ON p.user_id = $1 AND p.type = $2 AND p.merchant_key = l.merchant_key
		ORDER BY pinned DESC, l.uses DESC, l.occurred_at DESC, l.merchant_key
		LIMIT 5`, userID, txType, prefix)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]domain.TransactionSuggestion, 0, 5)
	for rows.Next() {
		item := domain.TransactionSuggestion{Type: txType}
		if err := rows.Scan(&item.MerchantOrCounterparty, &item.AmountVND, &item.CategoryID, &item.Pinned); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (r *LedgerRepo) SetTransactionPin(ctx context.Context, userID domain.UserID, txType domain.TransactionType, merchant string, pinned bool) error {
	// A repeated request succeeds, but arbitrary merchant names cannot be pinned.
	var found bool
	err := r.store.Pool.QueryRow(ctx, `
		WITH history AS (`+manualHistory+`),
		matched AS (
			SELECT merchant_key FROM history WHERE merchant_key = lower(normalize($3)) LIMIT 1
		), added AS (
			INSERT INTO transaction_pins(user_id, type, merchant_key)
			SELECT $1, $2, merchant_key FROM matched WHERE $4
			ON CONFLICT DO NOTHING
		), removed AS (
			DELETE FROM transaction_pins
			WHERE user_id = $1 AND type = $2 AND merchant_key = (SELECT merchant_key FROM matched) AND NOT $4
		)
		SELECT EXISTS (SELECT 1 FROM matched)`, userID, txType, merchant, pinned).Scan(&found)
	if err != nil {
		return err
	}
	if !found {
		return domain.ErrNotFound
	}
	return nil
}
