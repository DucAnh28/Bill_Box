package storage

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
)

// MaxReceiptBytes caps uploaded receipt images at 10 MiB.
const MaxReceiptBytes int64 = 10 << 20

var (
	pngMagic  = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	jpegMagic = []byte{0xFF, 0xD8, 0xFF}
	riffMagic = []byte("RIFF")
	webpMagic = []byte("WEBP")
)

// StoredFile describes a validated, atomically persisted local receipt image.
type StoredFile struct {
	RelPath  string
	FullPath string
	MimeType string
	ByteSize int64
	SHA256   string
}

// DetectReceiptMimeType inspects actual file magic bytes (never trusting filename or
// client Content-Type) and allows only image/webp, image/png, and image/jpeg.
func DetectReceiptMimeType(data []byte) (mimeType string, ext string, err error) {
	if len(data) == 0 {
		return "", "", fmt.Errorf("%w: receipt file is empty", domain.ErrInvalidInput)
	}
	if int64(len(data)) > MaxReceiptBytes {
		return "", "", fmt.Errorf("%w: receipt exceeds %d bytes limit", domain.ErrPayloadTooLarge, MaxReceiptBytes)
	}

	if len(data) >= 12 && bytes.Equal(data[0:4], riffMagic) && bytes.Equal(data[8:12], webpMagic) {
		return "image/webp", ".webp", nil
	}
	if len(data) >= 8 && bytes.Equal(data[0:8], pngMagic) {
		return "image/png", ".png", nil
	}
	if len(data) >= 3 && bytes.Equal(data[0:3], jpegMagic) {
		return "image/jpeg", ".jpg", nil
	}

	return "", "", fmt.Errorf("%w: only WebP, PNG, and JPEG receipt images are allowed", domain.ErrUnsupportedMediaType)
}

const uploadStampLayout = "2006-01-02_15-04-05"

// BuildRelPath groups receipts by year and prefixes each filename with Vietnam upload time.
func BuildRelPath(userID domain.UserID, attachmentID uuid.UUID, ext string) (string, error) {
	if userID == uuid.Nil || attachmentID == uuid.Nil {
		return "", fmt.Errorf("%w: userID and attachmentID must be non-nil UUIDs", domain.ErrInvalidInput)
	}
	switch ext {
	case ".webp", ".png", ".jpg":
	default:
		return "", fmt.Errorf("%w: unsupported file extension %q", domain.ErrUnsupportedMediaType, ext)
	}
	uploaded := time.Now().In(time.FixedZone("UTC+7", 7*3600))
	return path.Join(userID.String(), uploaded.Format("2006"), uploaded.Format(uploadStampLayout)+"_"+attachmentID.String()+ext), nil
}

// ValidateRelPath accepts canonical dated paths and legacy undated paths.
func ValidateRelPath(relPath string) (string, error) {
	if relPath == "" {
		return "", fmt.Errorf("%w: empty attachment path", domain.ErrInvalidInput)
	}
	if strings.ContainsAny(relPath, "\\\x00\r\n") {
		return "", fmt.Errorf("%w: invalid characters in attachment path", domain.ErrInvalidInput)
	}
	if strings.HasPrefix(relPath, "/") || strings.Contains(relPath, "..") || strings.Contains(relPath, ":") {
		return "", fmt.Errorf("%w: path traversal is not allowed", domain.ErrInvalidInput)
	}

	cleaned := path.Clean(relPath)
	if cleaned != relPath {
		return "", fmt.Errorf("%w: non-canonical attachment path", domain.ErrInvalidInput)
	}

	parts := strings.Split(cleaned, "/")
	filename := parts[len(parts)-1]
	switch len(parts) {
	case 2: // Legacy attachments.
	case 3:
		if len(filename) <= len(uploadStampLayout) || filename[len(uploadStampLayout)] != '_' {
			return "", fmt.Errorf("%w: missing upload timestamp", domain.ErrInvalidInput)
		}
		stamp := filename[:len(uploadStampLayout)]
		uploaded, err := time.Parse(uploadStampLayout, stamp)
		if err != nil || uploaded.Format(uploadStampLayout) != stamp || uploaded.Format("2006") != parts[1] {
			return "", fmt.Errorf("%w: invalid upload timestamp or year", domain.ErrInvalidInput)
		}
		filename = filename[len(uploadStampLayout)+1:]
	case 5: // Legacy date directories.
		if _, err := time.Parse("2006/01/02", strings.Join(parts[1:4], "/")); err != nil {
			return "", fmt.Errorf("%w: invalid attachment date", domain.ErrInvalidInput)
		}
	default:
		return "", fmt.Errorf("%w: invalid attachment path layout", domain.ErrInvalidInput)
	}

	userUUID, err := uuid.Parse(parts[0])
	if err != nil || userUUID == uuid.Nil || userUUID.String() != parts[0] {
		return "", fmt.Errorf("%w: invalid user segment in attachment path", domain.ErrInvalidInput)
	}

	ext := path.Ext(filename)
	switch ext {
	case ".webp", ".png", ".jpg":
	default:
		return "", fmt.Errorf("%w: invalid extension in attachment path", domain.ErrInvalidInput)
	}

	fileBase := strings.TrimSuffix(filename, ext)
	attUUID, err := uuid.Parse(fileBase)
	if err != nil || attUUID == uuid.Nil || attUUID.String() != fileBase {
		return "", fmt.Errorf("%w: invalid attachment segment in attachment path", domain.ErrInvalidInput)
	}

	return cleaned, nil
}

// LocalFileStore manages safe, tenant-partitioned local NVMe storage under UPLOAD_DIR.
type LocalFileStore struct {
	baseDir string
}

// NewLocalFileStore constructs a LocalFileStore rooted at baseDir.
func NewLocalFileStore(baseDir string) *LocalFileStore {
	trimmed := strings.TrimSpace(baseDir)
	if trimmed == "" {
		trimmed = "./data/uploads"
	}
	return &LocalFileStore{baseDir: filepath.Clean(trimmed)}
}

// BaseDir returns the configured root upload directory.
func (s *LocalFileStore) BaseDir() string {
	return s.baseDir
}

// ResolvePath validates relPath and returns an absolute path guaranteed to stay within baseDir.
func (s *LocalFileStore) ResolvePath(relPath string) (string, error) {
	safeRel, err := ValidateRelPath(relPath)
	if err != nil {
		return "", err
	}

	absBase, err := filepath.Abs(s.baseDir)
	if err != nil {
		return "", fmt.Errorf("resolve upload base dir: %w", err)
	}

	fullPath := filepath.Join(absBase, filepath.FromSlash(safeRel))
	absTarget, err := filepath.Abs(fullPath)
	if err != nil {
		return "", fmt.Errorf("resolve attachment path: %w", err)
	}

	relCheck, err := filepath.Rel(absBase, absTarget)
	if err != nil || relCheck == "." || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) || filepath.IsAbs(relCheck) {
		return "", fmt.Errorf("%w: resolved path escapes upload root", domain.ErrInvalidInput)
	}

	return absTarget, nil
}

// Save validates image size & magic bytes, computes SHA-256, and writes the file atomically
// to the tenant's dated upload directory.
func (s *LocalFileStore) Save(userID domain.UserID, attachmentID uuid.UUID, data []byte) (StoredFile, error) {
	mimeType, ext, err := DetectReceiptMimeType(data)
	if err != nil {
		return StoredFile{}, err
	}

	relPath, err := BuildRelPath(userID, attachmentID, ext)
	if err != nil {
		return StoredFile{}, err
	}

	fullPath, err := s.ResolvePath(relPath)
	if err != nil {
		return StoredFile{}, err
	}

	if err := WriteFileAtomic(fullPath, data); err != nil {
		return StoredFile{}, fmt.Errorf("write local receipt: %w", err)
	}

	sum := sha256.Sum256(data)
	return StoredFile{
		RelPath:  relPath,
		FullPath: fullPath,
		MimeType: mimeType,
		ByteSize: int64(len(data)),
		SHA256:   hex.EncodeToString(sum[:]),
	}, nil
}

// Open opens an existing local receipt file safely after path validation.
func (s *LocalFileStore) Open(relPath string) (*os.File, error) {
	fullPath, err := s.ResolvePath(relPath)
	if err != nil {
		return nil, err
	}
	return os.Open(fullPath)
}

// Read reads an existing local receipt file safely after path validation.
func (s *LocalFileStore) Read(relPath string) ([]byte, error) {
	fullPath, err := s.ResolvePath(relPath)
	if err != nil {
		return nil, err
	}
	return os.ReadFile(fullPath)
}

// Delete removes a local receipt file after path validation. Missing files are treated as nil.
func (s *LocalFileStore) Delete(relPath string) error {
	fullPath, err := s.ResolvePath(relPath)
	if err != nil {
		return err
	}
	if err := os.Remove(fullPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// WriteFileAtomic replaces a private server file only after the complete write succeeds.
func WriteFileAtomic(destPath string, data []byte) error {
	dir := filepath.Dir(destPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create upload directory: %w", err)
	}

	tmp, err := os.CreateTemp(dir, ".billbox-upload-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp file: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write temp file: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("sync temp file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close temp file: %w", err)
	}
	if err := os.Chmod(tmpPath, 0o600); err != nil && !errors.Is(err, os.ErrPermission) {
		// Best-effort restrictive permissions on POSIX; ignore unsupported errors on Windows.
		_ = err
	}

	if err := os.Rename(tmpPath, destPath); err != nil {
		return fmt.Errorf("rename temp file: %w", err)
	}
	cleanup = false
	return nil
}

const MaxReceiptImages = 5

func (s *LocalFileStore) SaveReceiptImages(userID domain.UserID, pages [][]byte) ([]domain.Attachment, error) {
	if s == nil {
		return nil, domain.ErrAttachmentUnavailable
	}
	if len(pages) == 0 || len(pages) > MaxReceiptImages {
		return nil, fmt.Errorf("%w: expected 1 to 5 receipt images", domain.ErrInvalidInput)
	}
	atts := make([]domain.Attachment, 0, len(pages))

	remaining := MaxReceiptBytes
	for _, page := range pages {
		remaining -= int64(len(page))
		if remaining < 0 {
			s.DiscardReceiptImages(atts)
			return nil, domain.ErrPayloadTooLarge
		}
		id := uuid.New()
		stored, err := s.Save(userID, id, page)
		if err != nil {
			s.DiscardReceiptImages(atts)
			return nil, err
		}
		atts = append(atts, domain.Attachment{
			ID: id, UserID: userID, StorageState: domain.AttachmentStorageHotLocal,
			LocalRelPath: stored.RelPath, MimeType: stored.MimeType,
			ByteSize: stored.ByteSize, SHA256: stored.SHA256,
		})
	}
	return atts, nil
}

func (s *LocalFileStore) DiscardReceiptImages(atts []domain.Attachment) {
	for _, att := range atts {
		_ = s.Delete(att.LocalRelPath)
	}
}
