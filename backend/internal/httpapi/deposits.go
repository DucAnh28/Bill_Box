package httpapi

import (
	"errors"
	"github.com/DucAnh28/Bill_Box/backend/internal/db"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"net/http"
)

func depositRoutes(r chi.Router, store *db.Store) {
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			if store == nil {
				writeError(w, 503, "unavailable", "database unavailable")
				return
			}
			next.ServeHTTP(w, req)
		})
	})
	r.Get("/", func(w http.ResponseWriter, req *http.Request) {
		u, _ := userFromContext(req.Context())
		rows, err := store.ListDeposits(req.Context(), u.ID)
		if err != nil {
			writeLedgerError(w, err, "unable to load deposits")
			return
		}
		writeJSON(w, 200, rows)
	})
	r.Post("/", func(w http.ResponseWriter, req *http.Request) {
		var t domain.DepositTerm
		if err := decodeJSON(w, req, &t); err != nil {
			writeError(w, 400, "invalid_request", "invalid deposit")
			return
		}
		u, _ := userFromContext(req.Context())
		if err := store.CreateDeposit(req.Context(), u.ID, t); err != nil {
			writeLedgerError(w, err, "unable to save deposit")
			return
		}
		w.WriteHeader(204)
	})
	r.Post("/{id}/decision", func(w http.ResponseWriter, req *http.Request) {
		id, err := uuid.Parse(chi.URLParam(req, "id"))
		var d domain.DepositDecision
		if err != nil || decodeJSON(w, req, &d) != nil {
			writeError(w, 400, "invalid_request", "invalid decision")
			return
		}
		u, _ := userFromContext(req.Context())
		err = store.DecideDeposit(req.Context(), u.ID, id, d)
		if errors.Is(err, domain.ErrConflict) {
			writeError(w, 409, "already_processed", "Sổ đã được xử lý.")
			return
		}
		if err != nil {
			writeLedgerError(w, err, "unable to process deposit")
			return
		}
		w.WriteHeader(204)
	})
}
