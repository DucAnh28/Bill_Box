package httpapi

import (
	"context"
	"encoding/json"
	"github.com/DucAnh28/Bill_Box/backend/internal/db"
	"io"
	"mime"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/DucAnh28/Bill_Box/backend/internal/receipt"
	"github.com/DucAnh28/Bill_Box/backend/webdist"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// DBHealthChecker allows injecting either a real *db.Store or a test stub.
type DBHealthChecker interface {
	Connected(ctx context.Context) bool
}

// Dependencies holds the runtime services mounted into the HTTP router.
type Dependencies struct {
	Deposits   *db.Store
	DBHealth   DBHealthChecker
	Auth       *auth.Service
	Ledger     *ledger.Service
	Receipts   *receipt.Service
	AI         *receipt.ConfiguredAI
	AppVersion *AppVersionChecker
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
func NewRouter(cfg config.Config, deps Dependencies) http.Handler {
	appVersion := deps.AppVersion
	if appVersion == nil {
		appVersion = NewAppVersionChecker(cfg, nil)
	}

	r := chi.NewRouter()
	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	r.Use(middleware.Timeout(30 * time.Second))

	r.Route("/api", func(api chi.Router) {
		api.Use(capacitorCORS)
		api.Route("/v1", func(v1 chi.Router) {
			v1.Get("/health", func(w http.ResponseWriter, req *http.Request) {
				connected := false
				if deps.DBHealth != nil {
					connected = deps.DBHealth.Connected(req.Context())
				}
				writeJSON(w, http.StatusOK, HealthResponse{
					Status:      "ok",
					App:         "BillBox",
					DBSchema:    cfg.DBSchema,
					DBConnected: connected,
				})
			})

			v1.Get("/app/version", handleGetAppVersion(appVersion))

			v1.Post("/auth/login", handleLogin(deps.Auth))
			v1.Post("/auth/biometric/login", handleBiometricLogin(deps.Auth))
			v1.Post("/auth/accept-invite", handleAcceptInvite(deps.Auth))

			v1.Group(func(authed chi.Router) {
				authed.Use(requireAuth(deps.Auth))
				authed.Get("/auth/me", handleMe())
				authed.Post("/auth/biometric/enroll", handleBiometricEnroll(deps.Auth))
				authed.Delete("/auth/biometric/{id}", handleBiometricRevoke(deps.Auth))
				authed.Route("/deposits", func(r chi.Router) { depositRoutes(r, deps.Deposits) })

				authed.Group(func(ledgerGroup chi.Router) {
					ledgerGroup.Use(requireLedger(deps.Ledger))
					ledgerGroup.Get("/categories", handleListCategories(deps.Ledger))
					ledgerGroup.Post("/categories", handleCreateCategory(deps.Ledger))
					ledgerGroup.Patch("/categories/{id}", handleUpdateCategory(deps.Ledger))
					ledgerGroup.Delete("/categories/{id}", handleDeleteCategory(deps.Ledger))

					ledgerGroup.Get("/transactions", handleListTransactions(deps.Ledger))
					ledgerGroup.Post("/transactions", handleCreateTransaction(deps.Ledger))
					ledgerGroup.Patch("/transactions/{id}", handleUpdateTransaction(deps.Ledger))
					ledgerGroup.Delete("/transactions/{id}", handleDeleteTransaction(deps.Ledger))

					ledgerGroup.Get("/transaction-suggestions", handleListTransactionSuggestions(deps.Ledger))
					ledgerGroup.Patch("/transaction-suggestions", handleSetTransactionPin(deps.Ledger))
					ledgerGroup.Get("/counterparty-rules/lookup", handleLookupCounterpartyRule(deps.Ledger))
					ledgerGroup.Get("/dashboard/summary", handleDashboardSummary(deps.Ledger))
				})

				authed.Group(func(receiptGroup chi.Router) {
					receiptGroup.Use(requireReceipts(deps.Receipts))
					receiptGroup.Post("/receipts/upload", handleUploadReceipt(deps.Receipts, deps.AI))
					receiptGroup.Get("/receipt-jobs", handleListReceiptJobs(deps.Receipts, deps.AI))
					receiptGroup.Delete("/receipt-jobs/failed", handleClearFailedJobs(deps.Receipts))
					receiptGroup.Get("/receipt-jobs/{id}", handleGetReceiptJob(deps.Receipts))
					receiptGroup.Post("/receipt-jobs/{id}/retry", handleRetryReceiptJob(deps.Receipts, deps.AI))
					receiptGroup.Get("/attachments/{id}/file", handleGetAttachmentFile(deps.Receipts))
				})

				authed.Group(func(admin chi.Router) {
					admin.Use(requireAdmin)
					admin.Get("/settings/ai", handleAISettings(deps.AI))
					admin.Patch("/settings/ai", handleAISettings(deps.AI))
					admin.Post("/admin/invites", handleAdminCreateInvite(deps.Auth))
					admin.Get("/admin/invites", handleAdminListInvites(deps.Auth))
					admin.Delete("/admin/invites/{id}", handleAdminRevokeInvite(deps.Auth))
					admin.Get("/admin/users", handleAdminListUsers(deps.Auth))
					admin.Patch("/admin/users/{id}", handleAdminUpdateUser(deps.Auth))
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
