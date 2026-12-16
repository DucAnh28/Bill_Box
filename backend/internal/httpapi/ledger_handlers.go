package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

var vietnamLocation = time.FixedZone("UTC+7", 7*3600)

type nullableUUID struct {
	Set   bool
	Value *uuid.UUID
}

func (n *nullableUUID) UnmarshalJSON(data []byte) error {
	n.Set = true
	trimmed := strings.TrimSpace(string(data))
	if trimmed == "null" || trimmed == `""` {
		n.Value = nil
		return nil
	}
	var s string
	if err := json.Unmarshal(data, &s); err != nil {
		return fmt.Errorf("invalid UUID string")
	}
	s = strings.TrimSpace(s)
	if s == "" {
		n.Value = nil
		return nil
	}
	id, err := uuid.Parse(s)
	if err != nil {
		return fmt.Errorf("invalid UUID")
	}
	n.Value = &id
	return nil
}

type categoriesResponse struct {
	Categories []domain.Category `json:"categories"`
}

type categoryResponse struct {
	Category domain.Category `json:"category"`
}

type createCategoryRequest struct {
	Name  string                 `json:"name"`
	Type  domain.TransactionType `json:"type"`
	Icon  string                 `json:"icon"`
	Color string                 `json:"color"`
}

type patchCategoryRequest struct {
	Name  *string `json:"name"`
	Icon  *string `json:"icon"`
	Color *string `json:"color"`
}

type transactionsResponse struct {
	Transactions []domain.Transaction `json:"transactions"`
	NextCursor   string               `json:"nextCursor,omitempty"`
}

type transactionResponse struct {
	Transaction domain.Transaction `json:"transaction"`
}

type createTransactionRequest struct {
	Type                   domain.TransactionType   `json:"type"`
	AmountVND              int64                    `json:"amountVnd"`
	CategoryID             nullableUUID             `json:"categoryId"`
	MerchantOrCounterparty string                   `json:"merchantOrCounterparty"`
	CounterpartyBank       string                   `json:"counterpartyBank"`
	CounterpartyAccount    string                   `json:"counterpartyAccount"`
	Note                   string                   `json:"note"`
	OccurredAt             time.Time                `json:"occurredAt"`
	Status                 domain.TransactionStatus `json:"status"`
}

type patchTransactionRequest struct {
	SplitCount             *int                      `json:"splitCount"`
	ReceiptTotalVND        *int64                    `json:"receiptTotalVnd"`
	Type                   *domain.TransactionType   `json:"type"`
	AmountVND              *int64                    `json:"amountVnd"`
	CategoryID             nullableUUID              `json:"categoryId"`
	MerchantOrCounterparty *string                   `json:"merchantOrCounterparty"`
	CounterpartyBank       *string                   `json:"counterpartyBank"`
	CounterpartyAccount    *string                   `json:"counterpartyAccount"`
	Note                   *string                   `json:"note"`
	OccurredAt             *time.Time                `json:"occurredAt"`
	Status                 *domain.TransactionStatus `json:"status"`
}

type counterpartyRuleLookupResponse struct {
	Rule *domain.CounterpartyRule `json:"rule"`
}

func requireLedger(ledgerSvc *ledger.Service) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			if ledgerSvc == nil {
				writeError(w, http.StatusServiceUnavailable, "ledger_unavailable", "ledger service is not configured")
				return
			}
			next.ServeHTTP(w, req)
		})
	}
}

func handleListCategories(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		var txType *domain.TransactionType
		if rawType := strings.TrimSpace(req.URL.Query().Get("type")); rawType != "" {
			t := domain.TransactionType(rawType)
			txType = &t
		}

		items, err := ledgerSvc.ListCategories(req.Context(), caller.ID, txType)
		if err != nil {
			writeLedgerError(w, err, "unable to list categories")
			return
		}
		writeJSON(w, http.StatusOK, categoriesResponse{Categories: items})
	}
}

func handleCreateCategory(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		var body createCategoryRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		cat, err := ledgerSvc.CreateCategory(req.Context(), caller.ID, ledger.CreateCategoryInput{
			Name:  body.Name,
			Type:  body.Type,
			Icon:  body.Icon,
			Color: body.Color,
		})
		if err != nil {
			writeLedgerError(w, err, "unable to create category")
			return
		}
		writeJSON(w, http.StatusCreated, categoryResponse{Category: cat})
	}
}

func handleUpdateCategory(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		categoryID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid category id")
			return
		}

		var body patchCategoryRequest
		if err := decodeJSON(w, req, &body); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		cat, err := ledgerSvc.UpdateCategory(req.Context(), caller.ID, categoryID, ledger.UpdateCategoryInput{
			Name:  body.Name,
			Icon:  body.Icon,
			Color: body.Color,
		})
		if err != nil {
			writeLedgerError(w, err, "unable to update category")
			return
		}
		writeJSON(w, http.StatusOK, categoryResponse{Category: cat})
	}
}

func handleDeleteCategory(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		categoryID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid category id")
			return
		}

		if err := ledgerSvc.DeleteCategory(req.Context(), caller.ID, categoryID); err != nil {
			writeLedgerError(w, err, "unable to delete category")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func handleListTransactions(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		filter, err := parseTransactionFilter(req)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
			return
		}

		page, err := ledgerSvc.ListTransactions(req.Context(), caller.ID, filter)
		if err != nil {
			writeLedgerError(w, err, "unable to list transactions")
			return
		}

		writeJSON(w, http.StatusOK, transactionsResponse{
			Transactions: page.Transactions,
			NextCursor:   page.NextCursor,
		})
	}
}

// Existing JSON clients stay unchanged. With images, the same JSON object
// travels as a multipart field alongside the ordered files.
func decodeTransaction(w http.ResponseWriter, r *http.Request, dst any) ([][]byte, bool) {
	var pages [][]byte
	if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		pages = readReceiptPages(w, r)
		if pages == nil {
			return nil, false
		}
		values := r.MultipartForm.Value["transaction"]
		if len(values) != 1 {
			writeError(w, http.StatusBadRequest, "invalid_request", "expected a single transaction")
			return nil, false
		}
		r.Body = io.NopCloser(strings.NewReader(values[0]))
	}
	if err := decodeJSON(w, r, dst); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
		return nil, false
	}
	return pages, true
}

func handleCreateTransaction(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		var body createTransactionRequest
		pages, ok := decodeTransaction(w, req, &body)
		if !ok {
			return
		}

		tx, err := ledgerSvc.CreateTransaction(req.Context(), caller.ID, ledger.CreateTransactionInput{
			Pages:                  pages,
			Type:                   body.Type,
			AmountVND:              body.AmountVND,
			CategoryID:             body.CategoryID.Value,
			MerchantOrCounterparty: body.MerchantOrCounterparty,
			CounterpartyBank:       body.CounterpartyBank,
			CounterpartyAccount:    body.CounterpartyAccount,
			Note:                   body.Note,
			OccurredAt:             body.OccurredAt,
			Status:                 body.Status,
		})
		if err != nil {
			writeLedgerError(w, err, "unable to create transaction")
			return
		}
		writeJSON(w, http.StatusCreated, transactionResponse{Transaction: tx})
	}
}

func handleUpdateTransaction(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		txID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid transaction id")
			return
		}

		var body patchTransactionRequest
		pages, ok := decodeTransaction(w, req, &body)
		if !ok {
			return
		}

		tx, err := ledgerSvc.UpdateTransaction(req.Context(), caller.ID, txID, ledger.UpdateTransactionInput{
			Pages:                  pages,
			Type:                   body.Type,
			AmountVND:              body.AmountVND,
			SplitCount:             body.SplitCount,
			ReceiptTotalVND:        body.ReceiptTotalVND,
			CategoryIDSet:          body.CategoryID.Set,
			CategoryID:             body.CategoryID.Value,
			MerchantOrCounterparty: body.MerchantOrCounterparty,
			CounterpartyBank:       body.CounterpartyBank,
			CounterpartyAccount:    body.CounterpartyAccount,
			Note:                   body.Note,
			OccurredAt:             body.OccurredAt,
			Status:                 body.Status,
		})
		if err != nil {
			writeLedgerError(w, err, "unable to update transaction")
			return
		}
		writeJSON(w, http.StatusOK, transactionResponse{Transaction: tx})
	}
}

func handleDeleteTransaction(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		txID, err := uuid.Parse(chi.URLParam(req, "id"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "invalid transaction id")
			return
		}

		if err := ledgerSvc.DeleteTransaction(req.Context(), caller.ID, txID); err != nil {
			writeLedgerError(w, err, "unable to delete transaction")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func handleListTransactionSuggestions(svc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}
		q := req.URL.Query()
		items, err := svc.ListTransactionSuggestions(req.Context(), caller.ID, domain.TransactionType(q.Get("type")), q.Get("q"))
		if err != nil {
			writeLedgerError(w, err, "unable to list transaction suggestions")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string][]domain.TransactionSuggestion{"suggestions": items})
	}
}

func handleSetTransactionPin(svc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}
		var body struct {
			Type                   domain.TransactionType `json:"type"`
			MerchantOrCounterparty string                 `json:"merchantOrCounterparty"`
			Pinned                 *bool                  `json:"pinned"`
		}
		if err := decodeJSON(w, req, &body); err != nil || body.Pinned == nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "expected type, merchantOrCounterparty and pinned")
			return
		}
		if err := svc.SetTransactionPin(req.Context(), caller.ID, body.Type, body.MerchantOrCounterparty, *body.Pinned); err != nil {
			writeLedgerError(w, err, "unable to update transaction pin")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func handleLookupCounterpartyRule(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		q := req.URL.Query()
		txType := domain.TransactionType(strings.TrimSpace(q.Get("type")))
		if txType == "" {
			txType = domain.TransactionTypeExpense
		}
		bank := q.Get("bank")
		account := q.Get("account")

		rule, err := ledgerSvc.LookupCounterpartyRule(req.Context(), caller.ID, txType, bank, account)
		if err != nil {
			writeLedgerError(w, err, "unable to look up counterparty rule")
			return
		}
		writeJSON(w, http.StatusOK, counterpartyRuleLookupResponse{Rule: rule})
	}
}

func handleDashboardSummary(ledgerSvc *ledger.Service) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		caller, ok := userFromContext(req.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		summary, err := ledgerSvc.GetDashboardSummary(req.Context(), caller.ID, req.URL.Query().Get("month"))
		if err != nil {
			writeLedgerError(w, err, "unable to compute dashboard summary")
			return
		}
		writeJSON(w, http.StatusOK, summary)
	}
}

func parseTransactionFilter(req *http.Request) (ledger.TransactionFilter, error) {
	q := req.URL.Query()
	var filter ledger.TransactionFilter

	if rawFrom := strings.TrimSpace(q.Get("from")); rawFrom != "" {
		parsed, err := parseQueryTimestamp(rawFrom, false)
		if err != nil {
			return ledger.TransactionFilter{}, fmt.Errorf("invalid from timestamp")
		}
		filter.From = &parsed
	}
	if rawTo := strings.TrimSpace(q.Get("to")); rawTo != "" {
		parsed, err := parseQueryTimestamp(rawTo, true)
		if err != nil {
			return ledger.TransactionFilter{}, fmt.Errorf("invalid to timestamp")
		}
		filter.To = &parsed
	}
	if rawType := strings.TrimSpace(q.Get("type")); rawType != "" {
		t := domain.TransactionType(rawType)
		filter.Type = &t
	}
	if rawStatus := strings.TrimSpace(q.Get("status")); rawStatus != "" {
		st := domain.TransactionStatus(rawStatus)
		filter.Status = &st
	}
	if rawCat := strings.TrimSpace(q.Get("categoryId")); rawCat != "" {
		if rawCat == "uncategorized" {
			filter.Uncategorized = true
		} else {
			catID, err := uuid.Parse(rawCat)
			if err != nil {
				return ledger.TransactionFilter{}, fmt.Errorf("invalid categoryId")
			}
			filter.CategoryID = &catID
		}
	}
	if rawQuery := q.Get("q"); rawQuery != "" {
		filter.Query = rawQuery
	}
	if rawLimit := strings.TrimSpace(q.Get("limit")); rawLimit != "" {
		lim, err := strconv.Atoi(rawLimit)
		if err != nil || lim <= 0 {
			return ledger.TransactionFilter{}, fmt.Errorf("invalid limit")
		}
		filter.Limit = lim
	}
	if rawCursor := strings.TrimSpace(q.Get("cursor")); rawCursor != "" {
		cur, err := ledger.DecodeCursor(rawCursor)
		if err != nil {
			return ledger.TransactionFilter{}, err
		}
		filter.Cursor = &cur
	}

	return filter, nil
}

func parseQueryTimestamp(raw string, endOfDay bool) (time.Time, error) {
	if len(raw) == 10 {
		d, err := time.ParseInLocation("2006-01-02", raw, vietnamLocation)
		if err != nil {
			return time.Time{}, err
		}
		if endOfDay {
			return d.Add(24*time.Hour - time.Nanosecond).UTC(), nil
		}
		return d.UTC(), nil
	}
	t, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		return time.Time{}, err
	}
	return t.UTC(), nil
}

func writeLedgerError(w http.ResponseWriter, err error, fallbackMessage string) {
	switch {
	case errors.Is(err, domain.ErrUnsupportedMediaType), errors.Is(err, domain.ErrPayloadTooLarge), errors.Is(err, domain.ErrAttachmentUnavailable):
		writeReceiptError(w, err, fallbackMessage)
	case errors.Is(err, domain.ErrInvalidInput), errors.Is(err, domain.ErrInvalidStatusTransition):
		writeError(w, http.StatusBadRequest, "invalid_request", err.Error())
	case errors.Is(err, domain.ErrCategoryNameExists):
		writeError(w, http.StatusConflict, "category_exists", err.Error())
	case errors.Is(err, domain.ErrCategoryNotFound):
		writeError(w, http.StatusNotFound, "category_not_found", "category not found")
	case errors.Is(err, domain.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "resource not found")
	default:
		writeError(w, http.StatusInternalServerError, "internal_error", fallbackMessage)
	}
}
