package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/receipt"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

type memoryReceiptRepo struct {
	mu          sync.Mutex
	attachments map[uuid.UUID]domain.Attachment
	jobs        map[uuid.UUID]domain.ReceiptJob
	categories  map[domain.UserID][]domain.Category
}

func newMemoryReceiptRepo() *memoryReceiptRepo {
	return &memoryReceiptRepo{
		attachments: make(map[uuid.UUID]domain.Attachment),
		jobs:        make(map[uuid.UUID]domain.ReceiptJob),
		categories:  make(map[domain.UserID][]domain.Category),
	}
}

func (r *memoryReceiptRepo) CreateAttachmentsAndJob(_ context.Context, userID domain.UserID, atts []domain.Attachment, job domain.ReceiptJob) ([]domain.Attachment, domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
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

func (r *memoryReceiptRepo) FindCounterpartyRule(_ context.Context, _ domain.UserID, _ domain.TransactionType, _, _ string) (domain.CounterpartyRule, bool, error) {
	return domain.CounterpartyRule{}, false, nil
}

func (r *memoryReceiptRepo) ClaimNextPendingJob(_ context.Context, maxAttempts int, destination string) (receipt.ClaimedJob, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, j := range r.jobs {
		if j.Status == domain.ReceiptJobStatusPending && j.Attempts < maxAttempts {
			j.Status = domain.ReceiptJobStatusProcessing
			if destination == "" || j.AIDestination == destination {
				j.Attempts++
			}
			j.UpdatedAt = time.Now().UTC()
			r.jobs[j.ID] = j
			return receipt.ClaimedJob{Job: j, Attachments: []domain.Attachment{r.attachments[j.AttachmentID]}}, true, nil
		}
	}
	return receipt.ClaimedJob{}, false, nil
}

func (r *memoryReceiptRepo) CompleteJobWithDraftTransaction(_ context.Context, userID domain.UserID, jobID uuid.UUID, txInput receipt.DraftTransactionInput, _ json.RawMessage) (domain.Transaction, domain.ReceiptJob, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	j, ok := r.jobs[jobID]
	if !ok || j.UserID != userID {
		return domain.Transaction{}, domain.ReceiptJob{}, domain.ErrNotFound
	}
	txID := uuid.New()
	j.Status = domain.ReceiptJobStatusSucceeded
	j.TransactionID = &txID
	j.ErrorMessage = ""
	r.jobs[jobID] = j
	attID := txInput.AttachmentID
	return domain.Transaction{
		ID:                     txID,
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
	}, j, nil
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
	r.jobs[jobID] = j
	return j, nil
}

type memoryDriveSyncer struct {
	blobs map[string][]byte
}

func (d *memoryDriveSyncer) Upload(_ context.Context, localPath, remoteName string) (string, error) {
	b, err := os.ReadFile(localPath)
	if err != nil {
		return "", err
	}
	id := "drv_" + remoteName
	d.blobs[id] = b
	return id, nil
}

func (d *memoryDriveSyncer) Trash(_ context.Context, driveFileID string) error {
	delete(d.blobs, driveFileID)
	return nil
}

func (d *memoryDriveSyncer) Download(_ context.Context, driveFileID, destPath string) error {
	b, ok := d.blobs[driveFileID]
	if !ok {
		return domain.ErrNotFound
	}
	return os.WriteFile(destPath, b, 0o600)
}

func sampleWebPFixture() []byte {
	return []byte{'R', 'I', 'F', 'F', 0x10, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' ', 0x04, 0x00, 0x00, 0x00}
}

func testDestination(t *testing.T, h http.Handler, token string) string {
	t.Helper()
	if token == "" {
		return ""
	}
	resp := doJSONRequest(t, h, http.MethodGet, "/api/v1/receipt-jobs", token, nil)
	var list receiptJobsResponse
	if err := json.Unmarshal(resp.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if list.Destination == nil {
		return ""
	}
	return list.Destination.ID
}

func doMultipartUpload(t *testing.T, handler http.Handler, token, fieldName, filename, contentType string, content []byte) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if err := mw.WriteField("aiDestination", testDestination(t, handler, token)); err != nil {
		t.Fatal(err)
	}
	if fieldName != "" {
		hdr := make(textproto.MIMEHeader)
		hdr.Set("Content-Disposition", `form-data; name="`+fieldName+`"; filename="`+filename+`"`)
		if contentType != "" {
			hdr.Set("Content-Type", contentType)
		}
		part, err := mw.CreatePart(hdr)
		if err != nil {
			t.Fatalf("CreatePart: %v", err)
		}
		if _, err := part.Write(content); err != nil {
			t.Fatalf("part.Write: %v", err)
		}
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("multipart Close: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/receipts/upload", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func setupPhase3TestHarness(t *testing.T) (http.Handler, *memoryReceiptRepo, *storage.LocalFileStore, *memoryDriveSyncer, string, string, string) {
	return setupReceipts(t, true)
}

func setupReceipts(t *testing.T, configured bool) (http.Handler, *memoryReceiptRepo, *storage.LocalFileStore, *memoryDriveSyncer, string, string, string) {
	t.Helper()
	ctx := context.Background()
	authRepo := newMemoryAuthRepo()
	mail := &mockMailer{}
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)

	tm, err := auth.NewTokenManager("test-secret-key-at-least-32-bytes!", 24*time.Hour)
	if err != nil {
		t.Fatalf("NewTokenManager: %v", err)
	}
	authSvc := auth.NewService(authRepo, tm, mail, "https://billbox.example.com",
		auth.WithBcryptCost(bcrypt.MinCost),
		auth.WithClock(func() time.Time { return now }),
	)
	if err := authSvc.EnsureBootstrapAdmin(ctx, "admin@billbox.local", "Boss Admin", "AdminPass123!"); err != nil {
		t.Fatalf("EnsureBootstrapAdmin: %v", err)
	}
	adminJWT, adminUser, err := authSvc.Login(ctx, "admin@billbox.local", "AdminPass123!")
	if err != nil {
		t.Fatalf("admin login: %v", err)
	}

	inviteMember := func(email, name string) string {
		if _, err := authSvc.CreateInvite(ctx, adminUser, email); err != nil {
			t.Fatalf("CreateInvite(%s): %v", email, err)
		}
		jwtTok, _, err := authSvc.AcceptInvite(ctx, mail.LastToken(), name, "MemberPass123!")
		if err != nil {
			t.Fatalf("AcceptInvite(%s): %v", email, err)
		}
		return jwtTok
	}

	userAToken := inviteMember("usera@billbox.local", "User A")
	userBToken := inviteMember("userb@billbox.local", "User B")

	receiptRepo := newMemoryReceiptRepo()
	localStore := storage.NewLocalFileStore(t.TempDir())
	drive := &memoryDriveSyncer{blobs: make(map[string][]byte)}
	receiptSvc := receipt.NewService(receiptRepo, localStore, drive)

	ai, err := receipt.OpenAISettings(t.TempDir(), "billbox_test", "local_test_only")
	if err != nil {
		t.Fatal(err)
	}
	if configured {
		if err := ai.Save(receipt.AISettingsInput{BaseURL: "https://vision.example/v1", Model: "test"}); err != nil {
			t.Fatal(err)
		}
	}
	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{
		AI:       ai,
		DBHealth: stubDBChecker{connected: true},
		Auth:     authSvc,
		Receipts: receiptSvc,
	})
	return router, receiptRepo, localStore, drive, adminJWT, userAToken, userBToken
}

func TestPhase3ReceiptEndpointsAndZeroPeekMatrix(t *testing.T) {
	router, repo, localStore, drive, adminToken, userAToken, userBToken := setupPhase3TestHarness(t)

	// 1. Unauthenticated access rejected with 401.
	if rec := doMultipartUpload(t, router, "", "file", "receipt.webp", "image/webp", sampleWebPFixture()); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 uploading without token, got %d", rec.Code)
	}
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/receipt-jobs", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 listing receipt jobs without token, got %d", rec.Code)
	}

	// 2. Reject invalid file types even when filename & Content-Type spoof image/webp.
	rec := doMultipartUpload(t, router, userAToken, "file", "evil.webp", "image/webp", []byte("%PDF-1.7\nfake"))
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for spoofed PDF, got %d: %s", rec.Code, rec.Body.String())
	}
	rec = doMultipartUpload(t, router, userAToken, "file", "xss.webp", "image/webp", []byte("<svg onload=alert(1)></svg>"))
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for spoofed SVG, got %d: %s", rec.Code, rec.Body.String())
	}

	// Missing 'file' field -> 400.
	rec = doMultipartUpload(t, router, userAToken, "other", "receipt.webp", "image/webp", sampleWebPFixture())
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when 'file' field missing, got %d", rec.Code)
	}

	// Oversized file (> 10 MiB) -> 413.
	oversized := append(sampleWebPFixture(), make([]byte, storage.MaxReceiptBytes)...)
	rec = doMultipartUpload(t, router, userAToken, "file", "huge.webp", "image/webp", oversized)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for >10MB upload, got %d: %s", rec.Code, rec.Body.String())
	}

	// 3. Valid WebP upload -> 202 Accepted with attachment + pending job.
	webpBytes := sampleWebPFixture()
	rec = doMultipartUpload(t, router, userAToken, "file", "bill.webp", "image/webp", webpBytes)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("expected 202 Accepted for valid WebP upload, got %d: %s", rec.Code, rec.Body.String())
	}
	var uploaded receipt.UploadResult
	if err := json.NewDecoder(rec.Body).Decode(&uploaded); err != nil {
		t.Fatalf("decode upload response: %v", err)
	}
	if uploaded.Attachment.MimeType != "image/webp" || uploaded.Attachment.StorageState != domain.AttachmentStorageHotLocal {
		t.Fatalf("unexpected attachment: %+v", uploaded.Attachment)
	}
	if uploaded.Job.Status != domain.ReceiptJobStatusPending || uploaded.Job.AttachmentID != uploaded.Attachment.ID {
		t.Fatalf("unexpected job: %+v", uploaded.Job)
	}

	// 4. Owner can list & get job, and retry on pending job returns 409 Conflict.
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/receipt-jobs", userAToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /receipt-jobs expected 200, got %d", rec.Code)
	}
	var listResp receiptJobsResponse
	_ = json.NewDecoder(rec.Body).Decode(&listResp)
	if len(listResp.Jobs) != 1 || listResp.Jobs[0].ID != uploaded.Job.ID {
		t.Fatalf("unexpected jobs list: %+v", listResp.Jobs)
	}

	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/receipt-jobs/"+uploaded.Job.ID.String(), userAToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /receipt-jobs/{id} expected 200, got %d", rec.Code)
	}
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/receipt-jobs/"+uploaded.Job.ID.String()+"/retry", userAToken, map[string]string{"aiDestination": testDestination(t, router, userAToken)})
	if rec.Code != http.StatusConflict {
		t.Fatalf("POST /retry on pending job expected 409, got %d", rec.Code)
	}

	// Transition job to failed, verify retry returns 202 and resets to pending.
	repo.mu.Lock()
	j := repo.jobs[uploaded.Job.ID]
	j.Status = domain.ReceiptJobStatusFailed
	j.Attempts = 1
	j.ErrorMessage = "upstream timeout"
	repo.jobs[j.ID] = j
	repo.mu.Unlock()

	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/receipt-jobs/"+uploaded.Job.ID.String()+"/retry", userAToken, map[string]string{"aiDestination": testDestination(t, router, userAToken)})
	if rec.Code != http.StatusAccepted {
		t.Fatalf("POST /retry on failed job expected 202, got %d: %s", rec.Code, rec.Body.String())
	}
	var retried receiptJobResponse
	_ = json.NewDecoder(rec.Body).Decode(&retried)
	if retried.Job.Status != domain.ReceiptJobStatusPending || retried.Job.ErrorMessage != "" {
		t.Fatalf("expected pending retried job, got %+v", retried.Job)
	}

	// 5. Owner can download attachment file with proper Content-Type and nosniff header.
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/attachments/"+uploaded.Attachment.ID.String()+"/file", userAToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /attachments/{id}/file expected 200, got %d", rec.Code)
	}
	if rec.Header().Get("Content-Type") != "image/webp" || rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unexpected headers: Content-Type=%q X-Content-Type-Options=%q", rec.Header().Get("Content-Type"), rec.Header().Get("X-Content-Type-Options"))
	}
	gotBody, _ := io.ReadAll(rec.Body)
	if !bytes.Equal(gotBody, webpBytes) {
		t.Fatalf("downloaded attachment bytes mismatch")
	}

	// 6. Cold Drive reload transparently streams bytes to owner when local copy is purged.
	drive.blobs["drv_http_cold"] = webpBytes
	repo.mu.Lock()
	att := repo.attachments[uploaded.Attachment.ID]
	_ = localStore.Delete(att.LocalRelPath)
	att.StorageState = domain.AttachmentStorageColdDriveOnly
	att.DriveFileID = "drv_http_cold"
	repo.attachments[att.ID] = att
	repo.mu.Unlock()

	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/attachments/"+uploaded.Attachment.ID.String()+"/file", userAToken, nil)
	if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), webpBytes) {
		t.Fatalf("cold attachment reload expected 200 with exact bytes, got code=%d len=%d", rec.Code, rec.Body.Len())
	}

	// 7. STRICT CROSS-TENANT & ZERO-PEEK 404 MATRIX:
	// Neither User B nor Admin can GET job, retry job, download attachment, or see User A's jobs.
	repo.mu.Lock()
	j = repo.jobs[uploaded.Job.ID]
	j.Status = domain.ReceiptJobStatusFailed
	repo.jobs[j.ID] = j
	repo.mu.Unlock()

	for _, actor := range []struct {
		name  string
		token string
	}{
		{"userB", userBToken},
		{"admin", adminToken},
	} {
		if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/receipt-jobs/"+uploaded.Job.ID.String(), actor.token, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s GET User A receipt job expected 404, got %d", actor.name, rec.Code)
		}
		if rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/receipt-jobs/"+uploaded.Job.ID.String()+"/retry", actor.token, map[string]string{"aiDestination": testDestination(t, router, actor.token)}); rec.Code != http.StatusNotFound {
			t.Fatalf("%s POST retry User A receipt job expected 404, got %d", actor.name, rec.Code)
		}
		if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/attachments/"+uploaded.Attachment.ID.String()+"/file", actor.token, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s GET User A attachment file expected 404, got %d", actor.name, rec.Code)
		}
		rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/receipt-jobs", actor.token, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s GET /receipt-jobs expected 200, got %d", actor.name, rec.Code)
		}
		var actorJobs receiptJobsResponse
		_ = json.NewDecoder(rec.Body).Decode(&actorJobs)
		if len(actorJobs.Jobs) != 0 {
			t.Fatalf("%s leaked %d jobs from User A!", actor.name, len(actorJobs.Jobs))
		}
	}
}

func TestReceiptsUnavailableReturns503WhenUnconfigured(t *testing.T) {
	ctx := context.Background()
	authRepo := newMemoryAuthRepo()
	tm, _ := auth.NewTokenManager("test-secret-key-at-least-32-bytes!", time.Hour)
	authSvc := auth.NewService(authRepo, tm, &mockMailer{}, "https://billbox.example.com", auth.WithBcryptCost(bcrypt.MinCost))
	_ = authSvc.EnsureBootstrapAdmin(ctx, "admin@billbox.local", "Admin", "AdminPass123!")
	tok, _, _ := authSvc.Login(ctx, "admin@billbox.local", "AdminPass123!")

	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{
		Auth:     authSvc,
		Receipts: nil,
	})
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/receipt-jobs", tok, nil); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when receipt service is nil, got %d", rec.Code)
	}
}

func TestReceiptBatchRejectsInvalidPagesAndSplit(t *testing.T) {
	for _, tc := range []struct {
		name, split string
		last        []byte
		count       int
		status      int
	}{
		{"invalid second page", "2", []byte("invalid"), 2, http.StatusUnsupportedMediaType},
		{"zero participants", "0", sampleWebPFixture(), 2, http.StatusBadRequest},
		{"fractional participants", "1.5", sampleWebPFixture(), 2, http.StatusBadRequest},
		{"oversize group", "2", make([]byte, storage.MaxReceiptBytes), 2, http.StatusRequestEntityTooLarge},
		{"two pages", "3", sampleWebPFixture(), 2, http.StatusAccepted},
		{"five pages", "1", sampleWebPFixture(), 5, http.StatusAccepted},
		{"six pages", "1", sampleWebPFixture(), 6, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, repo, _, _, _, token, _ := setupPhase3TestHarness(t)
			var buf bytes.Buffer
			mw := multipart.NewWriter(&buf)
			if err := mw.WriteField("aiDestination", testDestination(t, h, token)); err != nil {
				t.Fatal(err)
			}
			if err := mw.WriteField("splitCount", tc.split); err != nil {
				t.Fatal(err)
			}
			pages := make([][]byte, tc.count)
			for i := range pages {
				pages[i] = sampleWebPFixture()
			}
			pages[tc.count-1] = tc.last
			for _, page := range pages {
				part, err := mw.CreateFormFile("file", "page.webp")
				if err != nil {
					t.Fatal(err)
				}
				if _, err := part.Write(page); err != nil {
					t.Fatal(err)
				}
			}
			if err := mw.Close(); err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/receipts/upload", &buf)
			req.Header.Set("Content-Type", mw.FormDataContentType())
			req.Header.Set("Authorization", "Bearer "+token)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != tc.status {
				t.Errorf("got %d want %d", rec.Code, tc.status)
			}
			if tc.status == http.StatusAccepted {
				if len(repo.jobs) != 1 || len(repo.attachments) != len(pages) {
					t.Errorf("jobs=%d images=%d", len(repo.jobs), len(repo.attachments))
				}
			} else if len(repo.jobs)+len(repo.attachments) != 0 {
				t.Error("failed upload left records behind")
			}
		})
	}
}

func TestAISettingsAccessAndSecrets(t *testing.T) {
	h, _, _, _, admin, member, _ := setupPhase3TestHarness(t)
	const path = "/api/v1/settings/ai"
	const key = "secret-example"
	body := map[string]string{"baseUrl": "https://ai.example/v1", "model": "example/vision", "apiKey": key}
	for _, method := range []string{http.MethodGet, http.MethodPatch} {
		for token, want := range map[string]int{"": 401, member: 403, admin: 200} {
			rec := doJSONRequest(t, h, method, path, token, body)
			if rec.Code != want || bytes.Contains(rec.Body.Bytes(), []byte(key)) {
				t.Errorf("unsafe settings response %s, status %d, want %d", method, rec.Code, want)
			}
		}
	}
	rec := doJSONRequest(t, h, "GET", path, admin, nil)
	var result receipt.AISettings
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || !result.HasAPIKey || result.Model != "example/vision" || bytes.Contains(rec.Body.Bytes(), []byte(key)) {
		t.Error("expected saved model and key indicator only")
	}
}

func TestMissingAIConfigurationPreservesAttemptsAndFiles(t *testing.T) {
	h, repo, _, _, admin, member, _ := setupReceipts(t, false)
	list := doJSONRequest(t, h, "GET", "/api/v1/receipt-jobs", member, nil)
	if list.Code != 200 || !bytes.Contains(list.Body.Bytes(), []byte(`"aiConfigured":false`)) {
		t.Fatal("missing setup indicator")
	}
	upload := func() int {
		return doMultipartUpload(t, h, member, "file", "receipt.webp", "image/webp", sampleWebPFixture()).Code
	}
	if upload() != 503 || len(repo.jobs) != 0 || len(repo.attachments) != 0 {
		t.Fatal("must not consume an attempt before setup")
	}
	rec := doJSONRequest(t, h, "PATCH", "/api/v1/settings/ai", admin, map[string]string{"baseUrl": "https://example.test/v1", "model": "test"})
	if rec.Code != 200 || upload() != 202 || len(repo.jobs) != 1 {
		t.Fatal("configured server must accept immediately")
	}
}

func TestStaleAIDestinationBlocksUploadAndRetry(t *testing.T) {
	h, repo, _, _, admin, owner, _ := setupPhase3TestHarness(t)
	previous := testDestination(t, h, owner)
	if previous == "" {
		t.Fatal("missing AI destination")
	}
	rec := doJSONRequest(t, h, "PATCH", "/api/v1/settings/ai", admin, map[string]string{"baseUrl": "https://changed.example/v1", "model": "changed"})
	if rec.Code != 200 {
		t.Fatal(rec.Code)
	}
	var buf bytes.Buffer
	form := multipart.NewWriter(&buf)
	if err := form.WriteField("aiDestination", previous); err != nil {
		t.Fatal(err)
	}
	page, err := form.CreateFormFile("file", "receipt.webp")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := page.Write(sampleWebPFixture()); err != nil {
		t.Fatal(err)
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPost, "/api/v1/receipts/upload", &buf)
	r.Header.Set("Content-Type", form.FormDataContentType())
	r.Header.Set("Authorization", "Bearer "+owner)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != 409 || len(repo.jobs) != 0 || len(repo.attachments) != 0 {
		t.Fatalf("stale upload status %d", rec.Code)
	}
	retry := doJSONRequest(t, h, "POST", "/api/v1/receipt-jobs/"+uuid.NewString()+"/retry", owner, map[string]string{"aiDestination": previous})
	if retry.Code != 409 || !bytes.Contains(retry.Body.Bytes(), []byte("ai_changed")) {
		t.Fatalf("retry status %d", retry.Code)
	}
}
