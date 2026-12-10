package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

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
