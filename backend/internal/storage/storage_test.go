package storage

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
)

func sampleWebPBytes() []byte {
	// Minimal RIFF....WEBP header + VP8 chunk bytes.
	return []byte{'R', 'I', 'F', 'F', 0x10, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' ', 0x04, 0x00, 0x00, 0x00}
}

func samplePNGBytes() []byte {
	return append([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, []byte{0x00, 0x00, 0x00, 0x0d}...)
}

func sampleJPEGBytes() []byte {
	return []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00}
}

func TestDetectReceiptMimeType(t *testing.T) {
	cases := []struct {
		name     string
		data     []byte
		wantMime string
		wantExt  string
		wantErr  error
	}{
		{name: "valid webp", data: sampleWebPBytes(), wantMime: "image/webp", wantExt: ".webp"},
		{name: "valid png", data: samplePNGBytes(), wantMime: "image/png", wantExt: ".png"},
		{name: "valid jpeg", data: sampleJPEGBytes(), wantMime: "image/jpeg", wantExt: ".jpg"},
		{name: "reject empty", data: nil, wantErr: domain.ErrInvalidInput},
		{name: "reject pdf", data: []byte("%PDF-1.7\n1 0 obj"), wantErr: domain.ErrUnsupportedMediaType},
		{name: "reject svg", data: []byte("<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>"), wantErr: domain.ErrUnsupportedMediaType},
		{name: "reject html", data: []byte("<!DOCTYPE html><html><script>alert(1)</script></html>"), wantErr: domain.ErrUnsupportedMediaType},
		{name: "reject spoofed riff wav", data: []byte("RIFF\x10\x00\x00\x00WAVEfmt "), wantErr: domain.ErrUnsupportedMediaType},
		{name: "reject oversized payload", data: append(sampleWebPBytes(), make([]byte, MaxReceiptBytes)...), wantErr: domain.ErrPayloadTooLarge},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mime, ext, err := DetectReceiptMimeType(tc.data)
			if tc.wantErr != nil {
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("expected error %v, got %v (mime=%q ext=%q)", tc.wantErr, err, mime, ext)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if mime != tc.wantMime || ext != tc.wantExt {
				t.Fatalf("got (%q, %q), want (%q, %q)", mime, ext, tc.wantMime, tc.wantExt)
			}
		})
	}
}

func TestLocalFileStoreSaveReadDeleteAndPathTraversal(t *testing.T) {
	store := NewLocalFileStore(t.TempDir())
	userID := uuid.New()
	attID := uuid.New()
	payload := sampleWebPBytes()

	stored, err := store.Save(userID, attID, payload)
	if err != nil {
		t.Fatalf("Save failed: %v", err)
	}
	legacy := userID.String() + "/" + attID.String() + ".webp"
	if _, err := store.ResolvePath(legacy); err != nil {
		t.Fatalf("legacy path rejected: %v", err)
	}
	wantRel := stored.RelPath
	parts := strings.Split(wantRel, "/")
	if len(parts) != 3 || parts[0] != userID.String() || !strings.HasSuffix(parts[2], "_"+attID.String()+".webp") {
		t.Fatalf("unexpected yearly path: %q", wantRel)
	}
	stamp := strings.TrimSuffix(parts[2], "_"+attID.String()+".webp")
	uploaded, err := time.ParseInLocation("2006-01-02_15-04-05", stamp, time.FixedZone("VN", 7*3600))
	if err != nil || uploaded.Format("2006") != parts[1] || time.Since(uploaded).Abs() > time.Minute {
		t.Fatalf("invalid Vietnam upload time: %q", wantRel)
	}
	if _, err := store.ResolvePath(userID.String() + "/2026/12/11/" + attID.String() + ".webp"); err != nil {
		t.Fatalf("legacy dated path rejected: %v", err)
	}
	if stored.MimeType != "image/webp" || stored.ByteSize != int64(len(payload)) {
		t.Fatalf("unexpected metadata: %+v", stored)
	}
	expectedSum := sha256.Sum256(payload)
	if stored.SHA256 != hex.EncodeToString(expectedSum[:]) {
		t.Fatalf("SHA256 mismatch: got %q", stored.SHA256)
	}

	gotBytes, err := store.Read(stored.RelPath)
	if err != nil || !bytes.Equal(gotBytes, payload) {
		t.Fatalf("Read failed: len=%d err=%v", len(gotBytes), err)
	}

	// Reject path traversal & malformed paths.
	badPaths := []string{
		"",
		"../etc/passwd",
		userID.String() + "/2025/2026-12-11_08-50-31_" + attID.String() + ".webp",
		userID.String() + "/2026/02/31/" + attID.String() + ".webp",
		userID.String() + "/../../secret.webp",
		"/" + wantRel,
		userID.String() + "\\" + attID.String() + ".webp",
		"C:/Windows/System32/cmd.exe",
		userID.String() + "/" + attID.String() + ".svg",
		userID.String() + "/sub/" + attID.String() + ".webp",
		"not-a-uuid/" + attID.String() + ".webp",
		userID.String() + "/not-a-uuid.webp",
		wantRel + "\x00.png",
	}
	for _, bad := range badPaths {
		if _, err := store.ResolvePath(bad); err == nil {
			t.Errorf("ResolvePath(%q) unexpectedly succeeded", bad)
		}
		if _, err := store.Read(bad); err == nil {
			t.Errorf("Read(%q) unexpectedly succeeded", bad)
		}
		if err := store.Delete(bad); err == nil {
			t.Errorf("Delete(%q) unexpectedly succeeded", bad)
		}
	}

	// Delete valid path removes file cleanly.
	if err := store.Delete(stored.RelPath); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	if _, err := os.Stat(stored.FullPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected file removed after Delete, stat err=%v", err)
	}
	// Deleting an already-absent valid path is idempotent.
	if err := store.Delete(stored.RelPath); err != nil {
		t.Fatalf("idempotent Delete failed: %v", err)
	}
}

func TestGogDriveSyncerUploadDownloadAndTrash(t *testing.T) {
	dir := t.TempDir()
	localFile := filepath.Join(dir, "receipt.webp")
	if err := os.WriteFile(localFile, sampleWebPBytes(), 0o600); err != nil {
		t.Fatalf("write fixture: %v", err)
	}

	var capturedArgs []string
	syncer := &GogDriveSyncer{
		Bin:        "gog",
		RootFolder: "BillBox",
		runCmd: func(_ context.Context, name string, args ...string) ([]byte, error) {
			capturedArgs = append([]string{name}, args...)
			if len(args) >= 2 && args[1] == "upload" {
				return []byte(`{"id":"drv_file_98765"}`), nil
			}
			if len(args) >= 5 && args[1] == "download" {
				outPath := args[4]
				return []byte("ok"), os.WriteFile(outPath, sampleWebPBytes(), 0o600)
			}
			if strings.Join(args, " ") == "drive delete drv_file_98765 --force --no-input" {
				return nil, nil
			}
			return nil, errors.New("unexpected command")
		},
	}

	driveID, err := syncer.Upload(context.Background(), localFile, "u1/att1.webp")
	if err != nil {
		t.Fatalf("Upload failed: %v", err)
	}
	if driveID != "drv_file_98765" {
		t.Fatalf("driveID = %q, want drv_file_98765", driveID)
	}
	if !strings.Contains(strings.Join(capturedArgs, " "), "--parent BillBox") {
		t.Fatalf("expected --parent BillBox in args, got %v", capturedArgs)
	}

	destPath := filepath.Join(dir, "downloaded", "cold.webp")
	if err := syncer.Download(context.Background(), driveID, destPath); err != nil {
		t.Fatalf("Download failed: %v", err)
	}
	downloaded, err := os.ReadFile(destPath)
	if err != nil || !bytes.Equal(downloaded, sampleWebPBytes()) {
		t.Fatalf("downloaded bytes mismatch: err=%v", err)
	}

	// Reject flag-like drive IDs.
	if err := syncer.Trash(context.Background(), driveID); err != nil {
		t.Fatal(err)
	}
	if err := syncer.Trash(context.Background(), "--force"); err == nil {
		t.Fatal("accepted a flag as a Drive ID")
	}
	if err := syncer.Download(context.Background(), "--evil-flag", destPath); err == nil {
		t.Fatalf("expected error for unsafe drive file ID")
	}
}

type fakeRetentionRepo struct {
	attachments map[uuid.UUID]domain.Attachment
}

func (f *fakeRetentionRepo) ClaimFileDeletions(context.Context, int) ([]FileDeletion, error) {
	return nil, nil
}

func (f *fakeRetentionRepo) FinishFileDeletion(context.Context, domain.UserID, uuid.UUID) error {
	return nil
}

func (f *fakeRetentionRepo) ListAttachmentsPendingSync(_ context.Context, limit int) ([]domain.Attachment, error) {
	var out []domain.Attachment
	for _, att := range f.attachments {
		if att.StorageState == domain.AttachmentStorageHotLocal {
			out = append(out, att)
			if len(out) >= limit {
				break
			}
		}
	}
	return out, nil
}

func (f *fakeRetentionRepo) MarkAttachmentSynced(_ context.Context, userID domain.UserID, attachmentID uuid.UUID, driveFileID string, syncedAt time.Time) error {
	att, ok := f.attachments[attachmentID]
	if !ok || att.UserID != userID {
		return domain.ErrNotFound
	}
	att.StorageState = domain.AttachmentStorageSynced
	att.DriveFileID = driveFileID
	ts := syncedAt
	att.SyncedAt = &ts
	f.attachments[attachmentID] = att
	return nil
}

func (f *fakeRetentionRepo) ListAttachmentsEligibleForPurge(_ context.Context, cutoff time.Time, limit int) ([]domain.Attachment, error) {
	var out []domain.Attachment
	for _, att := range f.attachments {
		// Deliberately return even synced items without drive_file_id if caller wants to test defense-in-depth!
		if att.StorageState == domain.AttachmentStorageSynced && att.CreatedAt.Before(cutoff) {
			out = append(out, att)
			if len(out) >= limit {
				break
			}
		}
	}
	return out, nil
}

func (f *fakeRetentionRepo) MarkAttachmentCold(_ context.Context, userID domain.UserID, attachmentID uuid.UUID, purgedAt time.Time) error {
	att, ok := f.attachments[attachmentID]
	if !ok || att.UserID != userID {
		return domain.ErrNotFound
	}
	if att.DriveFileID == "" {
		return errors.New("refusing cold transition without drive_file_id")
	}
	att.StorageState = domain.AttachmentStorageColdDriveOnly
	ts := purgedAt
	att.PurgedLocalAt = &ts
	f.attachments[attachmentID] = att
	return nil
}

type stubDriveSyncer struct {
	uploaded map[string][]byte
	failNext bool
}

func (s *stubDriveSyncer) Upload(_ context.Context, localPath, remoteName string) (string, error) {
	if s.failNext {
		s.failNext = false
		return "", errors.New("drive temporary failure")
	}
	b, err := os.ReadFile(localPath)
	if err != nil {
		return "", err
	}
	id := "drv_" + strings.TrimSuffix(remoteName, filepath.Ext(remoteName))
	if s.uploaded == nil {
		s.uploaded = make(map[string][]byte)
	}
	s.uploaded[id] = b
	return id, nil
}

func (s *stubDriveSyncer) Trash(_ context.Context, driveFileID string) error {
	delete(s.uploaded, driveFileID)
	return nil
}

func (s *stubDriveSyncer) Download(_ context.Context, driveFileID, destPath string) error {
	b, ok := s.uploaded[driveFileID]
	if !ok {
		return domain.ErrNotFound
	}
	return os.WriteFile(destPath, b, 0o600)
}

func TestRetentionSyncerLifecycleAndSafetyGuards(t *testing.T) {
	local := NewLocalFileStore(t.TempDir())
	drive := &stubDriveSyncer{}
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)

	userID := uuid.New()

	// 1. Fresh hot_local attachment (5 days old) -> should sync to Drive, stay synced (NOT purged).
	freshID := uuid.New()
	freshFile, err := local.Save(userID, freshID, sampleWebPBytes())
	if err != nil {
		t.Fatalf("save fresh: %v", err)
	}

	// 2. Old hot_local attachment (95 days old) -> should sync AND then purge to cold_drive_only.
	oldID := uuid.New()
	oldFile, err := local.Save(userID, oldID, samplePNGBytes())
	if err != nil {
		t.Fatalf("save old: %v", err)
	}

	// 3. Corrupted synced attachment (120 days old) with EMPTY drive_file_id -> MUST NOT be purged!
	noDriveID := uuid.New()
	noDriveFile, err := local.Save(userID, noDriveID, sampleJPEGBytes())
	if err != nil {
		t.Fatalf("save noDrive: %v", err)
	}

	repo := &fakeRetentionRepo{
		attachments: map[uuid.UUID]domain.Attachment{
			freshID: {
				ID:           freshID,
				UserID:       userID,
				StorageState: domain.AttachmentStorageHotLocal,
				LocalRelPath: freshFile.RelPath,
				MimeType:     freshFile.MimeType,
				ByteSize:     freshFile.ByteSize,
				CreatedAt:    now.AddDate(0, 0, -5),
			},
			oldID: {
				ID:           oldID,
				UserID:       userID,
				StorageState: domain.AttachmentStorageHotLocal,
				LocalRelPath: oldFile.RelPath,
				MimeType:     oldFile.MimeType,
				ByteSize:     oldFile.ByteSize,
				CreatedAt:    now.AddDate(0, 0, -95),
			},
			noDriveID: {
				ID:           noDriveID,
				UserID:       userID,
				StorageState: domain.AttachmentStorageSynced,
				LocalRelPath: noDriveFile.RelPath,
				DriveFileID:  "", // Missing drive ID!
				MimeType:     noDriveFile.MimeType,
				ByteSize:     noDriveFile.ByteSize,
				CreatedAt:    now.AddDate(0, 0, -120),
			},
		},
	}

	syncer := NewRetentionSyncer(repo, local, drive, 90,
		WithRetentionClock(func() time.Time { return now }),
		WithRetentionLogger(func(string, ...any) {}),
	)

	stats, err := syncer.RunOnce(context.Background())
	if err != nil {
		t.Fatalf("RunOnce failed: %v", err)
	}
	if stats.SyncedCount != 2 || stats.PurgedCount != 1 {
		t.Fatalf("unexpected stats: %+v (want SyncedCount=2, PurgedCount=1)", stats)
	}

	// Fresh attachment is synced and local file still exists.
	gotFresh := repo.attachments[freshID]
	if gotFresh.StorageState != domain.AttachmentStorageSynced || gotFresh.DriveFileID == "" || gotFresh.SyncedAt == nil {
		t.Fatalf("expected fresh attachment synced, got %+v", gotFresh)
	}
	if _, err := os.Stat(freshFile.FullPath); err != nil {
		t.Fatalf("expected fresh local file kept, stat err=%v", err)
	}

	// Old attachment is cold_drive_only and local file is purged.
	gotOld := repo.attachments[oldID]
	if gotOld.StorageState != domain.AttachmentStorageColdDriveOnly || gotOld.DriveFileID == "" || gotOld.PurgedLocalAt == nil {
		t.Fatalf("expected old attachment cold_drive_only, got %+v", gotOld)
	}
	if _, err := os.Stat(oldFile.FullPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected old local file purged, stat err=%v", err)
	}

	// Attachment missing drive_file_id MUST NOT be purged!
	gotNoDrive := repo.attachments[noDriveID]
	if gotNoDrive.StorageState != domain.AttachmentStorageSynced || gotNoDrive.PurgedLocalAt != nil {
		t.Fatalf("attachment without drive_file_id must not transition to cold_drive_only: %+v", gotNoDrive)
	}
	if _, err := os.Stat(noDriveFile.FullPath); err != nil {
		t.Fatalf("local file without drive_file_id must NOT be deleted! stat err=%v", err)
	}
}
