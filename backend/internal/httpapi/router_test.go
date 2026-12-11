package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
)

type stubDBChecker struct {
	connected bool
}

func (s stubDBChecker) Connected(_ context.Context) bool {
	return s.connected
}

func TestHealthEndpoint(t *testing.T) {
	cfg := config.Config{
		DBSchema: "billbox_test",
	}

	t.Run("disconnected db", func(t *testing.T) {
		router := NewRouter(cfg, Dependencies{})
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected status 200, got %d", rec.Code)
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
			t.Fatalf("expected JSON content type, got %q", ct)
		}

		var body HealthResponse
		if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if body.Status != "ok" || body.App != "BillBox" || body.DBSchema != "billbox_test" || body.DBConnected {
			t.Fatalf("unexpected health response: %+v", body)
		}
	})

	t.Run("connected db", func(t *testing.T) {
		router := NewRouter(cfg, Dependencies{DBHealth: stubDBChecker{connected: true}})
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("expected status 200, got %d", rec.Code)
		}

		var body HealthResponse
		if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if !body.DBConnected {
			t.Fatalf("expected dbConnected=true, got false")
		}
	})
}

func TestAPICORS(t *testing.T) {
	const origin = "https://localhost"
	router := NewRouter(config.Config{}, Dependencies{Auth: new(auth.Service)})
	for _, tc := range []struct {
		name, method, path, origin, allowOrigin string
		status                                 int
	}{
		{"success", http.MethodGet, "/api/v1/health", origin, origin, http.StatusOK},
		{"auth error", http.MethodGet, "/api/v1/auth/me", origin, origin, http.StatusUnauthorized},
		{"missing route", http.MethodGet, "/api/v1/missing", origin, origin, http.StatusNotFound},
		{"different scheme", http.MethodGet, "/api/v1/health", "http://localhost", "", http.StatusOK},
		{"different port", http.MethodGet, "/api/v1/health", "https://localhost:444", "", http.StatusOK},
		{"different host", http.MethodGet, "/api/v1/health", "https://localhost.example", "", http.StatusOK},
		{"nonbrowser", http.MethodGet, "/api/v1/health", "", "", http.StatusOK},
		{"plain options", http.MethodOptions, "/api/v1/health", origin, origin, http.StatusMethodNotAllowed},
		{"SPA", http.MethodGet, "/", origin, "", http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, nil)
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.status || rec.Header().Get("Access-Control-Allow-Origin") != tc.allowOrigin {
				t.Fatalf("unexpected status or CORS headers: %d %v", rec.Code, rec.Header())
			}
			if tc.path != "/" && !strings.Contains(strings.Join(rec.Header().Values("Vary"), ", "), "Origin") {
				t.Errorf("expected Vary: Origin, got %v", rec.Header().Values("Vary"))
			}
			if rec.Header().Get("Access-Control-Allow-Credentials") != "" {
				t.Error("cookie credentials must not be enabled")
			}
		})
	}
}

func TestAPICORSPreflight(t *testing.T) {
	router := NewRouter(config.Config{}, Dependencies{})
	const origin = "https://localhost"
	for _, tc := range []struct {
		method, path, origin string
	}{
		{http.MethodGet, "/api/v1/auth/me", origin},
		{http.MethodPost, "/api/v1/transactions", origin},
		{http.MethodPatch, "/api/v1/transactions/123", origin},
		{http.MethodDelete, "/api/v1/transactions/123", origin},
		{http.MethodPatch, "/api/v1/transactions/123", "https://example.com"},
	} {
		t.Run(tc.method+" "+tc.origin, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodOptions, tc.path, nil)
			req.Header.Set("Origin", tc.origin)
			req.Header.Set("Access-Control-Request-Method", tc.method)
			req.Header.Set("Access-Control-Request-Headers", "authorization,content-type")
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			h := rec.Header()
			if tc.origin != origin {
				if rec.Code != http.StatusMethodNotAllowed || h.Get("Access-Control-Allow-Origin") != "" {
					t.Fatalf("unexpected disallowed preflight response: %d %v", rec.Code, h)
				}
				return
			}
			if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 || h.Get("Access-Control-Allow-Origin") != origin {
				t.Fatalf("unexpected preflight response: %d %v", rec.Code, h)
			}
			if !strings.Contains(h.Get("Access-Control-Allow-Methods"), tc.method) {
				t.Errorf("method %s missing from %v", tc.method, h)
			}
			for _, name := range []string{"Authorization", "Content-Type"} {
				if !strings.Contains(h.Get("Access-Control-Allow-Headers"), name) {
					t.Errorf("header %s missing from %v", name, h)
				}
			}
			vary := strings.Join(h.Values("Vary"), ", ")
			for _, name := range []string{"Origin", "Access-Control-Request-Method"} {
				if !strings.Contains(vary, name) {
					t.Errorf("Vary missing %s: %q", name, vary)
				}
			}
		})
	}
}

func TestUnknownAPIRouteReturns404JSON(t *testing.T) {
	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{})
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/missing", nil)

	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("expected status 404, got %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "application/json") {
		t.Fatalf("expected JSON content type, got %q", ct)
	}
}

func TestSPARootAndRouteFallback(t *testing.T) {
	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{})

	for _, target := range []string{"/", "/transactions", "/embed.go"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, target, nil)

		router.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s expected status 200, got %d", target, rec.Code)
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
			t.Fatalf("GET %s expected text/html content type, got %q", target, ct)
		}
		body := rec.Body.String()
		if !strings.Contains(strings.ToLower(body), "<!doctype html>") {
			t.Fatalf("GET %s expected HTML document, got %q", target, body)
		}
		if strings.Contains(body, "package webdist") {
			t.Fatalf("GET %s leaked embed.go Go source!", target)
		}
	}
}
