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
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/DucAnh28/Bill_Box/backend/internal/receipt"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

type stubReceiptAI struct {
	images   []receipt.Image
	amount   int64
	failOnce bool
}

func (s *stubReceiptAI) Extract(_ context.Context, images []receipt.Image, _ []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error) {
	s.images = images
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
	if s.amount != 0 {
		res.AmountVND = s.amount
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

func (d *stubIntegrationDrive) Trash(_ context.Context, driveFileID string) error {
	delete(d.blobs, driveFileID)
	return nil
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
	t.Cleanup(store.Close)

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
	uploaded, err := receiptSvc.UploadReceipt(ctx, userA.ID, [][]byte{webpPayload}, 1, "test")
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
	if _, err := receiptSvc.RetryJob(ctx, userB.ID, uploaded.Job.ID, "test"); !errors.Is(err, domain.ErrNotFound) {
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

	if n, err := receiptSvc.ClearFailedJobs(ctx, userB.ID); err != nil || n != 0 {
		t.Fatalf("clearing another owner's failures: %d, %v", n, err)
	}
	retriedJob, err := receiptSvc.RetryJob(ctx, userA.ID, uploaded.Job.ID, "test")
	if err != nil || retriedJob.Status != domain.ReceiptJobStatusPending || retriedJob.ErrorMessage != "" {
		t.Fatalf("expected retried pending job, got %+v err=%v", retriedJob, err)
	}

	if n, err := receiptSvc.ClearFailedJobs(ctx, userA.ID); err != nil || n != 0 {
		t.Fatalf("retried pending job must survive: %d, %v", n, err)
	}
	succeededJob := drainUntilTarget(domain.ReceiptJobStatusSucceeded)
	if succeededJob.Status != domain.ReceiptJobStatusSucceeded || succeededJob.TransactionID == nil || succeededJob.Attempts != 2 {
		t.Fatalf("expected succeeded job after retry, got %+v", succeededJob)
	}

	// Seed a failed history entry alongside the succeeded job and its draft.
	var failedID uuid.UUID
	if err := store.Pool.QueryRow(ctx, `INSERT INTO receipt_jobs(user_id,attachment_id,status) VALUES($1,$2,'failed') RETURNING id`, userA.ID, uploaded.Attachment.ID).Scan(&failedID); err != nil {
		t.Fatal(err)
	}
	for _, want := range []int64{1, 0} {
		if n, err := receiptSvc.ClearFailedJobs(ctx, userA.ID); err != nil || n != want {
			t.Fatalf("clear failed: got %d want %d: %v", n, want, err)
		}
	}
	if _, err := receiptSvc.GetJob(ctx, userA.ID, failedID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatal("failed history retained", err)
	}
	if _, err := receiptSvc.GetJob(ctx, userA.ID, succeededJob.ID); err != nil {
		t.Fatal("succeeded history lost", err)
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

	t.Run("one expense from five ordered images survives retry, edit and confirmation", func(t *testing.T) {
		pages := make([][]byte, 5)
		for i := range pages {
			pages[i] = append(bytes.Clone(webpPayload), byte(i))
		}
		up, err := receiptSvc.UploadReceipt(ctx, userA.ID, pages, 3, "test")
		if err != nil || len(up.Attachments) != 5 || up.Job.SplitCount != 3 {
			t.Fatal("upload", err)
		}
		aiStub.failOnce = true
		aiStub.amount = 100000
		for _, want := range []domain.ReceiptJobStatus{domain.ReceiptJobStatusFailed, domain.ReceiptJobStatusSucceeded} {
			if ok, err := worker.ProcessNext(ctx); err != nil || !ok {
				t.Fatal("worker", err)
			}
			got, err := receiptSvc.GetJob(ctx, userA.ID, up.Job.ID)
			if err != nil || got.Status != want || len(aiStub.images) != 5 {
				t.Fatal("status", got.Status, got.ErrorMessage, err)
			}
			if want == domain.ReceiptJobStatusFailed {
				if _, err := receiptSvc.RetryJob(ctx, userA.ID, got.ID, "test"); err != nil {
					t.Fatal(err)
				}
			}
			up.Job = got
		}
		if up.Job.TransactionID == nil {
			t.Fatal("missing draft")
		}
		draft, err := ledgerRepo.GetTransaction(ctx, userA.ID, *up.Job.TransactionID)
		if err != nil || draft.AmountVND != 33334 || draft.SplitCount != 3 || draft.ReceiptTotalVND == nil || *draft.ReceiptTotalVND != 100000 || len(draft.AttachmentIDs) != 5 {
			t.Fatalf("unexpected split draft %+v, %v", draft, err)
		}
		for i, a := range up.Attachments {
			if draft.AttachmentIDs[i] != a.ID.String() || !bytes.Equal(aiStub.images[i].Bytes, pages[i]) {
				t.Error("image order", i)
			}
			if _, err := receiptSvc.ResolveAttachmentFile(ctx, userB.ID, a.ID); !errors.Is(err, domain.ErrNotFound) {
				t.Error("owner isolation", err)
			}
		}
		svc := ledger.NewService(ledgerRepo)
		summary, err := svc.GetDashboardSummary(ctx, userA.ID, "2026-12")
		if err != nil || summary.ConfirmedExpenseVND != 0 {
			t.Fatal("draft counted as confirmed", err)
		}
		status := domain.TransactionStatusConfirmed
		people, total, wrong := 3, int64(100000), int64(100000)
		change := ledger.UpdateTransactionInput{Status: &status, SplitCount: &people, ReceiptTotalVND: &total, AmountVND: &wrong}
		if _, err := svc.UpdateTransaction(ctx, userA.ID, draft.ID, change); !errors.Is(err, domain.ErrInvalidInput) {
			t.Fatal("accepted total as share", err)
		}
		change.AmountVND = nil
		if _, err := svc.UpdateTransaction(ctx, userB.ID, draft.ID, change); !errors.Is(err, domain.ErrNotFound) {
			t.Fatal("cross tenant patch", err)
		}
		saved, err := svc.UpdateTransaction(ctx, userA.ID, draft.ID, change)
		if err != nil || saved.AmountVND != 33334 || len(saved.AttachmentIDs) != 5 {
			t.Fatal("confirm", err)
		}
		summary, err = svc.GetDashboardSummary(ctx, userA.ID, "2026-12")
		if err != nil || summary.ConfirmedExpenseVND != 33334 {
			t.Fatalf("wrong summary %+v %v", summary, err)
		}
		people = 1
		saved, err = svc.UpdateTransaction(ctx, userA.ID, draft.ID, ledger.UpdateTransactionInput{AmountVND: &total, SplitCount: &people})
		if err != nil || saved.AmountVND != 100000 || saved.SplitCount != 1 || saved.ReceiptTotalVND != nil {
			t.Fatal("restore original total", err)
		}
		other, err := receiptSvc.UploadReceipt(ctx, userA.ID, pages, 1, "test")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := receiptRepo.FailReceiptJob(ctx, userA.ID, other.Job.ID, "test", nil); err != nil {
			t.Fatal(err)
		}
		if n, err := receiptSvc.ClearFailedJobs(ctx, userA.ID); err != nil || n != 1 {
			t.Fatal("clear failed batch", n, err)
		}
		for i, a := range other.Attachments {
			if _, err := receiptRepo.GetAttachment(ctx, userA.ID, a.ID); !errors.Is(err, domain.ErrNotFound) {
				t.Error("failed image retained", i, err)
			}
			if _, err := receiptRepo.GetAttachment(ctx, userA.ID, up.Attachments[i].ID); err != nil {
				t.Error("confirmed image lost", i, err)
			}
		}
	})

	t.Run("changed destination does not consume last attempt", func(t *testing.T) {
		ai, err := receipt.OpenAISettings(t.TempDir(), "test", "temporary")
		if err != nil {
			t.Fatal(err)
		}
		if err := ai.Save(receipt.AISettingsInput{BaseURL: "https://example.invalid/v1", Model: "new"}); err != nil {
			t.Fatal(err)
		}
		up, err := receiptSvc.UploadReceipt(ctx, userA.ID, [][]byte{webpPayload}, 1, "old")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.Pool.Exec(ctx, `UPDATE receipt_jobs SET attempts=2 WHERE user_id=$1 AND id=$2`, userA.ID, up.Job.ID); err != nil {
			t.Fatal(err)
		}
		blocked := receipt.NewWorker(receiptRepo, localStore, drive, ai)
		if ok, err := blocked.ProcessNext(ctx); err != nil || !ok {
			t.Fatal(err)
		}
		job, err := receiptSvc.GetJob(ctx, userA.ID, up.Job.ID)
		if err != nil || job.Attempts != 2 || job.Status != domain.ReceiptJobStatusFailed {
			t.Fatal("changed target consumed attempt", err)
		}
		if job, err = receiptSvc.RetryJob(ctx, userA.ID, job.ID, ai.Destination().ID); err != nil || job.AIDestination != ai.Destination().ID {
			t.Fatal("retry did not update destination", err)
		}
		if _, err := receiptRepo.FailReceiptJob(ctx, userA.ID, up.Job.ID, "test", nil); err != nil {
			t.Fatal(err)
		}
		if _, err := receiptSvc.ClearFailedJobs(ctx, userA.ID); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("manual photos append atomically up to five without AI", func(t *testing.T) {
		manual := ledger.NewService(ledgerRepo, ledger.WithReceiptStorage(localStore, nil))
		before, err := receiptSvc.ListJobs(ctx, userA.ID, 50)
		if err != nil {
			t.Fatal(err)
		}
		input := ledger.CreateTransactionInput{MerchantOrCounterparty: "Bữa trưa", Type: domain.TransactionTypeExpense, AmountVND: 25000, OccurredAt: time.Now(), Pages: [][]byte{webpPayload, webpPayload}}
		tx, err := manual.CreateTransaction(ctx, userA.ID, input)
		if err != nil || len(tx.AttachmentIDs) != 2 || tx.AttachmentID == nil || tx.AttachmentIDs[0] != tx.AttachmentID.String() {
			t.Fatalf("create %+v, %v", tx, err)
		}
		if err := manual.SetTransactionPin(ctx, userA.ID, "expense", "Bữa trưa", true); err != nil {
			t.Error("pin manual with photos", err)
		}
		permitted := ledger.UpdateTransactionInput{Pages: input.Pages}
		if _, err := manual.UpdateTransaction(ctx, userB.ID, tx.ID, permitted); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("cross tenant append: %v", err)
		}
		four, err := manual.UpdateTransaction(ctx, userA.ID, tx.ID, permitted)
		if err != nil || len(four.AttachmentIDs) != 4 || four.AttachmentIDs[1] != tx.AttachmentIDs[1] {
			t.Fatalf("append %+v %v", four, err)
		}
		bad := int64(5000)
		if _, err := manual.UpdateTransaction(ctx, userA.ID, tx.ID, ledger.UpdateTransactionInput{
			Pages: [][]byte{[]byte("invalid")}, AmountVND: &bad,
		}); !errors.Is(err, domain.ErrUnsupportedMediaType) {
			t.Fatal("invalid page", err)
		}
		results := make(chan error, 2)
		for i := 0; i < 2; i++ {
			go func() {
				_, err := manual.UpdateTransaction(ctx, userA.ID, tx.ID, ledger.UpdateTransactionInput{Pages: [][]byte{webpPayload}})
				results <- err
			}()
		}
		e1, e2 := <-results, <-results
		if e1 == nil {
			e1, e2 = e2, e1
		}
		if !errors.Is(e1, domain.ErrInvalidInput) || e2 != nil {
			t.Fatalf("concurrent limit errors %v %v", e1, e2)
		}
		got, err := ledgerRepo.GetTransaction(ctx, userA.ID, tx.ID)
		if err != nil || len(got.AttachmentIDs) != 5 || got.AmountVND != 25000 {
			t.Fatalf("append result %+v %v", got, err)
		}
		after, err := receiptSvc.ListJobs(ctx, userA.ID, 50)
		if err != nil || len(before) != len(after) {
			t.Fatal("manual upload queued an AI job", err)
		}
		suggestions, err := manual.ListTransactionSuggestions(ctx, userA.ID, "expense", "Bữa trưa")
		if err != nil || len(suggestions) != 1 || !suggestions[0].Pinned {
			t.Error("manual pin lost after adding photos", err)
		}
		if err := manual.DeleteTransaction(ctx, userB.ID, tx.ID); !errors.Is(err, domain.ErrNotFound) {
			t.Error("other tenant deleted photos", err)
		}
		if err := manual.DeleteTransaction(ctx, userA.ID, tx.ID); err != nil {
			t.Fatal(err)
		}
		for _, id := range got.AttachmentIDs {
			if _, err := receiptRepo.GetAttachment(ctx, userA.ID, uuid.MustParse(id)); !errors.Is(err, domain.ErrNotFound) {
				t.Error("deleted image retained", err)
			}
		}
		var queued int
		if err := store.Pool.QueryRow(ctx, `SELECT count(*) FROM receipt_file_deletions WHERE user_id=$1 AND attachment_id::text=ANY($2::text[])`, userA.ID, got.AttachmentIDs).Scan(&queued); err != nil || queued != 5 {
			t.Error("deletion queue", queued, err)
		}

	})

	t.Run("clear removes only unused images from the owner's failed jobs", func(t *testing.T) {
		upload := func(owner domain.UserID) receipt.UploadResult {
			t.Helper()
			up, err := receiptSvc.UploadReceipt(ctx, owner, [][]byte{webpPayload}, 1, "test")
			if err != nil {
				t.Fatal(err)
			}
			return up
		}
		exec := func(sql string, args ...any) {
			t.Helper()
			if _, err := store.Pool.Exec(ctx, sql, args...); err != nil {
				t.Fatal(err)
			}
		}
		fail := func(up receipt.UploadResult) {
			t.Helper()
			if _, err := receiptRepo.FailReceiptJob(ctx, up.Job.UserID, up.Job.ID, "test", nil); err != nil {
				t.Fatal(err)
			}
		}
		unused := upload(userA.ID)
		fail(unused)
		// Two failed attempts can refer to the same file.
		exec(`INSERT INTO receipt_jobs(user_id,attachment_id,status) VALUES($1,$2,'failed')`, userA.ID, unused.Attachment.ID)
		pending := upload(userA.ID)
		exec(`INSERT INTO receipt_jobs(user_id,attachment_id,status) VALUES($1,$2,'failed')`, userA.ID, pending.Attachment.ID)
		other := upload(userB.ID)
		fail(other)
		// Leave just a failed job on the cold image. Its draft alone must protect it.
		fail(uploaded)
		confirmed := upload(userA.ID)
		fail(confirmed)
		exec(`INSERT INTO transactions(user_id,type,amount_vnd,occurred_at,attachment_id)
		      VALUES($1,'expense',1,now(),$2)`, userA.ID, confirmed.Attachment.ID)

		for _, want := range []int64{5, 0} {
			if n, err := receiptSvc.ClearFailedJobs(ctx, userA.ID); err != nil || n != want {
				t.Fatalf("cleared %d jobs, want %d: %v", n, want, err)
			}
		}
		if _, err := receiptRepo.GetAttachment(ctx, userA.ID, unused.Attachment.ID); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("unused attachment still accessible: %v", err)
		}
		if _, err := retention.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := localStore.Read(unused.Attachment.LocalRelPath); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("unused file still on disk: %v", err)
		}
		for _, kept := range []receipt.UploadResult{uploaded, confirmed, pending, other} {
			file, err := receiptSvc.ResolveAttachmentFile(ctx, kept.Job.UserID, kept.Attachment.ID)
			if err != nil {
				t.Fatalf("protected file unavailable: %v", err)
			}
			_ = file.Content.Close()
		}

		// Simulate a Drive upload that received its ID after the attachment was deleted.
		drive.blobs["late-upload"] = webpPayload
		if err := receiptRepo.MarkAttachmentSynced(ctx, userA.ID, unused.Attachment.ID, "late-upload", now); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("late upload linked to a deleted attachment: %v", err)
		}
		synced := upload(userA.ID)
		cold := upload(userA.ID)
		exec(`UPDATE attachments SET created_at=now()-interval '95 days' WHERE user_id=$1 AND id=$2`, userA.ID, cold.Attachment.ID)
		if _, err := retention.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		if _, ok := drive.blobs["late-upload"]; ok {
			t.Fatal("late upload still on Drive")
		}
		var remoteIDs []string
		for _, up := range []receipt.UploadResult{synced, cold} {
			att, err := receiptRepo.GetAttachment(ctx, userA.ID, up.Attachment.ID)
			if err != nil || att.DriveFileID == "" {
				t.Fatalf("missing test Drive copy: %v", err)
			}
			remoteIDs = append(remoteIDs, att.DriveFileID)
			fail(up)
		}
		if n, err := receiptSvc.ClearFailedJobs(ctx, userA.ID); err != nil || n != 2 {
			t.Fatalf("clear archived images: %d, %v", n, err)
		}
		offline := storage.NewRetentionSyncer(receiptRepo, localStore, nil, 90)
		if _, err := offline.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := localStore.Read(synced.Attachment.LocalRelPath); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("local copy left after cleanup with Drive offline: %v", err)
		}
		// Advance the two retry leases without sleeping. A restarted worker
		// must be able to finish using only the durable requests.
		exec(`UPDATE receipt_file_deletions SET retry_at=now() WHERE user_id=$1`, userA.ID)
		if _, err := retention.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		for _, id := range remoteIDs {
			if _, ok := drive.blobs[id]; ok {
				t.Fatal("unused remote copy left after retry")
			}
		}
		if _, ok := drive.blobs[coldAtt.DriveFileID]; !ok {
			t.Fatal("draft's Drive image was removed")
		}
	})
}

type stubCounterpartyAI struct {
	results []domain.ReceiptExtractionResult
	idx     int
}

func (s *stubCounterpartyAI) Extract(_ context.Context, _ []receipt.Image, _ []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error) {
	if s.idx >= len(s.results) {
		return domain.ReceiptExtractionResult{}, nil, domain.ErrAIExtractionFailed
	}
	res := s.results[s.idx]
	s.idx++
	raw, _ := json.Marshal(res)
	return res, json.RawMessage(raw), nil
}

func TestCounterpartyMemoryEndToEndPostgreSQL(t *testing.T) {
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
	ledgerSvc := ledger.NewService(ledgerRepo)

	suffix := uuid.NewString()[:8]
	emailA := "cpmem-a-" + suffix + "@example.com"
	emailB := "cpmem-b-" + suffix + "@example.com"
	pwHash, _ := auth.HashPasswordWithCost("MemoryPass123!", bcrypt.MinCost)

	t.Cleanup(func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanCancel()
		_, _ = store.Pool.Exec(cleanCtx, `DELETE FROM users WHERE LOWER(email) IN ($1, $2)`, emailA, emailB)
	})

	userA, err := authRepo.CreateUserWithDefaultCategories(ctx, uuid.New(), emailA, "Memory User A", pwHash, domain.RoleMember, domain.DefaultCategories())
	if err != nil {
		t.Fatalf("create userA: %v", err)
	}
	userB, err := authRepo.CreateUserWithDefaultCategories(ctx, uuid.New(), emailB, "Memory User B", pwHash, domain.RoleMember, domain.DefaultCategories())
	if err != nil {
		t.Fatalf("create userB: %v", err)
	}

	expenseType := domain.TransactionTypeExpense
	catsA, err := ledgerSvc.ListCategories(ctx, userA.ID, &expenseType)
	if err != nil || len(catsA) < 2 {
		t.Fatalf("expected >= 2 default expense categories for userA, got %d err=%v", len(catsA), err)
	}
	cat1 := catsA[0]
	cat2 := catsA[1]

	localStore := storage.NewLocalFileStore(t.TempDir())
	drive := &stubIntegrationDrive{blobs: make(map[string][]byte)}
	receiptSvc := receipt.NewService(receiptRepo, localStore, drive)

	aiStub := &stubCounterpartyAI{
		results: []domain.ReceiptExtractionResult{
			// Month 2 (User A): bank omitted, raw holder name, no helpful category hint.
			{
				Type:                   domain.TransactionTypeExpense,
				AmountVND:              3500000,
				CategoryHint:           "Khác",
				MerchantOrCounterparty: "NGUYEN VAN A",
				CounterpartyBank:       "",
				CounterpartyAccount:    "1903 6868 1234 56",
				OccurredAt:             "2026-12-10T09:00:00+07:00",
				Note:                   "Chuyen khoan",
				Confidence:             0.95,
			},
			// Month 3 (User A): same account after user edited Month 2 category/name.
			{
				Type:                   domain.TransactionTypeExpense,
				AmountVND:              4000000,
				CategoryHint:           "",
				MerchantOrCounterparty: "NGUYEN VAN A",
				CounterpartyBank:       "Techcombank",
				CounterpartyAccount:    "19036868123456",
				OccurredAt:             "2026-12-10T10:00:00+07:00",
				Note:                   "CK tiep",
				Confidence:             0.95,
			},
			// Cross-tenant (User B): same TCB account must NOT see User A's rule.
			{
				Type:                   domain.TransactionTypeExpense,
				AmountVND:              200000,
				CategoryHint:           "",
				MerchantOrCounterparty: "NGUYEN VAN A",
				CounterpartyBank:       "TCB",
				CounterpartyAccount:    "19036868123456",
				OccurredAt:             "2026-12-10T11:00:00+07:00",
				Note:                   "CK B",
				Confidence:             0.92,
			},
		},
	}
	worker := receipt.NewWorker(receiptRepo, localStore, drive, aiStub, receipt.WithWorkerLogger(func(string, ...any) {}))

	// Month 1: User A records and confirms transfer to Techcombank 19036868123456 under cat1 + "Tiền phòng trọ".
	month1Tx, err := ledgerSvc.CreateTransaction(ctx, userA.ID, ledger.CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              3500000,
		CategoryID:             &cat1.ID,
		MerchantOrCounterparty: "Tiền phòng trọ",
		CounterpartyBank:       "Techcombank",
		CounterpartyAccount:    "1903 6868 1234 56",
		OccurredAt:             time.Date(2026, 11, 10, 2, 0, 0, 0, time.UTC),
		Status:                 domain.TransactionStatusConfirmed,
	})
	if err != nil {
		t.Fatalf("CreateTransaction Month 1: %v", err)
	}
	if month1Tx.CounterpartyBank != "TCB" || month1Tx.CounterpartyAccount != "19036868123456" {
		t.Fatalf("unexpected normalized bank/account on Month 1 tx: %+v", month1Tx)
	}

	webpPayload := []byte{'R', 'I', 'F', 'F', 0x10, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' ', 0x04, 0x00, 0x00, 0x00}
	processUpload := func(uid domain.UserID) domain.Transaction {
		up, err := receiptSvc.UploadReceipt(ctx, uid, [][]byte{webpPayload}, 1, "test")
		if err != nil {
			t.Fatalf("UploadReceipt: %v", err)
		}
		for i := 0; i < 15; i++ {
			j, err := receiptSvc.GetJob(ctx, uid, up.Job.ID)
			if err != nil {
				t.Fatalf("GetJob: %v", err)
			}
			if j.Status == domain.ReceiptJobStatusSucceeded && j.TransactionID != nil {
				tx, err := ledgerRepo.GetTransaction(ctx, uid, *j.TransactionID)
				if err != nil {
					t.Fatalf("GetTransaction: %v", err)
				}
				return tx
			}
			ok, err := worker.ProcessNext(ctx)
			if err != nil {
				t.Fatalf("ProcessNext: %v", err)
			}
			if !ok {
				break
			}
		}
		t.Fatalf("job %s did not finish in time", up.Job.ID)
		return domain.Transaction{}
	}

	// Month 2 draft_ai inherits cat1 + "Tiền phòng trọ" + full bank/account.
	month2Draft := processUpload(userA.ID)
	if month2Draft.CategoryID == nil || *month2Draft.CategoryID != cat1.ID ||
		month2Draft.MerchantOrCounterparty != "Tiền phòng trọ" ||
		month2Draft.CounterpartyBank != "TCB" ||
		month2Draft.CounterpartyAccount != "19036868123456" ||
		month2Draft.SuggestionSource != domain.SuggestionSourceAccountMemory {
		t.Fatalf("Month 2 draft did not inherit Option B memory cleanly: %+v", month2Draft)
	}
	if month2Draft.Note != "" {
		t.Fatalf("unexpected note on new transfer draft: %q", month2Draft.Note)
	}

	// User edits Month 2 draft on confirmation -> most recent edit MUST win for future months.
	confirmed := domain.TransactionStatusConfirmed
	newName := "Tiền cọc đồ nội thất"
	note := "Cọc lần 1"
	month2Tx, err := ledgerSvc.UpdateTransaction(ctx, userA.ID, month2Draft.ID, ledger.UpdateTransactionInput{
		Status:                 &confirmed,
		CategoryIDSet:          true,
		CategoryID:             &cat2.ID,
		MerchantOrCounterparty: &newName,
		Note:                   &note,
	})
	if err != nil {
		t.Fatalf("confirm + edit Month 2 failed: %v", err)
	}
	if month2Tx.Note != note {
		t.Fatalf("expected manual note %q, got %q", note, month2Tx.Note)
	}

	// Month 3 draft_ai inherits latest edit (cat2 + "Tiền cọc đồ nội thất").
	month3Draft := processUpload(userA.ID)
	if month3Draft.Note != "" {
		t.Fatalf("unexpected note on subsequent transfer draft: %q", month3Draft.Note)
	}
	if month3Draft.CategoryID == nil || *month3Draft.CategoryID != cat2.ID ||
		month3Draft.MerchantOrCounterparty != "Tiền cọc đồ nội thất" ||
		month3Draft.SuggestionSource != domain.SuggestionSourceAccountMemory {
		t.Fatalf("Month 3 draft did not inherit latest edited rule (recency-first): %+v", month3Draft)
	}

	// User B uploading to identical TCB 19036868123456 must receive ZERO leak from User A.
	userBDraft := processUpload(userB.ID)
	if userBDraft.MerchantOrCounterparty != "NGUYEN VAN A" || userBDraft.SuggestionSource == domain.SuggestionSourceAccountMemory {
		t.Fatalf("User B leaked User A counterparty rule: %+v", userBDraft)
	}

	// Auto-sync test: editing a confirmed transaction for User A immediately updates User A's
	// still-pending month3Draft, while leaving older confirmed tx (month1Tx) and userBDraft untouched.
	revertedName := "Sửa lại Tiền phòng trọ"
	if _, err := ledgerSvc.UpdateTransaction(ctx, userA.ID, month2Draft.ID, ledger.UpdateTransactionInput{
		CategoryIDSet:          true,
		CategoryID:             &cat1.ID,
		MerchantOrCounterparty: &revertedName,
	}); err != nil {
		t.Fatalf("edit month2 confirmed failed: %v", err)
	}
	syncedMonth3, err := ledgerRepo.GetTransaction(ctx, userA.ID, month3Draft.ID)
	if err != nil {
		t.Fatalf("GetTransaction month3Draft after auto-sync: %v", err)
	}
	if syncedMonth3.CategoryID == nil || *syncedMonth3.CategoryID != cat1.ID ||
		syncedMonth3.MerchantOrCounterparty != "Sửa lại Tiền phòng trọ" ||
		syncedMonth3.SuggestionSource != domain.SuggestionSourceAccountMemory {
		t.Fatalf("expected month3Draft auto-synced on live Postgres, got %+v", syncedMonth3)
	}
	unchangedMonth1, err := ledgerRepo.GetTransaction(ctx, userA.ID, month1Tx.ID)
	if err != nil || unchangedMonth1.MerchantOrCounterparty != "Tiền phòng trọ" {
		t.Fatalf("confirmed month1Tx must stay unchanged after auto-sync, got %+v err=%v", unchangedMonth1, err)
	}
	unchangedUserB, err := ledgerRepo.GetTransaction(ctx, userB.ID, userBDraft.ID)
	if err != nil || unchangedUserB.MerchantOrCounterparty != "NGUYEN VAN A" {
		t.Fatalf("User B draft_ai must never be affected by User A auto-sync, got %+v err=%v", unchangedUserB, err)
	}

	// Full account number search returns User A's transfers and zero from User B.
	searchA, err := ledgerSvc.ListTransactions(ctx, userA.ID, ledger.TransactionFilter{Query: "19036868123456"})
	if err != nil || len(searchA.Transactions) != 3 {
		t.Fatalf("expected 3 transactions for User A matching 19036868123456, got %d err=%v", len(searchA.Transactions), err)
	}
	if _, err := ledgerSvc.LookupCounterpartyRule(ctx, userB.ID, domain.TransactionTypeExpense, "TCB", "19036868123456"); err != nil {
		t.Fatalf("LookupCounterpartyRule userB error: %v", err)
	} else {
		ruleB, err := ledgerSvc.LookupCounterpartyRule(ctx, userB.ID, domain.TransactionTypeExpense, "TCB", "19036868123456")
		if err != nil || ruleB != nil {
			t.Fatalf("expected nil rule for User B, got %+v err=%v", ruleB, err)
		}
	}
}
