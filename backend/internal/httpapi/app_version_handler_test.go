package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/config"
)

func TestAppVersionEndpointEnvOverrideAndFallback(t *testing.T) {
	routerEnv := NewRouter(config.Config{
		DBSchema:                 "billbox_test",
		AndroidLatestVersionCode: 10200,
		AndroidLatestVersionName: "1.2.0",
		AndroidAPKDownloadURL:    "https://billbox.example.com/billbox-v1.2.0.apk",
		AndroidReleaseNotes:      "Tự động gợi ý STK",
		AndroidGitHubRepo:        "DucAnh28/Bill_Box",
	}, Dependencies{})

	rec := doJSONRequest(t, routerEnv, http.MethodGet, "/api/v1/app/version", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /app/version expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var got AppVersionResponse
	if err := json.NewDecoder(rec.Body).Decode(&got); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if got.Source != "env" || got.LatestVersionCode != 10200 || got.LatestVersionName != "1.2.0" || got.DownloadURL != "https://billbox.example.com/billbox-v1.2.0.apk" {
		t.Fatalf("unexpected env override response: %+v", got)
	}

	// Upstream 404 degrades gracefully to HTTP 200 source="none".
	srv404 := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.NotFound(w, nil)
	}))
	defer srv404.Close()

	checker404 := NewAppVersionChecker(config.Config{
		DBSchema:          "billbox_test",
		AndroidGitHubRepo: "DucAnh28/Bill_Box",
	}, srv404.Client())
	checker404.gitHubAPIBaseURL = srv404.URL

	router404 := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{
		AppVersion: checker404,
	})
	rec = doJSONRequest(t, router404, http.MethodGet, "/api/v1/app/version", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /app/version graceful fallback expected 200, got %d", rec.Code)
	}
	var fallback AppVersionResponse
	_ = json.NewDecoder(rec.Body).Decode(&fallback)
	if fallback.Source != "none" || fallback.LatestVersionCode != 0 || fallback.DownloadURL != "" {
		t.Fatalf("unexpected fallback response: %+v", fallback)
	}
}

func TestAppVersionGitHubReleaseParsingAndCaching(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/repos/DucAnh28/Bill_Box/releases/latest" {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") != "Bearer gh-secret-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"tag_name": "v1.3.2",
			"name": "BillBox Android v1.3.2",
			"body": "versionCode: 10302\nCải thiện tự động điền STK.",
			"published_at": "2026-12-10T07:00:00Z",
			"draft": false,
			"assets": [
				{"name": "checksums.txt", "browser_download_url": "https://github.com/DucAnh28/Bill_Box/releases/download/v1.3.2/checksums.txt"},
				{"name": "billbox-v1.3.2-debug.apk", "browser_download_url": "https://github.com/DucAnh28/Bill_Box/releases/download/v1.3.2/billbox-v1.3.2-debug.apk"}
			]
		}`))
	}))
	defer srv.Close()

	now := time.Date(2026, 12, 10, 14, 0, 0, 0, time.UTC)
	checker := NewAppVersionChecker(config.Config{
		DBSchema:           "billbox_test",
		AndroidGitHubRepo:  "DucAnh28/Bill_Box",
		AndroidGitHubToken: "gh-secret-token",
	}, srv.Client())
	checker.gitHubAPIBaseURL = srv.URL
	checker.now = func() time.Time { return now }

	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{
		AppVersion: checker,
	})

	rec1 := doJSONRequest(t, router, http.MethodGet, "/api/v1/app/version", "", nil)
	rec2 := doJSONRequest(t, router, http.MethodGet, "/api/v1/app/version", "", nil)
	if rec1.Code != http.StatusOK || rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d & %d", rec1.Code, rec2.Code)
	}
	if hits.Load() != 1 {
		t.Fatalf("expected cached single upstream request within 10m TTL, got %d hits", hits.Load())
	}

	var got AppVersionResponse
	_ = json.NewDecoder(rec2.Body).Decode(&got)
	if got.Source != "github_release" ||
		got.LatestVersionCode != 10302 ||
		got.LatestVersionName != "1.3.2" ||
		got.ReleaseNotes != "Cải thiện tự động điền STK." ||
		got.DownloadURL != "https://github.com/DucAnh28/Bill_Box/releases/download/v1.3.2/billbox-v1.3.2-debug.apk" {
		t.Fatalf("unexpected github release response: %+v", got)
	}
}
