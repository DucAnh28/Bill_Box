package receipt

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
)

func testWebPBytes() []byte {
	return []byte{'R', 'I', 'F', 'F', 0x10, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' ', 0x04, 0x00, 0x00, 0x00}
}

func TestParseAndValidateExtraction(t *testing.T) {
	fallbackTime := time.Date(2026, 12, 10, 8, 30, 0, 0, time.UTC)

	t.Run("valid json", func(t *testing.T) {
		raw := `{"type":"expense","amount_vnd":65000,"category_hint":"Ăn uống","merchant_or_counterparty":"Highlands Coffee","occurred_at":"2026-12-09T09:15:00+07:00","note":"Cà phê sáng","confidence":0.94}`
		res, rawJSON, err := ParseExtractionJSON(raw)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		finalized, occurred, err := ValidateAndFinalizeExtraction(res, fallbackTime)
		if err != nil {
			t.Fatalf("ValidateAndFinalizeExtraction failed: %v", err)
		}
		if finalized.Type != domain.TransactionTypeExpense || finalized.AmountVND != 65000 || finalized.Confidence != 0.94 {
			t.Fatalf("unexpected finalized result: %+v", finalized)
		}
		if occurred.Format(time.RFC3339) != "2026-12-09T02:15:00Z" {
			t.Fatalf("unexpected UTC occurredAt: %s", occurred.Format(time.RFC3339))
		}
		if !json.Valid(rawJSON) {
			t.Fatalf("expected valid rawJSON, got %s", string(rawJSON))
		}
	})

	t.Run("markdown code fence json", func(t *testing.T) {
		raw := "```json\n{\"type\":\"income\",\"amount_vnd\":15000000,\"category_hint\":\"Lương\",\"merchant_or_counterparty\":\"ACME\",\"occurred_at\":\"2026-12-05T10:00:00+07:00\",\"note\":\"Lương T12\",\"confidence\":0.98}\n```"
		res, _, err := ParseExtractionJSON(raw)
		if err != nil {
			t.Fatalf("code fence parse failed: %v", err)
		}
		if res.Type != domain.TransactionTypeIncome || res.AmountVND != 15000000 {
			t.Fatalf("unexpected fenced result: %+v", res)
		}
	})

	t.Run("bank transfer with counterparty bank and account", func(t *testing.T) {
		raw := `{"type":"expense","amount_vnd":3500000,"category_hint":"Khác","merchant_or_counterparty":"NGUYEN VAN A","counterparty_bank":"Techcombank","counterparty_account":"1903 6868-1234 56","occurred_at":"2026-12-10T10:00:00+07:00","note":"CK nhanh 24/7","confidence":0.96}`
		res, _, err := ParseExtractionJSON(raw)
		if err != nil {
			t.Fatalf("ParseExtractionJSON failed: %v", err)
		}
		if res.CounterpartyBank != "TCB" || res.CounterpartyAccount != "19036868123456" {
			t.Fatalf("expected normalized TCB / 19036868123456, got bank=%q account=%q", res.CounterpartyBank, res.CounterpartyAccount)
		}
	})

	t.Run("missing occurred_at falls back to upload timestamp and lowers confidence", func(t *testing.T) {
		raw := `{"type":"expense","amount_vnd":45000,"category_hint":"Ăn uống","merchant_or_counterparty":"Bún Bò","occurred_at":"","note":"","confidence":0.9}`
		res, _, err := ParseExtractionJSON(raw)
		if err != nil {
			t.Fatalf("ParseExtractionJSON failed: %v", err)
		}
		finalized, occurred, err := ValidateAndFinalizeExtraction(res, fallbackTime)
		if err != nil {
			t.Fatalf("ValidateAndFinalizeExtraction failed: %v", err)
		}
		if !occurred.Equal(fallbackTime) {
			t.Fatalf("expected fallback time %v, got %v", fallbackTime, occurred)
		}
		if finalized.Confidence >= 0.9 || finalized.Confidence <= 0 {
			t.Fatalf("expected lowered confidence < 0.9, got %v", finalized.Confidence)
		}
	})

	invalidCases := []struct {
		name string
		raw  string
	}{
		{"zero amount", `{"type":"expense","amount_vnd":0,"occurred_at":"2026-12-09T09:15:00+07:00","confidence":0.8}`},
		{"negative amount", `{"type":"expense","amount_vnd":-50000,"occurred_at":"2026-12-09T09:15:00+07:00","confidence":0.8}`},
		{"float amount", `{"type":"expense","amount_vnd":65000.5,"occurred_at":"2026-12-09T09:15:00+07:00","confidence":0.8}`},
		{"invalid type", `{"type":"transfer","amount_vnd":65000,"occurred_at":"2026-12-09T09:15:00+07:00","confidence":0.8}`},
		{"confidence > 1", `{"type":"expense","amount_vnd":65000,"occurred_at":"2026-12-09T09:15:00+07:00","confidence":1.2}`},
		{"confidence < 0", `{"type":"expense","amount_vnd":65000,"occurred_at":"2026-12-09T09:15:00+07:00","confidence":-0.1}`},
		{"invalid rfc3339", `{"type":"expense","amount_vnd":65000,"occurred_at":"09/12/2026 09:15","confidence":0.8}`},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if _, _, err := ParseExtractionJSON(tc.raw); !errors.Is(err, domain.ErrAIExtractionFailed) {
				t.Fatalf("expected ErrAIExtractionFailed for %s, got %v", tc.name, err)
			}
		})
	}
}

func TestNineRouterProviderHTTPAndSecretMasking(t *testing.T) {
	secretKey := "sk-super-secret-9router-key"
	var gotAuth string
	var gotPath string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		var request struct {
			Stream *bool
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request.Stream == nil || *request.Stream {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = w.Write([]byte("data: [DONE]\n\n"))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"choices": [{
				"message": {
					"content": "` + "```json\\n{\\\"type\\\":\\\"expense\\\",\\\"amount_vnd\\\":88000,\\\"category_hint\\\":\\\"Di chuyển\\\",\\\"merchant_or_counterparty\\\":\\\"Grab\\\",\\\"occurred_at\\\":\\\"2026-12-10T07:00:00+07:00\\\",\\\"note\\\":\\\"GrabBike\\\",\\\"confidence\\\":0.91}\\n```" + `"
				}
			}]
		}`))
	}))
	defer srv.Close()

	provider := NewNineRouterProvider(srv.URL+"/v1", "gemini/gemini-3.5-flash-lite", secretKey, srv.Client())
	res, rawJSON, err := provider.Extract(context.Background(), []Image{{testWebPBytes(), "image/webp"}}, []domain.Category{
		{ID: uuid.New(), Name: "Di chuyển", Type: domain.TransactionTypeExpense},
	})
	if err != nil {
		t.Fatalf("Extract failed: %v", err)
	}
	if gotPath != "/v1/chat/completions" || gotAuth != "Bearer "+secretKey {
		t.Fatalf("unexpected request: path=%q auth=%q", gotPath, gotAuth)
	}
	if res.AmountVND != 88000 || res.MerchantOrCounterparty != "Grab" || !json.Valid(rawJSON) {
		t.Fatalf("unexpected extraction result: %+v raw=%s", res, string(rawJSON))
	}

	// Verify API key and base64 image data never leak in error or log output.
	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("invalid key " + secretKey + " data:image/webp;base64,UklGRhAA"))
	}))
	defer errSrv.Close()

	var logged string
	errProvider := NewNineRouterProvider(errSrv.URL+"/v1", "gemini/gemini-3.5-flash-lite", secretKey, errSrv.Client())
	errProvider.Logf = func(format string, args ...any) {
		logged = strings.Join([]string{format}, " ")
		for _, a := range args {
			if s, ok := a.(string); ok {
				logged += " " + s
			}
		}
	}
	_, _, err = errProvider.Extract(context.Background(), []Image{{testWebPBytes(), "image/webp"}}, nil)
	if !errors.Is(err, domain.ErrAIExtractionFailed) {
		t.Fatalf("expected ErrAIExtractionFailed, got %v", err)
	}
	if strings.Contains(err.Error(), secretKey) || strings.Contains(logged, secretKey) {
		t.Fatalf("API key leaked into error/log! err=%q log=%q", err.Error(), logged)
	}
	if strings.Contains(err.Error(), "UklGRhAA") || strings.Contains(logged, "UklGRhAA") {
		t.Fatalf("base64 image data leaked into error/log! err=%q log=%q", err.Error(), logged)
	}
}

type memoryReceiptRepo struct {
	mu           sync.Mutex
	attachments  map[uuid.UUID]domain.Attachment
	jobs         map[uuid.UUID]domain.ReceiptJob
	transactions map[uuid.UUID]domain.Transaction
	categories   map[domain.UserID][]domain.Category
	rules        []domain.CounterpartyRule
	failCreate   bool
}

func newMemoryReceiptRepo() *memoryReceiptRepo {
	return &memoryReceiptRepo{
		attachments:  make(map[uuid.UUID]domain.Attachment),
		jobs:         make(map[uuid.UUID]domain.ReceiptJob),
		transactions: make(map[uuid.UUID]domain.Transaction),
		categories:   make(map[domain.UserID][]domain.Category),
		rules:        make([]domain.CounterpartyRule, 0),
	}
}

func (r *memoryReceiptRepo) CreateAttachmentsAndJob(_ context.Context, userID domain.UserID, atts []domain.Attachment, job domain.ReceiptJob) ([]domain.Attachment, domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.failCreate {
		return nil, domain.ReceiptJob{}, errors.New("db insert failure")
	}
	now := time.Now().UTC()
	for i := range atts {
		atts[i].UserID = userID
		atts[i].CreatedAt = now
		r.attachments[atts[i].ID] = atts[i]
	}
	job.UserID = userID
	job.AttachmentID = atts[0].ID
	job.CreatedAt = now
	job.UpdatedAt = now
	r.jobs[job.ID] = job
	return atts, job, nil
}

func (r *memoryReceiptRepo) ListReceiptJobs(_ context.Context, userID domain.UserID, limit int) ([]domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.ReceiptJob, 0)
	for _, j := range r.jobs {
		if j.UserID == userID {
			out = append(out, j)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (r *memoryReceiptRepo) GetReceiptJob(_ context.Context, userID domain.UserID, jobID uuid.UUID) (domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	j, ok := r.jobs[jobID]
	if !ok || j.UserID != userID {
		return domain.ReceiptJob{}, domain.ErrNotFound
	}
	return j, nil
}

func (r *memoryReceiptRepo) ClearFailedJobs(_ context.Context, userID domain.UserID) (int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var count int64
	for id, job := range r.jobs {
		if job.UserID == userID && job.Status == domain.ReceiptJobStatusFailed {
			delete(r.jobs, id)
			count++
		}
	}
	return count, nil
}

func (r *memoryReceiptRepo) RetryReceiptJob(_ context.Context, userID domain.UserID, jobID uuid.UUID, maxAttempts int, destination string) (domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	j, ok := r.jobs[jobID]
	if !ok || j.UserID != userID {
		return domain.ReceiptJob{}, domain.ErrNotFound
	}
	if j.Status != domain.ReceiptJobStatusFailed || j.Attempts >= maxAttempts {
		return domain.ReceiptJob{}, domain.ErrReceiptJobNotRetryable
	}
	j.Status = domain.ReceiptJobStatusPending
	j.AIDestination = destination
	j.ErrorMessage = ""
	j.UpdatedAt = time.Now().UTC()
	r.jobs[jobID] = j
	return j, nil
}

func (r *memoryReceiptRepo) GetAttachment(_ context.Context, userID domain.UserID, attachmentID uuid.UUID) (domain.Attachment, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	att, ok := r.attachments[attachmentID]
	if !ok || att.UserID != userID {
		return domain.Attachment{}, domain.ErrNotFound
	}
	return att, nil
}

func (r *memoryReceiptRepo) ListUserCategories(_ context.Context, userID domain.UserID) ([]domain.Category, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]domain.Category(nil), r.categories[userID]...), nil
}

func (r *memoryReceiptRepo) FindCounterpartyRule(
	_ context.Context,
	userID domain.UserID,
	txType domain.TransactionType,
	bank, account string,
) (domain.CounterpartyRule, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var matches []domain.CounterpartyRule
	for _, rule := range r.rules {
		if rule.UserID != userID || rule.Type != txType || rule.CounterpartyAccount != account {
			continue
		}
		if bank == "" || rule.CounterpartyBank == "" || rule.CounterpartyBank == bank {
			matches = append(matches, rule)
		}
	}
	if len(matches) == 0 {
		return domain.CounterpartyRule{}, false, nil
	}
	sort.Slice(matches, func(i, j int) bool {
		if !matches[i].LastUsedAt.Equal(matches[j].LastUsedAt) {
			return matches[i].LastUsedAt.After(matches[j].LastUsedAt)
		}
		return (matches[i].CounterpartyBank == bank) && (matches[j].CounterpartyBank != bank)
	})
	return matches[0], true, nil
}

func (r *memoryReceiptRepo) ClaimNextPendingJob(_ context.Context, maxAttempts int, destination string) (ClaimedJob, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var candidates []domain.ReceiptJob
	for _, j := range r.jobs {
		if j.Status == domain.ReceiptJobStatusPending && j.Attempts < maxAttempts {
			candidates = append(candidates, j)
		}
	}
	if len(candidates) == 0 {
		return ClaimedJob{}, false, nil
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i].CreatedAt.Before(candidates[j].CreatedAt) })
	j := candidates[0]
	j.Status = domain.ReceiptJobStatusProcessing
	if destination == "" || j.AIDestination == destination {
		j.Attempts++
	}
	j.ErrorMessage = ""
	j.UpdatedAt = time.Now().UTC()
	r.jobs[j.ID] = j
	return ClaimedJob{Job: j, Attachments: []domain.Attachment{r.attachments[j.AttachmentID]}}, true, nil
}

func (r *memoryReceiptRepo) CompleteJobWithDraftTransaction(_ context.Context, userID domain.UserID, jobID uuid.UUID, txInput DraftTransactionInput, _ json.RawMessage) (domain.Transaction, domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	j, ok := r.jobs[jobID]
	if !ok || j.UserID != userID {
		return domain.Transaction{}, domain.ReceiptJob{}, domain.ErrNotFound
	}
	now := time.Now().UTC()
	attID := txInput.AttachmentID
	tx := domain.Transaction{
		ID:                     uuid.New(),
		UserID:                 userID,
		CategoryID:             txInput.CategoryID,
		Type:                   txInput.Type,
		Status:                 domain.TransactionStatusDraftAI,
		AmountVND:              txInput.AmountVND,
		MerchantOrCounterparty: txInput.MerchantOrCounterparty,
		CounterpartyBank:       txInput.CounterpartyBank,
		CounterpartyAccount:    txInput.CounterpartyAccount,
		SuggestionSource:       txInput.SuggestionSource,
		Note:                   txInput.Note,
		OccurredAt:             txInput.OccurredAt,
		AttachmentID:           &attID,
		CreatedAt:              now,
		UpdatedAt:              now,
	}
	r.transactions[tx.ID] = tx
	txID := tx.ID
	j.Status = domain.ReceiptJobStatusSucceeded
	j.TransactionID = &txID
	j.ErrorMessage = ""
	j.UpdatedAt = now
	r.jobs[jobID] = j
	return tx, j, nil
}

func (r *memoryReceiptRepo) FailReceiptJob(_ context.Context, userID domain.UserID, jobID uuid.UUID, errMsg string, _ json.RawMessage) (domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	j, ok := r.jobs[jobID]
	if !ok || j.UserID != userID {
		return domain.ReceiptJob{}, domain.ErrNotFound
	}
	j.Status = domain.ReceiptJobStatusFailed
	j.ErrorMessage = errMsg
	j.UpdatedAt = time.Now().UTC()
	r.jobs[jobID] = j
	return j, nil
}

type mockAIProvider struct {
	fn func(ctx context.Context, images []Image, categories []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error)
}

func (m *mockAIProvider) Extract(ctx context.Context, images []Image, categories []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error) {
	return m.fn(ctx, images, categories)
}

type mockDriveSyncer struct {
	files map[string][]byte
}

func (d *mockDriveSyncer) Upload(_ context.Context, localPath, remoteName string) (string, error) {
	b, err := os.ReadFile(localPath)
	if err != nil {
		return "", err
	}
	id := "drv_" + remoteName
	d.files[id] = b
	return id, nil
}

func (d *mockDriveSyncer) Trash(_ context.Context, driveFileID string) error {
	delete(d.files, driveFileID)
	return nil
}

func (d *mockDriveSyncer) Download(_ context.Context, driveFileID, destPath string) error {
	b, ok := d.files[driveFileID]
	if !ok {
		return domain.ErrNotFound
	}
	return os.WriteFile(destPath, b, 0o600)
}

func TestWorkerSuccessFailureRetryAndColdReload(t *testing.T) {
	ctx := context.Background()
	local := storage.NewLocalFileStore(t.TempDir())
	drive := &mockDriveSyncer{files: make(map[string][]byte)}
	repo := newMemoryReceiptRepo()

	userA := uuid.New()
	userB := uuid.New()
	foodCatID := uuid.New()
	repo.categories[userA] = []domain.Category{
		{ID: foodCatID, UserID: userA, Name: "Ăn uống", Type: domain.TransactionTypeExpense},
	}

	svc := NewService(repo, local, drive)

	// 1. Upload cleans up local file if DB insert fails.
	repo.failCreate = true
	if _, err := svc.UploadReceipt(ctx, userA, [][]byte{testWebPBytes()}, 1, "test"); err == nil {
		t.Fatalf("expected upload error when DB fails")
	}
	repo.failCreate = false

	// 2. Upload succeeds -> queues pending job.
	uploaded, err := svc.UploadReceipt(ctx, userA, [][]byte{testWebPBytes()}, 1, "test")
	if err != nil {
		t.Fatalf("UploadReceipt failed: %v", err)
	}
	if uploaded.Job.Status != domain.ReceiptJobStatusPending {
		t.Fatalf("expected pending job, got %s", uploaded.Job.Status)
	}

	// Retry on pending job must fail with ErrReceiptJobNotRetryable.
	if _, err := svc.RetryJob(ctx, userA, uploaded.Job.ID, "test"); !errors.Is(err, domain.ErrReceiptJobNotRetryable) {
		t.Fatalf("expected ErrReceiptJobNotRetryable for pending job, got %v", err)
	}

	// 3. First worker attempt fails -> job becomes failed.
	failFirst := true
	provider := &mockAIProvider{
		fn: func(_ context.Context, _ []Image, _ []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error) {
			if failFirst {
				failFirst = false
				return domain.ReceiptExtractionResult{}, nil, domain.ErrAIExtractionFailed
			}
			return domain.ReceiptExtractionResult{
				Type:                   domain.TransactionTypeExpense,
				AmountVND:              65000,
				CategoryHint:           "an uong", // diacritic-folded match!
				MerchantOrCounterparty: "Highlands Coffee",
				OccurredAt:             "2026-12-10T09:15:00+07:00",
				Note:                   "Cà phê sáng",
				Confidence:             0.93,
			}, json.RawMessage(`{"type":"expense","amount_vnd":65000}`), nil
		},
	}
	worker := NewWorker(repo, local, drive, provider, WithWorkerLogger(func(string, ...any) {}))

	processed, err := worker.ProcessNext(ctx)
	if err != nil || !processed {
		t.Fatalf("first ProcessNext expected (true, nil), got (%v, %v)", processed, err)
	}
	failedJob, err := svc.GetJob(ctx, userA, uploaded.Job.ID)
	if err != nil || failedJob.Status != domain.ReceiptJobStatusFailed || failedJob.Attempts != 1 || failedJob.ErrorMessage == "" {
		t.Fatalf("expected failed job with attempts=1, got %+v err=%v", failedJob, err)
	}

	// Cross-tenant RetryJob/GetJob/ResolveAttachmentFile MUST return ErrNotFound.
	if _, err := svc.GetJob(ctx, userB, uploaded.Job.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant GetJob, got %v", err)
	}
	if _, err := svc.RetryJob(ctx, userB, uploaded.Job.ID, "test"); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant RetryJob, got %v", err)
	}
	if _, err := svc.ResolveAttachmentFile(ctx, userB, uploaded.Attachment.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant ResolveAttachmentFile, got %v", err)
	}

	// 4. Owner retries failed job -> returns to pending with cleared error_message.
	retried, err := svc.RetryJob(ctx, userA, uploaded.Job.ID, "test")
	if err != nil || retried.Status != domain.ReceiptJobStatusPending || retried.ErrorMessage != "" {
		t.Fatalf("expected retried pending job, got %+v err=%v", retried, err)
	}

	// 5. Second worker attempt succeeds -> creates draft_ai transaction with matched category.
	processed, err = worker.ProcessNext(ctx)
	if err != nil || !processed {
		t.Fatalf("second ProcessNext expected (true, nil), got (%v, %v)", processed, err)
	}
	succeededJob, err := svc.GetJob(ctx, userA, uploaded.Job.ID)
	if err != nil || succeededJob.Status != domain.ReceiptJobStatusSucceeded || succeededJob.TransactionID == nil || succeededJob.Attempts != 2 {
		t.Fatalf("expected succeeded job with txID, got %+v err=%v", succeededJob, err)
	}
	tx := repo.transactions[*succeededJob.TransactionID]
	if tx.Status != domain.TransactionStatusDraftAI || tx.AmountVND != 65000 || tx.CategoryID == nil || *tx.CategoryID != foodCatID {
		t.Fatalf("unexpected draft_ai transaction: %+v", tx)
	}
	if tx.Note != "" {
		t.Fatalf("expected a blank draft note even when AI supplied one, got %q", tx.Note)
	}
	if tx.AttachmentID == nil || *tx.AttachmentID != uploaded.Attachment.ID {
		t.Fatalf("expected transaction linked to attachment %s, got %+v", uploaded.Attachment.ID, tx.AttachmentID)
	}

	// Retry on succeeded job must fail with ErrReceiptJobNotRetryable.
	if _, err := svc.RetryJob(ctx, userA, uploaded.Job.ID, "test"); !errors.Is(err, domain.ErrReceiptJobNotRetryable) {
		t.Fatalf("expected ErrReceiptJobNotRetryable for succeeded job, got %v", err)
	}

	// 6. Cold reload via mock DriveSyncer when attachment transitions to cold_drive_only.
	coldPayload := testWebPBytes()
	drive.files["drv_cold_123"] = coldPayload
	att := repo.attachments[uploaded.Attachment.ID]
	att.StorageState = domain.AttachmentStorageColdDriveOnly
	att.DriveFileID = "drv_cold_123"
	repo.attachments[att.ID] = att
	_ = local.Delete(att.LocalRelPath)

	resolved, err := svc.ResolveAttachmentFile(ctx, userA, att.ID)
	if err != nil {
		t.Fatalf("cold ResolveAttachmentFile failed: %v", err)
	}
	gotBytes, readErr := io.ReadAll(resolved.Content)
	closeErr := resolved.Content.Close()
	if readErr != nil || closeErr != nil || !bytes.Equal(gotBytes, coldPayload) {
		t.Fatalf("cold reload bytes mismatch: len=%d readErr=%v closeErr=%v", len(gotBytes), readErr, closeErr)
	}
}

func TestWorkerCounterpartyMemoryOptionBAndTenantIsolation(t *testing.T) {
	ctx := context.Background()
	local := storage.NewLocalFileStore(t.TempDir())
	drive := &mockDriveSyncer{files: make(map[string][]byte)}
	repo := newMemoryReceiptRepo()

	userA := uuid.New()
	userB := uuid.New()

	foodCatA := uuid.New()
	billsCatA := uuid.New()
	foodCatB := uuid.New()
	repo.categories[userA] = []domain.Category{
		{ID: foodCatA, UserID: userA, Name: "Ăn uống", Type: domain.TransactionTypeExpense},
		{ID: billsCatA, UserID: userA, Name: "Hóa đơn & Nhà ở", Type: domain.TransactionTypeExpense},
	}
	repo.categories[userB] = []domain.Category{
		{ID: foodCatB, UserID: userB, Name: "Ăn uống", Type: domain.TransactionTypeExpense},
	}

	repo.rules = append(repo.rules, domain.CounterpartyRule{
		ID:                  uuid.New(),
		UserID:              userA,
		Type:                domain.TransactionTypeExpense,
		CounterpartyBank:    "TCB",
		CounterpartyAccount: "19036868123456",
		CategoryID:          &billsCatA,
		PreferredMerchant:   "Tiền phòng trọ",
		HitCount:            2,
		LastUsedAt:          time.Now().UTC(),
	})

	svc := NewService(repo, local, drive)
	upA, err := svc.UploadReceipt(ctx, userA, [][]byte{testWebPBytes()}, 1, "test")
	if err != nil {
		t.Fatalf("UploadReceipt A: %v", err)
	}
	upB, err := svc.UploadReceipt(ctx, userB, [][]byte{testWebPBytes()}, 1, "test")
	if err != nil {
		t.Fatalf("UploadReceipt B: %v", err)
	}
	upMasked, err := svc.UploadReceipt(ctx, userA, [][]byte{testWebPBytes()}, 1, "test")
	if err != nil {
		t.Fatalf("UploadReceipt masked: %v", err)
	}

	callIdx := 0
	provider := &mockAIProvider{
		fn: func(_ context.Context, _ []Image, _ []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error) {
			callIdx++
			if callIdx == 3 {
				// Masked account must NOT trigger counterparty memory lookup.
				return domain.ReceiptExtractionResult{
					Type:                   domain.TransactionTypeExpense,
					AmountVND:              120000,
					CategoryHint:           "Ăn uống",
					MerchantOrCounterparty: "NGUYEN VAN A",
					CounterpartyBank:       "TCB",
					CounterpartyAccount:    "****3456",
					OccurredAt:             "2026-12-10T10:00:00+07:00",
					Confidence:             0.90,
				}, json.RawMessage(`{"amount_vnd":120000}`), nil
			}
			// Bank omitted on receipt B/A transfer; AI guesses "Ăn uống" + raw holder "NGUYEN VAN A".
			return domain.ReceiptExtractionResult{
				Type:                   domain.TransactionTypeExpense,
				AmountVND:              3500000,
				CategoryHint:           "Ăn uống",
				MerchantOrCounterparty: "NGUYEN VAN A",
				CounterpartyBank:       "",
				CounterpartyAccount:    "1903 6868 1234 56",
				OccurredAt:             "2026-12-10T10:00:00+07:00",
				Note:                   "Chuyen khoan",
				Confidence:             0.95,
			}, json.RawMessage(`{"amount_vnd":3500000}`), nil
		},
	}

	worker := NewWorker(repo, local, drive, provider, WithWorkerLogger(func(string, ...any) {}))
	for i := 0; i < 3; i++ {
		if ok, err := worker.ProcessNext(ctx); err != nil || !ok {
			t.Fatalf("ProcessNext #%d expected (true, nil), got (%v, %v)", i+1, ok, err)
		}
	}

	jobA, _ := svc.GetJob(ctx, userA, upA.Job.ID)
	txA := repo.transactions[*jobA.TransactionID]
	if txA.CategoryID == nil || *txA.CategoryID != billsCatA ||
		txA.MerchantOrCounterparty != "Tiền phòng trọ" ||
		txA.CounterpartyBank != "TCB" ||
		txA.CounterpartyAccount != "19036868123456" ||
		txA.SuggestionSource != domain.SuggestionSourceAccountMemory {
		t.Fatalf("expected Option B counterparty memory applied for User A, got %+v", txA)
	}

	jobB, _ := svc.GetJob(ctx, userB, upB.Job.ID)
	txB := repo.transactions[*jobB.TransactionID]
	if txB.CategoryID == nil || *txB.CategoryID != foodCatB ||
		txB.MerchantOrCounterparty != "NGUYEN VAN A" ||
		txB.SuggestionSource != domain.SuggestionSourceAIHint {
		t.Fatalf("expected zero leak + AI fallback for User B, got %+v", txB)
	}

	jobMasked, _ := svc.GetJob(ctx, userA, upMasked.Job.ID)
	txMasked := repo.transactions[*jobMasked.TransactionID]
	if txMasked.SuggestionSource != domain.SuggestionSourceAIHint || txMasked.MerchantOrCounterparty != "NGUYEN VAN A" {
		t.Fatalf("expected masked account to skip account_memory, got %+v", txMasked)
	}
}
