package receipt

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
)

const (
	// MaxJobAttempts caps total AI extraction attempts per ReceiptJob.
	MaxJobAttempts = 3

	defaultJobListLimit = 50
	maxJobListLimit     = 200
)

// UploadResult bundles the newly persisted Attachment and queued ReceiptJob.
type UploadResult struct {
	Attachment domain.Attachment `json:"attachment"`
	Job        domain.ReceiptJob `json:"job"`
}

// ResolvedAttachmentFile provides a streamable reader and metadata for an owner-verified attachment.
type ResolvedAttachmentFile struct {
	Attachment domain.Attachment
	Content    io.ReadCloser
	MimeType   string
	Size       int64
}

// ClaimedJob pairs an atomically claimed pending job with its Attachment record.
type ClaimedJob struct {
	Job        domain.ReceiptJob
	Attachment domain.Attachment
}

// DraftTransactionInput holds validated AI-extracted fields used to create a draft_ai transaction.
type DraftTransactionInput struct {
	CategoryID             *uuid.UUID
	Type                   domain.TransactionType
	AmountVND              int64
	MerchantOrCounterparty string
	CounterpartyBank       string
	CounterpartyAccount    string
	SuggestionSource       domain.SuggestionSource
	Note                   string
	OccurredAt             time.Time
	AttachmentID           uuid.UUID
}

// Repository defines database operations for attachments and receipt jobs.
// Every user-facing operation accepts userID domain.UserID immediately after ctx (Rule 1).
type Repository interface {
	CreateAttachmentAndJob(ctx context.Context, userID domain.UserID, att domain.Attachment, job domain.ReceiptJob) (domain.Attachment, domain.ReceiptJob, error)
	ListReceiptJobs(ctx context.Context, userID domain.UserID, limit int) ([]domain.ReceiptJob, error)
	GetReceiptJob(ctx context.Context, userID domain.UserID, jobID uuid.UUID) (domain.ReceiptJob, error)
	ClearFailedJobs(ctx context.Context, userID domain.UserID) (int64, error)
	RetryReceiptJob(ctx context.Context, userID domain.UserID, jobID uuid.UUID, maxAttempts int) (domain.ReceiptJob, error)
	GetAttachment(ctx context.Context, userID domain.UserID, attachmentID uuid.UUID) (domain.Attachment, error)
	ListUserCategories(ctx context.Context, userID domain.UserID) ([]domain.Category, error)
	FindCounterpartyRule(ctx context.Context, userID domain.UserID, txType domain.TransactionType, bank, account string) (domain.CounterpartyRule, bool, error)

	// Background worker queue methods (never exposed directly to HTTP callers):
	ClaimNextPendingJob(ctx context.Context, maxAttempts int) (ClaimedJob, bool, error)
	CompleteJobWithDraftTransaction(ctx context.Context, userID domain.UserID, jobID uuid.UUID, txInput DraftTransactionInput, aiRawJSON json.RawMessage) (domain.Transaction, domain.ReceiptJob, error)
	FailReceiptJob(ctx context.Context, userID domain.UserID, jobID uuid.UUID, errMsg string, aiRawJSON json.RawMessage) (domain.ReceiptJob, error)
}

// ServiceOption customizes Service behavior.
type ServiceOption func(*Service)

func WithCleanupNotifier(notify func()) ServiceOption {
	return func(s *Service) { s.notifyCleanup = notify }
}

// WithWorkerNotifier registers a callback invoked after queueing or retrying a job so the
// background worker wakes immediately without waiting for its next poll tick.
func WithWorkerNotifier(notify func()) ServiceOption {
	return func(s *Service) {
		s.notifyWorker = notify
	}
}

// WithMaxAttempts overrides the maximum allowed attempts per ReceiptJob.
func WithMaxAttempts(maxAttempts int) ServiceOption {
	return func(s *Service) {
		if maxAttempts > 0 {
			s.maxAttempts = maxAttempts
		}
	}
}

// Service orchestrates strictly tenant-scoped receipt uploads, job inspection/retries,
// and owner-verified attachment streaming across local NVMe and Google Drive cold storage.
type Service struct {
	repo          Repository
	local         *storage.LocalFileStore
	drive         storage.DriveSyncer
	maxAttempts   int
	notifyWorker  func()
	notifyCleanup func()
}

// NewService constructs a receipt Service.
func NewService(repo Repository, local *storage.LocalFileStore, drive storage.DriveSyncer, opts ...ServiceOption) *Service {
	s := &Service{
		repo:        repo,
		local:       local,
		drive:       drive,
		maxAttempts: MaxJobAttempts,
	}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// UploadReceipt validates file size and magic bytes, saves the image atomically under UPLOAD_DIR,
// and inserts both the Attachment (hot_local) and ReceiptJob (pending) in a single DB transaction.
// If the database insert fails, the saved local file is cleaned up immediately.
func (s *Service) UploadReceipt(
	ctx context.Context,
	userID domain.UserID,
	_ string, // client filename is untrusted; extension is derived from magic bytes
	_ string, // client Content-Type is untrusted; MIME type is derived from magic bytes
	rawBytes []byte,
) (UploadResult, error) {
	if userID == uuid.Nil {
		return UploadResult{}, fmt.Errorf("%w: authenticated user id is required", domain.ErrUnauthorized)
	}
	if s.local == nil || s.repo == nil {
		return UploadResult{}, fmt.Errorf("%w: receipt storage is unavailable", domain.ErrAttachmentUnavailable)
	}

	attachmentID := uuid.New()
	jobID := uuid.New()

	stored, err := s.local.Save(userID, attachmentID, rawBytes)
	if err != nil {
		return UploadResult{}, err
	}

	att := domain.Attachment{
		ID:           attachmentID,
		UserID:       userID,
		StorageState: domain.AttachmentStorageHotLocal,
		LocalRelPath: stored.RelPath,
		MimeType:     stored.MimeType,
		ByteSize:     stored.ByteSize,
		SHA256:       stored.SHA256,
	}
	job := domain.ReceiptJob{
		ID:           jobID,
		UserID:       userID,
		AttachmentID: attachmentID,
		Status:       domain.ReceiptJobStatusPending,
		Attempts:     0,
	}

	createdAtt, createdJob, err := s.repo.CreateAttachmentAndJob(ctx, userID, att, job)
	if err != nil {
		_ = s.local.Delete(stored.RelPath)
		return UploadResult{}, err
	}

	if s.notifyWorker != nil {
		s.notifyWorker()
	}

	return UploadResult{
		Attachment: createdAtt,
		Job:        createdJob,
	}, nil
}

// ListJobs returns recent receipt jobs belonging exclusively to userID.
func (s *Service) ListJobs(ctx context.Context, userID domain.UserID, limit int) ([]domain.ReceiptJob, error) {
	if limit == 0 {
		limit = defaultJobListLimit
	} else if limit < 0 || limit > maxJobListLimit {
		return nil, fmt.Errorf("%w: limit must be between 1 and %d", domain.ErrInvalidInput, maxJobListLimit)
	}

	jobs, err := s.repo.ListReceiptJobs(ctx, userID, limit)
	if err != nil {
		return nil, err
	}
	if jobs == nil {
		return []domain.ReceiptJob{}, nil
	}
	return jobs, nil
}

func (s *Service) ClearFailedJobs(ctx context.Context, userID domain.UserID) (int64, error) {
	count, err := s.repo.ClearFailedJobs(ctx, userID)
	if err == nil && count > 0 && s.notifyCleanup != nil {
		s.notifyCleanup()
	}
	return count, err
}

// GetJob fetches a single receipt job owned by userID, returning domain.ErrNotFound otherwise.
func (s *Service) GetJob(ctx context.Context, userID domain.UserID, jobID uuid.UUID) (domain.ReceiptJob, error) {
	return s.repo.GetReceiptJob(ctx, userID, jobID)
}

// RetryJob re-queues a failed receipt job owned by userID back to pending when attempts < maxAttempts.
func (s *Service) RetryJob(ctx context.Context, userID domain.UserID, jobID uuid.UUID) (domain.ReceiptJob, error) {
	job, err := s.repo.RetryReceiptJob(ctx, userID, jobID, s.maxAttempts)
	if err != nil {
		return domain.ReceiptJob{}, err
	}
	if s.notifyWorker != nil {
		s.notifyWorker()
	}
	return job, nil
}

// ResolveAttachmentFile verifies attachment ownership (user_id == userID) and returns a
// streamable reader from local NVMe (hot_local/synced) or transparently via DriveSyncer (cold_drive_only).
func (s *Service) ResolveAttachmentFile(
	ctx context.Context,
	userID domain.UserID,
	attachmentID uuid.UUID,
) (ResolvedAttachmentFile, error) {
	att, err := s.repo.GetAttachment(ctx, userID, attachmentID)
	if err != nil {
		return ResolvedAttachmentFile{}, err
	}
	if att.UserID != userID {
		return ResolvedAttachmentFile{}, domain.ErrNotFound
	}

	return openAttachmentContent(ctx, att, s.local, s.drive)
}

func openAttachmentContent(
	ctx context.Context,
	att domain.Attachment,
	local *storage.LocalFileStore,
	drive storage.DriveSyncer,
) (ResolvedAttachmentFile, error) {
	switch att.StorageState {
	case domain.AttachmentStorageHotLocal, domain.AttachmentStorageSynced:
		if local != nil && strings.TrimSpace(att.LocalRelPath) != "" {
			f, err := local.Open(att.LocalRelPath)
			if err == nil {
				size := att.ByteSize
				if info, statErr := f.Stat(); statErr == nil {
					size = info.Size()
				}
				return ResolvedAttachmentFile{
					Attachment: att,
					Content:    f,
					MimeType:   att.MimeType,
					Size:       size,
				}, nil
			}
			// If synced and local file disappeared unexpectedly, fall through to Drive download.
			if !(att.StorageState == domain.AttachmentStorageSynced && errors.Is(err, os.ErrNotExist) && strings.TrimSpace(att.DriveFileID) != "" && drive != nil) {
				return ResolvedAttachmentFile{}, fmt.Errorf("%w: local file unavailable", domain.ErrAttachmentUnavailable)
			}
		}
		if att.StorageState == domain.AttachmentStorageSynced && strings.TrimSpace(att.DriveFileID) != "" && drive != nil {
			return downloadFromDriveToTempReader(ctx, att, drive)
		}
		return ResolvedAttachmentFile{}, fmt.Errorf("%w: local attachment unavailable", domain.ErrAttachmentUnavailable)

	case domain.AttachmentStorageColdDriveOnly:
		if strings.TrimSpace(att.DriveFileID) == "" || drive == nil {
			return ResolvedAttachmentFile{}, fmt.Errorf("%w: cold drive attachment cannot be fetched", domain.ErrAttachmentUnavailable)
		}
		return downloadFromDriveToTempReader(ctx, att, drive)

	default:
		return ResolvedAttachmentFile{}, fmt.Errorf("%w: unknown attachment storage state %q", domain.ErrAttachmentUnavailable, att.StorageState)
	}
}

func downloadFromDriveToTempReader(
	ctx context.Context,
	att domain.Attachment,
	drive storage.DriveSyncer,
) (ResolvedAttachmentFile, error) {
	tmpFile, err := os.CreateTemp("", "billbox-cold-*.img")
	if err != nil {
		return ResolvedAttachmentFile{}, fmt.Errorf("%w: allocate temp file: %v", domain.ErrAttachmentUnavailable, err)
	}
	tmpPath := tmpFile.Name()
	_ = tmpFile.Close()

	if err := drive.Download(ctx, att.DriveFileID, tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return ResolvedAttachmentFile{}, fmt.Errorf("%w: download from drive failed: %v", domain.ErrAttachmentUnavailable, err)
	}

	f, err := os.Open(tmpPath)
	if err != nil {
		_ = os.Remove(tmpPath)
		return ResolvedAttachmentFile{}, fmt.Errorf("%w: open downloaded attachment: %v", domain.ErrAttachmentUnavailable, err)
	}

	size := att.ByteSize
	if info, statErr := f.Stat(); statErr == nil {
		size = info.Size()
	}

	return ResolvedAttachmentFile{
		Attachment: att,
		Content:    &tempFileReadCloser{File: f, path: tmpPath},
		MimeType:   att.MimeType,
		Size:       size,
	}, nil
}

type tempFileReadCloser struct {
	*os.File
	path string
}

func (t *tempFileReadCloser) Close() error {
	closeErr := t.File.Close()
	removeErr := os.Remove(t.path)
	if closeErr != nil {
		return closeErr
	}
	if removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
		return removeErr
	}
	return nil
}
