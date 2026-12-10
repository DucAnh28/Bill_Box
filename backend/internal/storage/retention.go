package storage

import (
	"context"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
)

const defaultRetentionBatchSize = 25

// RetentionRepository persists hybrid storage state transitions for attachments.
// Every state mutation accepts userID immediately after ctx (CODING_STANDARDS.md Rule 1).
type RetentionRepository interface {
	ListAttachmentsPendingSync(ctx context.Context, limit int) ([]domain.Attachment, error)
	MarkAttachmentSynced(ctx context.Context, userID domain.UserID, attachmentID uuid.UUID, driveFileID string, syncedAt time.Time) error
	ListAttachmentsEligibleForPurge(ctx context.Context, cutoff time.Time, limit int) ([]domain.Attachment, error)
	MarkAttachmentCold(ctx context.Context, userID domain.UserID, attachmentID uuid.UUID, purgedAt time.Time) error
}

// RetentionRunStats summarizes work performed during one RetentionSyncer.RunOnce cycle.
type RetentionRunStats struct {
	SyncedCount int
	PurgedCount int
	SyncErrors  int
	PurgeErrors int
}

// RetentionOption customizes RetentionSyncer behavior.
type RetentionOption func(*RetentionSyncer)

// WithRetentionClock overrides the clock for deterministic 90-day cutoff tests.
func WithRetentionClock(now func() time.Time) RetentionOption {
	return func(r *RetentionSyncer) {
		if now != nil {
			r.now = now
		}
	}
}

// WithRetentionBatchSize configures the maximum records processed per phase in RunOnce.
func WithRetentionBatchSize(size int) RetentionOption {
	return func(r *RetentionSyncer) {
		if size > 0 {
			r.batchSize = size
		}
	}
}

// WithRetentionLogger overrides the background logger.
func WithRetentionLogger(logf func(string, ...any)) RetentionOption {
	return func(r *RetentionSyncer) {
		if logf != nil {
			r.logf = logf
		}
	}
}

// RetentionSyncer orchestrates the 90-day hybrid NVMe + Google Drive lifecycle:
//   - hot_local -> synced (uploads to Drive outside any DB transaction, then updates DB)
//   - synced -> cold_drive_only (purges local NVMe file only after HOT_RETENTION_DAYS AND non-empty drive_file_id)
type RetentionSyncer struct {
	repo             RetentionRepository
	local            *LocalFileStore
	drive            DriveSyncer
	hotRetentionDays int
	batchSize        int
	now              func() time.Time
	logf             func(string, ...any)
}

// NewRetentionSyncer constructs a RetentionSyncer.
func NewRetentionSyncer(
	repo RetentionRepository,
	local *LocalFileStore,
	drive DriveSyncer,
	hotRetentionDays int,
	opts ...RetentionOption,
) *RetentionSyncer {
	if hotRetentionDays <= 0 {
		hotRetentionDays = 90
	}
	s := &RetentionSyncer{
		repo:             repo,
		local:            local,
		drive:            drive,
		hotRetentionDays: hotRetentionDays,
		batchSize:        defaultRetentionBatchSize,
		now:              time.Now,
		logf:             log.Printf,
	}
	for _, opt := range opts {
		opt(s)
	}
	return s
}

// RunOnce executes one sync pass (hot_local -> synced) followed by one purge pass
// (synced -> cold_drive_only for records older than hotRetentionDays with a non-empty drive_file_id).
func (s *RetentionSyncer) RunOnce(ctx context.Context) (RetentionRunStats, error) {
	var stats RetentionRunStats
	if s.repo == nil || s.local == nil || s.drive == nil {
		return stats, nil
	}

	// Phase 1: Upload hot_local attachments to Google Drive outside any DB transaction.
	pending, err := s.repo.ListAttachmentsPendingSync(ctx, s.batchSize)
	if err != nil {
		return stats, fmt.Errorf("list attachments pending sync: %w", err)
	}

	for _, att := range pending {
		if ctx.Err() != nil {
			return stats, ctx.Err()
		}
		if att.StorageState != domain.AttachmentStorageHotLocal {
			continue
		}

		fullPath, err := s.local.ResolvePath(att.LocalRelPath)
		if err != nil {
			stats.SyncErrors++
			s.logf("retention: invalid local path for attachment %s: %v", att.ID, err)
			continue
		}

		remoteName := strings.ReplaceAll(att.LocalRelPath, "/", "_")
		driveFileID, err := s.drive.Upload(ctx, fullPath, remoteName)
		if err != nil || strings.TrimSpace(driveFileID) == "" {
			stats.SyncErrors++
			s.logf("retention: drive upload failed for attachment %s: %v", att.ID, err)
			continue
		}

		syncedAt := s.now().UTC()
		if err := s.repo.MarkAttachmentSynced(ctx, att.UserID, att.ID, strings.TrimSpace(driveFileID), syncedAt); err != nil {
			stats.SyncErrors++
			s.logf("retention: mark synced failed for attachment %s: %v", att.ID, err)
			continue
		}
		stats.SyncedCount++
	}

	// Phase 2: Purge local NVMe copies only when synced, drive_file_id != '', and older than HOT_RETENTION_DAYS.
	cutoff := s.now().UTC().Add(-time.Duration(s.hotRetentionDays) * 24 * time.Hour)
	eligible, err := s.repo.ListAttachmentsEligibleForPurge(ctx, cutoff, s.batchSize)
	if err != nil {
		return stats, fmt.Errorf("list attachments eligible for purge: %w", err)
	}

	for _, att := range eligible {
		if ctx.Err() != nil {
			return stats, ctx.Err()
		}
		// Defense-in-depth safety guard: never purge unless synced, drive_file_id is populated, and older than cutoff.
		if att.StorageState != domain.AttachmentStorageSynced || strings.TrimSpace(att.DriveFileID) == "" || !att.CreatedAt.Before(cutoff) {
			continue
		}
		if _, err := s.local.ResolvePath(att.LocalRelPath); err != nil {
			stats.PurgeErrors++
			s.logf("retention: refusing purge for invalid path on attachment %s: %v", att.ID, err)
			continue
		}

		purgedAt := s.now().UTC()
		if err := s.repo.MarkAttachmentCold(ctx, att.UserID, att.ID, purgedAt); err != nil {
			stats.PurgeErrors++
			s.logf("retention: mark cold failed for attachment %s: %v", att.ID, err)
			continue
		}
		if err := s.local.Delete(att.LocalRelPath); err != nil {
			stats.PurgeErrors++
			s.logf("retention: local delete failed for attachment %s: %v", att.ID, err)
			continue
		}
		stats.PurgedCount++
	}

	return stats, nil
}

// Run executes RunOnce periodically until ctx is cancelled.
func (s *RetentionSyncer) Run(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 15 * time.Minute
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, err := s.RunOnce(ctx); err != nil && ctx.Err() == nil {
				s.logf("retention: cycle error: %v", err)
			}
		}
	}
}
