package db

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/receipt"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

var (
	_ receipt.Repository          = (*ReceiptRepo)(nil)
	_ storage.RetentionRepository = (*ReceiptRepo)(nil)
)

// ReceiptRepo implements receipt.Repository and storage.RetentionRepository inside DB_SCHEMA
// with strict WHERE user_id = $1 tenant scoping and DB_SIMPLE_PROTOCOL compatibility.
type ReceiptRepo struct {
	store *Store
}

// NewReceiptRepo constructs a ReceiptRepo backed by *Store.
func NewReceiptRepo(store *Store) *ReceiptRepo {
	return &ReceiptRepo{store: store}
}

const attachmentColumns = "id, user_id, storage_state, local_rel_path, drive_file_id, mime_type, byte_size, sha256, created_at, synced_at, purged_local_at"

func collectAttachments(rows pgx.Rows) ([]domain.Attachment, error) {
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Attachment, error) { return scanAttachment(row) })
}

func insertAttachments(ctx context.Context, userID domain.UserID, tx pgx.Tx, atts []domain.Attachment, parent *uuid.UUID, existing int) ([]domain.Attachment, error) {
	if len(atts) == 0 || len(atts)+existing > storage.MaxReceiptImages {
		return nil, fmt.Errorf("%w: Mỗi giao dịch tối đa 5 ảnh.", domain.ErrInvalidInput)
	}
	values := make([]string, len(atts))
	args := []any{userID}
	for i, a := range atts {
		if i == 1 && existing == 0 {
			parent = &atts[0].ID
		}
		n := len(args)
		args = append(args, a.ID, a.LocalRelPath, a.MimeType, a.ByteSize, a.SHA256, parent, existing+i+1)
		values[i] = fmt.Sprintf("($1,$%d,'hot_local',$%d,$%d,$%d,$%d,$%d,$%d)", n+1, n+2, n+3, n+4, n+5, n+6, n+7)
	}
	rows, err := tx.Query(ctx, `
        WITH inserted AS (
            INSERT INTO attachments (
                user_id, id, storage_state, local_rel_path, mime_type,
                byte_size, sha256, receipt_parent_id, receipt_position
            )
            VALUES `+strings.Join(values, ",")+`
            RETURNING `+attachmentColumns+`, receipt_position
        )
        SELECT `+attachmentColumns+` FROM inserted ORDER BY receipt_position`, args...)
	if err != nil {
		return nil, err
	}
	created, err := collectAttachments(rows)
	if err != nil {
		return nil, fmt.Errorf("insert receipt images: %w", err)
	}
	return created, nil
}

func (r *ReceiptRepo) CreateAttachmentsAndJob(ctx context.Context, userID domain.UserID, atts []domain.Attachment, job domain.ReceiptJob) ([]domain.Attachment, domain.ReceiptJob, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return nil, domain.ReceiptJob{}, err
	}
	defer tx.Rollback(ctx)

	created, err := insertAttachments(ctx, userID, tx, atts, nil, 0)
	if err != nil {
		return nil, domain.ReceiptJob{}, err
	}
	queued, err := scanReceiptJob(tx.QueryRow(ctx, `
        INSERT INTO receipt_jobs (id,user_id,attachment_id,status,split_count,ai_destination)
        VALUES ($1,$2,$3,'pending',$4,$5)
        RETURNING id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
    `, job.ID, userID, created[0].ID, job.SplitCount, job.AIDestination))
	if err != nil {
		return nil, domain.ReceiptJob{}, fmt.Errorf("insert receipt job: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, domain.ReceiptJob{}, err
	}
	return created, queued, nil
}

func (r *ReceiptRepo) ListReceiptJobs(ctx context.Context, userID domain.UserID, limit int) ([]domain.ReceiptJob, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
		FROM receipt_jobs
		WHERE user_id = $1
		ORDER BY created_at DESC, id DESC
		LIMIT $2
	`, userID, limit)
	if err != nil {
		return nil, fmt.Errorf("list receipt jobs: %w", err)
	}
	defer rows.Close()

	jobs := make([]domain.ReceiptJob, 0)
	for rows.Next() {
		j, err := scanReceiptJob(rows)
		if err != nil {
			return nil, fmt.Errorf("scan receipt job: %w", err)
		}
		jobs = append(jobs, j)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate receipt jobs: %w", err)
	}
	return jobs, nil
}

func (r *ReceiptRepo) GetReceiptJob(ctx context.Context, userID domain.UserID, jobID uuid.UUID) (domain.ReceiptJob, error) {
	row := r.store.Pool.QueryRow(ctx, `
		SELECT id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
		FROM receipt_jobs
		WHERE user_id = $1 AND id = $2
	`, userID, jobID)

	j, err := scanReceiptJob(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ReceiptJob{}, domain.ErrNotFound
	}
	return j, err
}

func (r *ReceiptRepo) ClearFailedJobs(ctx context.Context, userID domain.UserID) (int64, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	var count int64
	var attachmentIDs string
	err = tx.QueryRow(ctx, `
		WITH removed AS (
			DELETE FROM receipt_jobs WHERE user_id=$1 AND status='failed'
			RETURNING attachment_id
		)
		SELECT count(*), COALESCE(array_agg(DISTINCT attachment_id), '{}')::text FROM removed
	`, userID).Scan(&count, &attachmentIDs)
	if err != nil || count == 0 {
		return 0, err
	}
	if err := queueUnusedAttachments(ctx, userID, tx, attachmentIDs); err != nil {
		return 0, err
	}
	return count, tx.Commit(ctx)
}

func queueUnusedAttachments(ctx context.Context, userID domain.UserID, tx pgx.Tx, attachmentIDs string) error {
	// An inserting FK holds a key-share lock. Wait for it first, then check
	// references using the next READ COMMITTED statement's fresh snapshot.
	_, err := tx.Exec(ctx, `
		SELECT id FROM attachments WHERE user_id=$1 AND (id=ANY($2::uuid[]) OR receipt_parent_id=ANY($2::uuid[]))
		ORDER BY id FOR UPDATE
	`, userID, attachmentIDs)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		WITH unused AS (
			DELETE FROM attachments a
			WHERE a.user_id=$1 AND (a.id=ANY($2::uuid[]) OR a.receipt_parent_id=ANY($2::uuid[]))
			  AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.user_id=a.user_id AND t.attachment_id IN (a.id, a.receipt_parent_id))
			  AND NOT EXISTS (SELECT 1 FROM receipt_jobs j WHERE j.user_id=a.user_id AND j.attachment_id IN (a.id, a.receipt_parent_id))
			RETURNING user_id, id, local_rel_path, drive_file_id
		)
		INSERT INTO receipt_file_deletions(user_id, attachment_id, local_rel_path, drive_file_id)
		SELECT user_id, id, local_rel_path, drive_file_id FROM unused
		WHERE local_rel_path <> '' OR drive_file_id <> ''
	`, userID, attachmentIDs)
	return err
}

func (r *ReceiptRepo) RetryReceiptJob(ctx context.Context, userID domain.UserID, jobID uuid.UUID, maxAttempts int, destination string) (domain.ReceiptJob, error) {
	row := r.store.Pool.QueryRow(ctx, `
		UPDATE receipt_jobs
		SET status = 'pending', ai_destination=$4,
		    error_message = '',
		    updated_at = NOW()
		WHERE user_id = $1
		  AND id = $2
		  AND status = 'failed'
		  AND attempts < $3
		RETURNING id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
	`, userID, jobID, maxAttempts, destination)

	j, err := scanReceiptJob(row)
	if err == nil {
		return j, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return domain.ReceiptJob{}, fmt.Errorf("retry receipt job: %w", err)
	}

	// Distinguish not-found/cross-tenant (404) from non-retryable state (409).
	var existingStatus string
	checkErr := r.store.Pool.QueryRow(ctx, `
		SELECT status
		FROM receipt_jobs
		WHERE user_id = $1 AND id = $2
	`, userID, jobID).Scan(&existingStatus)
	if errors.Is(checkErr, pgx.ErrNoRows) {
		return domain.ReceiptJob{}, domain.ErrNotFound
	}
	if checkErr != nil {
		return domain.ReceiptJob{}, fmt.Errorf("check receipt job retry state: %w", checkErr)
	}
	return domain.ReceiptJob{}, domain.ErrReceiptJobNotRetryable
}

func (r *ReceiptRepo) GetAttachment(ctx context.Context, userID domain.UserID, attachmentID uuid.UUID) (domain.Attachment, error) {
	row := r.store.Pool.QueryRow(ctx, `
		SELECT id, user_id, storage_state, local_rel_path, drive_file_id, mime_type, byte_size, sha256, created_at, synced_at, purged_local_at
		FROM attachments
		WHERE user_id = $1 AND id = $2
	`, userID, attachmentID)

	att, err := scanAttachment(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Attachment{}, domain.ErrNotFound
	}
	return att, err
}

func (r *ReceiptRepo) FindCounterpartyRule(
	ctx context.Context,
	userID domain.UserID,
	txType domain.TransactionType,
	bank, account string,
) (domain.CounterpartyRule, bool, error) {
	return findCounterpartyRule(ctx, r.store, userID, txType, bank, account)
}

func (r *ReceiptRepo) ListUserCategories(ctx context.Context, userID domain.UserID) ([]domain.Category, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT id, user_id, name, type, icon, color, is_default, created_at
		FROM categories
		WHERE user_id = $1
		ORDER BY type ASC, is_default DESC, LOWER(name) ASC
	`, userID)
	if err != nil {
		return nil, fmt.Errorf("list user categories for receipt worker: %w", err)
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

// ClaimNextPendingJob atomically claims one pending receipt job (attempts < maxAttempts)
// using FOR UPDATE SKIP LOCKED + UPDATE ... RETURNING inside a short transaction.
func (r *ReceiptRepo) ClaimNextPendingJob(ctx context.Context, maxAttempts int, destination string) (receipt.ClaimedJob, bool, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return receipt.ClaimedJob{}, false, fmt.Errorf("begin claim job tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	job, err := scanReceiptJob(tx.QueryRow(ctx, `
		WITH next_job AS (
			SELECT id
			FROM receipt_jobs
			WHERE status = 'pending' AND attempts < $1
			ORDER BY created_at ASC, id ASC
			FOR UPDATE SKIP LOCKED
			LIMIT 1
		)
		UPDATE receipt_jobs r
		SET status = 'processing',
		    attempts = r.attempts + CASE WHEN $2::text = '' OR r.ai_destination = $2 THEN 1 ELSE 0 END,
		    error_message = '',
		    updated_at = NOW()
		FROM next_job
		WHERE r.id = next_job.id
		RETURNING r.id, r.user_id, r.attachment_id, r.transaction_id, r.status, r.error_message, r.attempts, r.created_at, r.updated_at, r.split_count, r.ai_destination
	`, maxAttempts, destination))
	if errors.Is(err, pgx.ErrNoRows) {
		return receipt.ClaimedJob{}, false, nil
	}
	if err != nil {
		return receipt.ClaimedJob{}, false, fmt.Errorf("claim pending receipt job: %w", err)
	}

	rows, err := tx.Query(ctx, `
        SELECT `+attachmentColumns+` FROM attachments
        WHERE user_id=$1 AND (id=$2 OR receipt_parent_id=$2)
        ORDER BY receipt_position NULLS FIRST
    `, job.UserID, job.AttachmentID)
	if err != nil {
		return receipt.ClaimedJob{}, false, err
	}
	atts, err := collectAttachments(rows)
	if err != nil {
		return receipt.ClaimedJob{}, false, fmt.Errorf("load claimed job images: %w", err)
	}
	if len(atts) == 0 || atts[0].ID != job.AttachmentID {
		return receipt.ClaimedJob{}, false, domain.ErrNotFound
	}

	if err := tx.Commit(ctx); err != nil {
		return receipt.ClaimedJob{}, false, fmt.Errorf("commit claim job tx: %w", err)
	}
	return receipt.ClaimedJob{Job: job, Attachments: atts}, true, nil
}

// CompleteJobWithDraftTransaction inserts the draft_ai transaction and marks the receipt job
// succeeded in a single short DB transaction.
func (r *ReceiptRepo) CompleteJobWithDraftTransaction(
	ctx context.Context,
	userID domain.UserID,
	jobID uuid.UUID,
	txInput receipt.DraftTransactionInput,
	aiRawJSON json.RawMessage,
) (domain.Transaction, domain.ReceiptJob, error) {
	tx, err := r.store.Pool.Begin(ctx)
	if err != nil {
		return domain.Transaction{}, domain.ReceiptJob{}, fmt.Errorf("begin complete job tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	cols := []string{
		"user_id",
		"type",
		"status",
		"amount_vnd",
		"merchant_or_counterparty",
		"counterparty_bank",
		"counterparty_account",
		"suggestion_source",
		"note",
		"occurred_at",
		"attachment_id", "split_count", "receipt_total_vnd",
	}
	placeholders := []string{"$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9", "$10", "$11", "$12", "$13"}
	args := []any{
		userID,
		string(txInput.Type),
		string(domain.TransactionStatusDraftAI),
		txInput.AmountVND,
		txInput.MerchantOrCounterparty,
		txInput.CounterpartyBank,
		txInput.CounterpartyAccount,
		string(txInput.SuggestionSource),
		txInput.Note,
		txInput.OccurredAt.UTC(),
		txInput.AttachmentID, txInput.SplitCount, txInput.ReceiptTotalVND,
	}
	if txInput.CategoryID != nil {
		args = append(args, *txInput.CategoryID)
		cols = append(cols, "category_id")
		placeholders = append(placeholders, fmt.Sprintf("$%d", len(args)))
	}

	insertTxSQL := fmt.Sprintf(`
		INSERT INTO transactions (%s)
		VALUES (%s)
		RETURNING %s
	`, strings.Join(cols, ", "), strings.Join(placeholders, ", "), transactionSelectColumns)

	createdTx, err := scanTransaction(tx.QueryRow(ctx, insertTxSQL, args...))
	if err != nil {
		return domain.Transaction{}, domain.ReceiptJob{}, fmt.Errorf("insert draft_ai transaction: %w", err)
	}

	var updatedJob domain.ReceiptJob
	if len(aiRawJSON) > 0 && json.Valid(aiRawJSON) {
		updatedJob, err = scanReceiptJob(tx.QueryRow(ctx, `
			UPDATE receipt_jobs
			SET status = 'succeeded',
			    transaction_id = $3,
			    ai_raw_json = $4::jsonb,
			    error_message = '',
			    updated_at = NOW()
			WHERE user_id = $1 AND id = $2
			RETURNING id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
		`, userID, jobID, createdTx.ID, string(aiRawJSON)))
	} else {
		updatedJob, err = scanReceiptJob(tx.QueryRow(ctx, `
			UPDATE receipt_jobs
			SET status = 'succeeded',
			    transaction_id = $3,
			    ai_raw_json = NULL,
			    error_message = '',
			    updated_at = NOW()
			WHERE user_id = $1 AND id = $2
			RETURNING id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
		`, userID, jobID, createdTx.ID))
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, domain.ReceiptJob{}, domain.ErrNotFound
	}
	if err != nil {
		return domain.Transaction{}, domain.ReceiptJob{}, fmt.Errorf("update succeeded receipt job: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return domain.Transaction{}, domain.ReceiptJob{}, fmt.Errorf("commit complete job tx: %w", err)
	}
	return createdTx, updatedJob, nil
}

func (r *ReceiptRepo) FailReceiptJob(
	ctx context.Context,
	userID domain.UserID,
	jobID uuid.UUID,
	errMsg string,
	aiRawJSON json.RawMessage,
) (domain.ReceiptJob, error) {
	var row pgx.Row
	if len(aiRawJSON) > 0 && json.Valid(aiRawJSON) {
		row = r.store.Pool.QueryRow(ctx, `
			UPDATE receipt_jobs
			SET status = 'failed',
			    error_message = $3,
			    ai_raw_json = $4::jsonb,
			    updated_at = NOW()
			WHERE user_id = $1 AND id = $2
			RETURNING id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
		`, userID, jobID, errMsg, string(aiRawJSON))
	} else {
		row = r.store.Pool.QueryRow(ctx, `
			UPDATE receipt_jobs
			SET status = 'failed',
			    error_message = $3,
			    updated_at = NOW()
			WHERE user_id = $1 AND id = $2
			RETURNING id, user_id, attachment_id, transaction_id, status, error_message, attempts, created_at, updated_at, split_count, ai_destination
		`, userID, jobID, errMsg)
	}

	j, err := scanReceiptJob(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ReceiptJob{}, domain.ErrNotFound
	}
	if err != nil {
		return domain.ReceiptJob{}, fmt.Errorf("fail receipt job: %w", err)
	}
	return j, nil
}

func (r *ReceiptRepo) ListAttachmentsPendingSync(ctx context.Context, limit int) ([]domain.Attachment, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT id, user_id, storage_state, local_rel_path, drive_file_id, mime_type, byte_size, sha256, created_at, synced_at, purged_local_at
		FROM attachments
		WHERE storage_state = 'hot_local'
		ORDER BY created_at ASC, id ASC
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, fmt.Errorf("list attachments pending sync: %w", err)
	}
	defer rows.Close()

	items := make([]domain.Attachment, 0)
	for rows.Next() {
		att, err := scanAttachment(rows)
		if err != nil {
			return nil, fmt.Errorf("scan attachment pending sync: %w", err)
		}
		items = append(items, att)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate attachments pending sync: %w", err)
	}
	return items, nil
}

func (r *ReceiptRepo) MarkAttachmentSynced(
	ctx context.Context,
	userID domain.UserID,
	attachmentID uuid.UUID,
	driveFileID string,
	syncedAt time.Time,
) error {
	tag, err := r.store.Pool.Exec(ctx, `
		UPDATE attachments
		SET drive_file_id = $3,
		    storage_state = 'synced',
		    synced_at = $4
		WHERE user_id = $1
		  AND id = $2
		  AND storage_state = 'hot_local'
	`, userID, attachmentID, driveFileID, syncedAt.UTC())
	if err != nil {
		return fmt.Errorf("mark attachment synced: %w", err)
	}
	if tag.RowsAffected() == 0 {
		// The upload finished after cleanup removed its attachment. Persist the
		// new remote ID too, even if the local-file deletion already finished.
		_, err := r.store.Pool.Exec(ctx, `
			INSERT INTO receipt_file_deletions(user_id, attachment_id, drive_file_id)
			SELECT $1::uuid, $2::uuid, $3::text
			WHERE NOT EXISTS (SELECT 1 FROM attachments WHERE user_id=$1 AND id=$2 AND drive_file_id=$3)
		`, userID, attachmentID, driveFileID)
		if err != nil {
			return fmt.Errorf("queue unreferenced Drive upload: %w", err)
		}
		return domain.ErrNotFound
	}
	return nil
}

func (r *ReceiptRepo) ClaimFileDeletions(ctx context.Context, limit int) ([]storage.FileDeletion, error) {
	rows, err := r.store.Pool.Query(ctx, `
		WITH batch AS (
			SELECT id FROM receipt_file_deletions WHERE retry_at <= now()
			ORDER BY retry_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
		)
		UPDATE receipt_file_deletions d SET retry_at = now() + interval '1 minute'
		FROM batch WHERE d.id=batch.id
		RETURNING d.id, d.user_id, d.attachment_id, d.local_rel_path, d.drive_file_id
	`, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[storage.FileDeletion])
}

func (r *ReceiptRepo) FinishFileDeletion(ctx context.Context, userID domain.UserID, id uuid.UUID) error {
	_, err := r.store.Pool.Exec(ctx, `DELETE FROM receipt_file_deletions WHERE user_id=$1 AND id=$2`, userID, id)
	return err
}

func (r *ReceiptRepo) ListAttachmentsEligibleForPurge(ctx context.Context, cutoff time.Time, limit int) ([]domain.Attachment, error) {
	rows, err := r.store.Pool.Query(ctx, `
		SELECT id, user_id, storage_state, local_rel_path, drive_file_id, mime_type, byte_size, sha256, created_at, synced_at, purged_local_at
		FROM attachments
		WHERE storage_state = 'synced'
		  AND drive_file_id <> ''
		  AND created_at < $1
		ORDER BY created_at ASC, id ASC
		LIMIT $2
	`, cutoff.UTC(), limit)
	if err != nil {
		return nil, fmt.Errorf("list attachments eligible for purge: %w", err)
	}
	defer rows.Close()

	items := make([]domain.Attachment, 0)
	for rows.Next() {
		att, err := scanAttachment(rows)
		if err != nil {
			return nil, fmt.Errorf("scan attachment eligible for purge: %w", err)
		}
		items = append(items, att)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate attachments eligible for purge: %w", err)
	}
	return items, nil
}

func (r *ReceiptRepo) MarkAttachmentCold(
	ctx context.Context,
	userID domain.UserID,
	attachmentID uuid.UUID,
	purgedAt time.Time,
) error {
	tag, err := r.store.Pool.Exec(ctx, `
		UPDATE attachments
		SET storage_state = 'cold_drive_only',
		    purged_local_at = $3
		WHERE user_id = $1
		  AND id = $2
		  AND storage_state = 'synced'
		  AND drive_file_id <> ''
	`, userID, attachmentID, purgedAt.UTC())
	if err != nil {
		return fmt.Errorf("mark attachment cold_drive_only: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func scanAttachment(row pgx.Row) (domain.Attachment, error) {
	var att domain.Attachment
	var state string
	if err := row.Scan(
		&att.ID,
		&att.UserID,
		&state,
		&att.LocalRelPath,
		&att.DriveFileID,
		&att.MimeType,
		&att.ByteSize,
		&att.SHA256,
		&att.CreatedAt,
		&att.SyncedAt,
		&att.PurgedLocalAt,
	); err != nil {
		return domain.Attachment{}, err
	}
	att.StorageState = domain.AttachmentStorageState(state)
	return att, nil
}

func scanReceiptJob(row pgx.Row) (domain.ReceiptJob, error) {
	var j domain.ReceiptJob
	var status string
	if err := row.Scan(
		&j.ID,
		&j.UserID,
		&j.AttachmentID,
		&j.TransactionID,
		&status,
		&j.ErrorMessage,
		&j.Attempts,
		&j.CreatedAt,
		&j.UpdatedAt,
		&j.SplitCount, &j.AIDestination,
	); err != nil {
		return domain.ReceiptJob{}, err
	}
	j.Status = domain.ReceiptJobStatus(status)
	return j, nil
}
