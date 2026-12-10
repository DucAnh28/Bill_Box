package db_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/db"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/receipt"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

type stubReceiptAI struct {
	failOnce bool
}

func (s *stubReceiptAI) Extract(_ context.Context, _ []byte, _ string, _ []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error) {
	if s.failOnce {
		s.failOnce = false
		return domain.ReceiptExtractionResult{}, nil, domain.ErrAIExtractionFailed
	}
	res := domain.ReceiptExtractionResult{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              75000,
		CategoryHint:           "Ăn uống",
		MerchantOrCounterparty: "Phở Thìn",
		OccurredAt:             "2026-12-10T08:00:00+07:00",
		Note:                   "Ăn sáng",
		Confidence:             0.95,
	}
	raw, _ := json.Marshal(res)
	return res, json.RawMessage(raw), nil
}

type stubIntegrationDrive struct {
	blobs map[string][]byte
}

func (d *stubIntegrationDrive) Upload(_ context.Context, localPath, remoteName string) (string, error) {
	b, err := os.ReadFile(localPath)
	if err != nil {
		return "", err
	}
	id := "drv_int_" + uuid.NewString()[:8] + "_" + remoteName
	if d.blobs == nil {
		d.blobs = make(map[string][]byte)
	}
	d.blobs[id] = b
	return id, nil
}

func (d *stubIntegrationDrive) Download(_ context.Context, driveFileID, destPath string) error {
	b, ok := d.blobs[driveFileID]
	if !ok {
		return domain.ErrNotFound
	}
	return os.WriteFile(destPath, b, 0o600)
}

func TestReceiptRepoPostgreSQLIntegration(t *testing.T) {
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
		DatabaseURL:      dsn,
		DBSchema:         schema,
		DBSimpleProtocol: true,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	store, err := db.Open(ctx, cfg)
	if err != nil {
		t.Fatalf("db.Open(%s): %v", schema, err)
	}
	defer store.Close()

	authRepo := db.NewAuthRepo(store)
	ledgerRepo := db.NewLedgerRepo(store)
	receiptRepo := db.NewReceiptRepo(store)

	suffix := uuid.NewString()[:8]
	emailA := "receipt-a-" + suffix + "@example.com"
	emailB := "receipt-b-" + suffix + "@example.com"
	pwHash, _ := auth.HashPasswordWithCost("ReceiptPass123!", bcrypt.MinCost)

	t.Cleanup(func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanCancel()
		_, _ = store.Pool.Exec(cleanCtx, `DELETE FROM users WHERE LOWER(email) IN ($1, $2)`, emailA, emailB)
	})

	userA, err := authRepo.CreateUserWithDefaultCategories(ctx, uuid.New(), emailA, "Receipt User A", pwHash, domain.RoleMember, domain.DefaultCategories())
	if err != nil {
		t.Fatalf("create userA: %v", err)
	}
	userB, err := authRepo.CreateUserWithDefaultCategories(ctx, uuid.New(), emailB, "Receipt User B", pwHash, domain.RoleMember, domain.DefaultCategories())
	if err != nil {
		t.Fatalf("create userB: %v", err)
	}

	localStore := storage.NewLocalFileStore(t.TempDir())
	drive := &stubIntegrationDrive{blobs: make(map[string][]byte)}
	receiptSvc := receipt.NewService(receiptRepo, localStore, drive)
	aiStub := &stubReceiptAI{failOnce: true}
	worker := receipt.NewWorker(receiptRepo, localStore, drive, aiStub, receipt.WithWorkerLogger(func(string, ...any) {}))

	// 1. Upload valid WebP receipt for User A.
	webpPayload := []byte{'R', 'I', 'F', 'F', 0x10, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' ', 0x04, 0x00, 0x00, 0x00}
	uploaded, err := receiptSvc.UploadReceipt(ctx, userA.ID, "pho.webp", "image/webp", webpPayload)
	if err != nil {
		t.Fatalf("UploadReceipt: %v", err)
	}
	if uploaded.Attachment.StorageState != domain.AttachmentStorageHotLocal || uploaded.Job.Status != domain.ReceiptJobStatusPending {
		t.Fatalf("unexpected upload result: %+v", uploaded)
	}

	// 2. Cross-tenant isolation: User B receives ErrNotFound on User A's job and attachment.
	if _, err := receiptSvc.GetJob(ctx, userB.ID, uploaded.Job.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant GetJob, got %v", err)
	}
	if _, err := receiptSvc.RetryJob(ctx, userB.ID, uploaded.Job.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant RetryJob, got %v", err)
	}
	if _, err := receiptSvc.ResolveAttachmentFile(ctx, userB.ID, uploaded.Attachment.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant ResolveAttachmentFile, got %v", err)
	}
	jobsB, err := receiptSvc.ListJobs(ctx, userB.ID, 20)
	if err != nil || len(jobsB) != 0 {
		t.Fatalf("expected 0 jobs for userB, got len=%d err=%v", len(jobsB), err)
	}

	// 3. Atomic worker claim -> first attempt fails -> RetryJob -> second attempt creates draft_ai transaction.
	drainUntilTarget := func(wantStatus domain.ReceiptJobStatus) domain.ReceiptJob {
		for i := 0; i < 20; i++ {
			got, err := receiptSvc.GetJob(ctx, userA.ID, uploaded.Job.ID)
			if err != nil {
				t.Fatalf("GetJob: %v", err)
			}
			if got.Status == wantStatus {
				return got
			}
			processed, err := worker.ProcessNext(ctx)
			if err != nil {
				t.Fatalf("ProcessNext: %v", err)
			}
			if !processed {
				break
			}
		}
		got, err := receiptSvc.GetJob(ctx, userA.ID, uploaded.Job.ID)
		if err != nil {
			t.Fatalf("GetJob final: %v", err)
		}
		return got
	}

	failedJob := drainUntilTarget(domain.ReceiptJobStatusFailed)
	if failedJob.Status != domain.ReceiptJobStatusFailed || failedJob.Attempts != 1 || failedJob.ErrorMessage == "" {
		t.Fatalf("expected failed job after first attempt, got %+v", failedJob)
	}

	retriedJob, err := receiptSvc.RetryJob(ctx, userA.ID, uploaded.Job.ID)
	if err != nil || retriedJob.Status != domain.ReceiptJobStatusPending || retriedJob.ErrorMessage != "" {
		t.Fatalf("expected retried pending job, got %+v err=%v", retriedJob, err)
	}

	succeededJob := drainUntilTarget(domain.ReceiptJobStatusSucceeded)
	if succeededJob.Status != domain.ReceiptJobStatusSucceeded || succeededJob.TransactionID == nil || succeededJob.Attempts != 2 {
		t.Fatalf("expected succeeded job after retry, got %+v", succeededJob)
	}

	tx, err := ledgerRepo.GetTransaction(ctx, userA.ID, *succeededJob.TransactionID)
	if err != nil {
		t.Fatalf("GetTransaction for draft_ai: %v", err)
	}
	if tx.Status != domain.TransactionStatusDraftAI || tx.AmountVND != 75000 || tx.CategoryID == nil || tx.AttachmentID == nil || *tx.AttachmentID != uploaded.Attachment.ID {
		t.Fatalf("unexpected draft_ai transaction: %+v", tx)
	}

	// 4. Hybrid storage lifecycle: hot_local -> synced -> cold_drive_only -> transparent Drive reload.
	now := time.Now().UTC()
	retention := storage.NewRetentionSyncer(receiptRepo, localStore, drive, 90,
		storage.WithRetentionClock(func() time.Time { return now }),
		storage.WithRetentionLogger(func(string, ...any) {}),
	)
	if _, err := retention.RunOnce(ctx); err != nil {
		t.Fatalf("RetentionSyncer.RunOnce (sync): %v", err)
	}

	syncedAtt, err := receiptRepo.GetAttachment(ctx, userA.ID, uploaded.Attachment.ID)
	if err != nil {
		t.Fatalf("GetAttachment after sync: %v", err)
	}
	if syncedAtt.StorageState != domain.AttachmentStorageSynced || syncedAtt.DriveFileID == "" || syncedAtt.SyncedAt == nil {
		t.Fatalf("expected synced attachment with drive_file_id, got %+v", syncedAtt)
	}

	// Age the attachment beyond 90 days and run retention purge.
	if _, err := store.Pool.Exec(ctx, `
		UPDATE attachments
		SET created_at = NOW() - INTERVAL '95 days'
		WHERE user_id = $1 AND id = $2
	`, userA.ID, uploaded.Attachment.ID); err != nil {
		t.Fatalf("backdate attachment created_at: %v", err)
	}

	if _, err := retention.RunOnce(ctx); err != nil {
		t.Fatalf("RetentionSyncer.RunOnce (purge): %v", err)
	}

	coldAtt, err := receiptRepo.GetAttachment(ctx, userA.ID, uploaded.Attachment.ID)
	if err != nil {
		t.Fatalf("GetAttachment after purge: %v", err)
	}
	if coldAtt.StorageState != domain.AttachmentStorageColdDriveOnly || coldAtt.PurgedLocalAt == nil {
		t.Fatalf("expected cold_drive_only attachment with purged_local_at, got %+v", coldAtt)
	}

	// Local file must be gone, yet User A transparently reloads the exact bytes from Drive.
	if _, err := localStore.Read(coldAtt.LocalRelPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected local file purged, got read err=%v", err)
	}
	resolved, err := receiptSvc.ResolveAttachmentFile(ctx, userA.ID, coldAtt.ID)
	if err != nil {
		t.Fatalf("cold ResolveAttachmentFile failed: %v", err)
	}
	gotBytes, readErr := io.ReadAll(resolved.Content)
	closeErr := resolved.Content.Close()
	if readErr != nil || closeErr != nil || !bytes.Equal(gotBytes, webpPayload) {
		t.Fatalf("cold reload payload mismatch: len=%d readErr=%v closeErr=%v", len(gotBytes), readErr, closeErr)
	}
}
