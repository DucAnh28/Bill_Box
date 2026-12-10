package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/DucAnh28/Bill_Box/backend/internal/config"
)

const (
	defaultGitHubAPIBaseURL = "https://api.github.com"
	appVersionHTTPTimeout   = 5 * time.Second
	appVersionCacheTTL      = 10 * time.Minute
	appVersionErrorCacheTTL = 1 * time.Minute
	maxGitHubReleaseBytes   = 512 << 10
	maxReleaseNotesRunes    = 1000
)

var (
	bodyVersionCodeRE = regexp.MustCompile(`(?im)^\s*versioncode\s*[:=]\s*(\d+)\b`)
	semverVersionRE   = regexp.MustCompile(`^v?(\d+)\.(\d+)(?:\.(\d+))?(?:[-+].*)?$`)
)

// AppVersionResponse describes the latest available Android APK release metadata.
type AppVersionResponse struct {
	Platform          string `json:"platform"`
	LatestVersionCode int    `json:"latestVersionCode"`
	LatestVersionName string `json:"latestVersionName"`
	DownloadURL       string `json:"downloadUrl"`
	ReleaseNotes      string `json:"releaseNotes,omitempty"`
	PublishedAt       string `json:"publishedAt,omitempty"`
	Source            string `json:"source"`
}

// AppVersionChecker resolves the latest Android APK version from env overrides or GitHub Releases
// with an in-memory TTL cache and graceful fallback when upstream is unreachable.
type AppVersionChecker struct {
	cfg              config.Config
	httpClient       *http.Client
	gitHubAPIBaseURL string
	now              func() time.Time

	mu        sync.Mutex
	cached    AppVersionResponse
	cachedAt  time.Time
	cacheWait time.Duration
}

// NewAppVersionChecker constructs an AppVersionChecker from runtime config.
func NewAppVersionChecker(cfg config.Config, client *http.Client) *AppVersionChecker {
	if client == nil {
		client = &http.Client{Timeout: appVersionHTTPTimeout}
	}
	return &AppVersionChecker{
		cfg:              cfg,
		httpClient:       client,
		gitHubAPIBaseURL: defaultGitHubAPIBaseURL,
		now:              time.Now,
	}
}

// Resolve returns latest Android release metadata. Upstream failures degrade cleanly to
// Source: "none" with HTTP 200 so clients never break on offline servers.
func (c *AppVersionChecker) Resolve(ctx context.Context) AppVersionResponse {
	if c == nil {
		return AppVersionResponse{Platform: "android", Source: "none"}
	}

	if c.cfg.AndroidLatestVersionCode > 0 && strings.TrimSpace(c.cfg.AndroidAPKDownloadURL) != "" {
		verName := strings.TrimSpace(c.cfg.AndroidLatestVersionName)
		if verName == "" {
			verName = strconv.Itoa(c.cfg.AndroidLatestVersionCode)
		}
		return AppVersionResponse{
			Platform:          "android",
			LatestVersionCode: c.cfg.AndroidLatestVersionCode,
			LatestVersionName: verName,
			DownloadURL:       strings.TrimSpace(c.cfg.AndroidAPKDownloadURL),
			ReleaseNotes:      truncateUTF8Runes(strings.TrimSpace(c.cfg.AndroidReleaseNotes), maxReleaseNotesRunes),
			Source:            "env",
		}
	}

	repo := strings.TrimSpace(c.cfg.AndroidGitHubRepo)
	if !isSafeGitHubRepoSlug(repo) {
		return AppVersionResponse{Platform: "android", Source: "none"}
	}

	now := c.now()
	c.mu.Lock()
	if !c.cachedAt.IsZero() && now.Sub(c.cachedAt) < c.cacheWait {
		cached := c.cached
		c.mu.Unlock()
		return cached
	}
	c.mu.Unlock()

	resolved, wait := c.fetchGitHubLatestRelease(ctx, repo)

	c.mu.Lock()
	c.cached = resolved
	c.cachedAt = c.now()
	c.cacheWait = wait
	c.mu.Unlock()

	return resolved
}

func (c *AppVersionChecker) fetchGitHubLatestRelease(ctx context.Context, repo string) (AppVersionResponse, time.Duration) {
	none := AppVersionResponse{Platform: "android", Source: "none"}
	base := strings.TrimRight(strings.TrimSpace(c.gitHubAPIBaseURL), "/")
	if base == "" {
		return none, appVersionErrorCacheTTL
	}

	reqCtx, cancel := context.WithTimeout(ctx, appVersionHTTPTimeout)
	defer cancel()

	endpoint := fmt.Sprintf("%s/repos/%s/releases/latest", base, repo)
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, endpoint, nil)
	if err != nil {
		return none, appVersionErrorCacheTTL
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "BillBox-AppVersionChecker")
	if tok := strings.TrimSpace(c.cfg.AndroidGitHubToken); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return none, appVersionErrorCacheTTL
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return none, appVersionErrorCacheTTL
	}

	bodyBytes, err := io.ReadAll(io.LimitReader(resp.Body, maxGitHubReleaseBytes))
	if err != nil {
		return none, appVersionErrorCacheTTL
	}

	var release struct {
		TagName     string `json:"tag_name"`
		Name        string `json:"name"`
		Body        string `json:"body"`
		PublishedAt string `json:"published_at"`
		Draft       bool   `json:"draft"`
		Assets      []struct {
			Name               string `json:"name"`
			BrowserDownloadURL string `json:"browser_download_url"`
		} `json:"assets"`
	}
	if err := json.Unmarshal(bodyBytes, &release); err != nil || release.Draft {
		return none, appVersionErrorCacheTTL
	}

	var apkURL string
	for _, asset := range release.Assets {
		lowerName := strings.ToLower(strings.TrimSpace(asset.Name))
		if strings.HasSuffix(lowerName, ".apk") && strings.TrimSpace(asset.BrowserDownloadURL) != "" {
			apkURL = strings.TrimSpace(asset.BrowserDownloadURL)
			break
		}
	}
	if apkURL == "" {
		return none, appVersionErrorCacheTTL
	}

	verCode := parseReleaseVersionCode(release.Body, release.TagName)
	if verCode <= 0 {
		return none, appVersionErrorCacheTTL
	}

	verName := strings.TrimPrefix(strings.TrimSpace(release.TagName), "v")
	if verName == "" {
		verName = strings.TrimSpace(release.Name)
	}
	if verName == "" {
		verName = strconv.Itoa(verCode)
	}

	notes := stripVersionCodeLine(release.Body)
	return AppVersionResponse{
		Platform:          "android",
		LatestVersionCode: verCode,
		LatestVersionName: verName,
		DownloadURL:       apkURL,
		ReleaseNotes:      truncateUTF8Runes(notes, maxReleaseNotesRunes),
		PublishedAt:       strings.TrimSpace(release.PublishedAt),
		Source:            "github_release",
	}, appVersionCacheTTL
}

func handleGetAppVersion(checker *AppVersionChecker) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		writeJSON(w, http.StatusOK, checker.Resolve(req.Context()))
	}
}

func isSafeGitHubRepoSlug(repo string) bool {
	if repo == "" || strings.ContainsAny(repo, " \t\n\r?&#") {
		return false
	}
	parts := strings.Split(repo, "/")
	return len(parts) == 2 && parts[0] != "" && parts[1] != ""
}

func parseReleaseVersionCode(body, tagName string) int {
	if matches := bodyVersionCodeRE.FindStringSubmatch(body); len(matches) == 2 {
		if code, err := strconv.Atoi(matches[1]); err == nil && code > 0 {
			return code
		}
	}

	if matches := semverVersionRE.FindStringSubmatch(strings.TrimSpace(tagName)); len(matches) >= 3 {
		major, err1 := strconv.Atoi(matches[1])
		minor, err2 := strconv.Atoi(matches[2])
		patch := 0
		if len(matches) >= 4 && matches[3] != "" {
			patch, _ = strconv.Atoi(matches[3])
		}
		if err1 == nil && err2 == nil {
			return major*10000 + minor*100 + patch
		}
	}
	return 0
}

func stripVersionCodeLine(body string) string {
	lines := strings.Split(body, "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		if bodyVersionCodeRE.MatchString(line) {
			continue
		}
		kept = append(kept, strings.TrimRight(line, "\r"))
	}
	return strings.TrimSpace(strings.Join(kept, "\n"))
}

func truncateUTF8Runes(s string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	return string([]rune(s)[:maxRunes])
}
