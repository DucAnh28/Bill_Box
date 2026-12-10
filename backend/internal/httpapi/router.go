package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/webdist"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// DBHealthChecker allows injecting either a real *db.Store or a test stub.
type DBHealthChecker interface {
	Connected(ctx context.Context) bool
}

// HealthResponse is returned by GET /api/v1/health.
type HealthResponse struct {
	Status      string `json:"status"`
	App         string `json:"app"`
	DBSchema    string `json:"dbSchema"`
	DBConnected bool   `json:"dbConnected"`
}

// NewRouter constructs the primary BillBox HTTP router with API endpoints
// and embedded SPA fallback handling.
func NewRouter(cfg config.Config, dbChecker DBHealthChecker) http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	r.Use(middleware.Timeout(30 * time.Second))

	r.Route("/api", func(api chi.Router) {
		api.Route("/v1", func(v1 chi.Router) {
			v1.Get("/health", func(w http.ResponseWriter, req *http.Request) {
				connected := false
				if dbChecker != nil {
					connected = dbChecker.Connected(req.Context())
				}
				writeJSON(w, http.StatusOK, HealthResponse{
					Status:      "ok",
					App:         "BillBox",
					DBSchema:    cfg.DBSchema,
					DBConnected: connected,
				})
			})
		})

		api.NotFound(func(w http.ResponseWriter, req *http.Request) {
			writeJSON(w, http.StatusNotFound, map[string]string{
				"error": "not_found",
			})
		})
	})

	r.NotFound(serveSPA)

	return r
}

func serveSPA(w http.ResponseWriter, req *http.Request) {
	if strings.HasPrefix(req.URL.Path, "/api/") || req.URL.Path == "/api" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
		return
	}

	if req.Method != http.MethodGet && req.Method != http.MethodHead {
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}

	// Try serving an exact static asset (JS, CSS, SVG, icons, etc.) from embedded webdist.
	if req.URL.Path != "/" {
		if asset, err := webdist.OpenAsset(req.URL.Path); err == nil {
			defer asset.Close()
			if ct := mime.TypeByExtension(path.Ext(req.URL.Path)); ct != "" {
				w.Header().Set("Content-Type", ct)
			}
			w.WriteHeader(http.StatusOK)
			if req.Method == http.MethodGet {
				_, _ = io.Copy(w, asset)
			}
			return
		}
	}

	// SPA fallback: serve index.html if built, else placeholder.html.
	htmlBytes, err := webdist.ReadFallbackHTML()
	if err != nil {
		http.Error(w, "frontend assets unavailable", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if req.Method == http.MethodGet {
		_, _ = w.Write(htmlBytes)
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
