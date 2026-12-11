package storage

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
)

var safeDriveIDRE = regexp.MustCompile(`^[A-Za-z0-9._-]{4,256}$`)

// DriveSyncer abstracts Google Drive cold storage upload and on-demand download operations
// so hybrid storage lifecycle transitions can be tested without live Google Drive access.
type DriveSyncer interface {
	Upload(ctx context.Context, localPath, remoteName string) (driveFileID string, err error)
	Download(ctx context.Context, driveFileID, destPath string) error
	Trash(ctx context.Context, driveFileID string) error
}

// IsGogAvailable reports whether the configured `gog` binary is resolvable in PATH.
func IsGogAvailable(bin string) bool {
	trimmed := strings.TrimSpace(bin)
	if trimmed == "" {
		trimmed = "gog"
	}
	_, err := exec.LookPath(trimmed)
	return err == nil
}

// GogDriveSyncer executes `gog drive` CLI subcommands for hybrid NVMe + Google Drive storage.
type GogDriveSyncer struct {
	Bin        string
	RootFolder string
	runCmd     func(ctx context.Context, name string, args ...string) ([]byte, error)
}

// NewGogDriveSyncer returns a GogDriveSyncer backed by os/exec.
func NewGogDriveSyncer(bin, rootFolder string) *GogDriveSyncer {
	if strings.TrimSpace(bin) == "" {
		bin = "gog"
	}
	if strings.TrimSpace(rootFolder) == "" {
		rootFolder = "BillBox"
	}
	return &GogDriveSyncer{
		Bin:        strings.TrimSpace(bin),
		RootFolder: strings.TrimSpace(rootFolder),
		runCmd: func(ctx context.Context, name string, args ...string) ([]byte, error) {
			return exec.CommandContext(ctx, name, args...).CombinedOutput()
		},
	}
}

func (g *GogDriveSyncer) Upload(ctx context.Context, localPath, remoteName string) (string, error) {
	cleanLocal := strings.TrimSpace(localPath)
	if cleanLocal == "" || strings.ContainsAny(cleanLocal, "\x00\r\n") {
		return "", fmt.Errorf("invalid local path for drive upload")
	}
	cleanRemote, err := sanitizeRemoteName(remoteName)
	if err != nil {
		return "", err
	}

	args := []string{"drive", "upload", cleanLocal, "--name", cleanRemote}
	if g.RootFolder != "" && !strings.ContainsAny(g.RootFolder, "\x00\r\n") && !strings.HasPrefix(g.RootFolder, "-") {
		args = append(args, "--parent", g.RootFolder)
	}
	args = append(args, "--json")

	out, err := g.runCmd(ctx, g.Bin, args...)
	if err != nil {
		return "", fmt.Errorf("gog drive upload failed: %w (%s)", err, truncateOutput(out))
	}

	fileID, err := parseDriveUploadID(out)
	if err != nil {
		return "", fmt.Errorf("parse gog drive upload response: %w", err)
	}
	return fileID, nil
}

func (g *GogDriveSyncer) Download(ctx context.Context, driveFileID, destPath string) error {
	cleanID := strings.TrimSpace(driveFileID)
	if !safeDriveIDRE.MatchString(cleanID) || strings.HasPrefix(cleanID, "-") {
		return fmt.Errorf("invalid drive file id")
	}
	cleanDest := strings.TrimSpace(destPath)
	if cleanDest == "" || strings.ContainsAny(cleanDest, "\x00\r\n") {
		return fmt.Errorf("invalid destination path for drive download")
	}
	if err := os.MkdirAll(filepath.Dir(cleanDest), 0o700); err != nil {
		return fmt.Errorf("prepare drive download dir: %w", err)
	}

	out, err := g.runCmd(ctx, g.Bin, "drive", "download", cleanID, "--out", cleanDest)
	if err != nil {
		return fmt.Errorf("gog drive download failed: %w (%s)", err, truncateOutput(out))
	}

	info, err := os.Stat(cleanDest)
	if err != nil || info.IsDir() || info.Size() == 0 {
		return fmt.Errorf("gog drive download produced missing or empty file")
	}
	return nil
}

func (g *GogDriveSyncer) Trash(ctx context.Context, driveFileID string) error {
	if !safeDriveIDRE.MatchString(driveFileID) || strings.HasPrefix(driveFileID, "-") {
		return fmt.Errorf("invalid drive file id")
	}
	out, err := g.runCmd(ctx, g.Bin, "drive", "delete", driveFileID, "--force", "--no-input")
	if err != nil {
		return fmt.Errorf("gog drive delete failed: %w (%s)", err, truncateOutput(out))
	}
	return nil
}

func sanitizeRemoteName(name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || strings.ContainsAny(trimmed, "\x00\r\n\\") || strings.Contains(trimmed, "..") || strings.HasPrefix(trimmed, "-") {
		return "", fmt.Errorf("invalid remote file name")
	}
	// Flatten any slash separator so remoteName stays a single Drive filename.
	flattened := strings.ReplaceAll(trimmed, "/", "_")
	if flattened == "" || flattened == "." {
		return "", fmt.Errorf("invalid remote file name")
	}
	return flattened, nil
}

func parseDriveUploadID(raw []byte) (string, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return "", fmt.Errorf("empty output from gog drive upload")
	}

	// Prefer structured JSON output: {"id":"..."}, {"fileId":"..."}, {"file":{"id":"..."}}.
	var payload struct {
		ID     string `json:"id"`
		FileID string `json:"fileId"`
		File   *struct {
			ID string `json:"id"`
		} `json:"file"`
	}
	if err := json.Unmarshal([]byte(trimmed), &payload); err == nil {
		switch {
		case strings.TrimSpace(payload.ID) != "":
			return strings.TrimSpace(payload.ID), nil
		case strings.TrimSpace(payload.FileID) != "":
			return strings.TrimSpace(payload.FileID), nil
		case payload.File != nil && strings.TrimSpace(payload.File.ID) != "":
			return strings.TrimSpace(payload.File.ID), nil
		}
	}

	// Fallback: accept plain-text single ID or "id: <value>" line.
	for _, line := range strings.Split(trimmed, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if lower := strings.ToLower(line); strings.HasPrefix(lower, "id:") {
			candidate := strings.TrimSpace(line[3:])
			if safeDriveIDRE.MatchString(candidate) {
				return candidate, nil
			}
		}
		if safeDriveIDRE.MatchString(line) {
			return line, nil
		}
	}

	return "", fmt.Errorf("unable to extract drive file id from output")
}

func truncateOutput(raw []byte) string {
	s := strings.TrimSpace(string(raw))
	if len(s) > 240 {
		return s[:240] + "..."
	}
	return s
}
