package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

type memoryLedgerRepo struct {
	pins         map[uuid.UUID]bool
	mu           sync.Mutex
	categories   map[uuid.UUID]domain.Category
	transactions map[uuid.UUID]domain.Transaction
	rules        []domain.CounterpartyRule
}

func newMemoryLedgerRepo() *memoryLedgerRepo {
	return &memoryLedgerRepo{
		pins:         make(map[uuid.UUID]bool),
		categories:   make(map[uuid.UUID]domain.Category),
		transactions: make(map[uuid.UUID]domain.Transaction),
		rules:        make([]domain.CounterpartyRule, 0),
	}
}

func (r *memoryLedgerRepo) ListCategories(_ context.Context, userID domain.UserID, txType *domain.TransactionType) ([]domain.Category, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.Category, 0)
	for _, c := range r.categories {
		if c.UserID != userID {
			continue
		}
		if txType != nil && c.Type != *txType {
			continue
		}
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out, nil
}

func (r *memoryLedgerRepo) GetCategory(_ context.Context, userID domain.UserID, categoryID uuid.UUID) (domain.Category, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	c, ok := r.categories[categoryID]
	if !ok || c.UserID != userID {
		return domain.Category{}, domain.ErrNotFound
	}
	return c, nil
}

func (r *memoryLedgerRepo) CreateCategory(_ context.Context, userID domain.UserID, input ledger.CreateCategoryInput) (domain.Category, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, c := range r.categories {
		if c.UserID == userID && c.Type == input.Type && strings.EqualFold(c.Name, input.Name) {
			return domain.Category{}, domain.ErrCategoryNameExists
		}
	}
	c := domain.Category{
		ID:        uuid.New(),
		UserID:    userID,
		Name:      input.Name,
		Type:      input.Type,
		Icon:      input.Icon,
		Color:     input.Color,
		CreatedAt: time.Now().UTC(),
	}
	r.categories[c.ID] = c
	return c, nil
}

func (r *memoryLedgerRepo) UpdateCategory(_ context.Context, userID domain.UserID, categoryID uuid.UUID, input ledger.UpdateCategoryInput) (domain.Category, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	c, ok := r.categories[categoryID]
	if !ok || c.UserID != userID {
		return domain.Category{}, domain.ErrNotFound
	}
	if input.Name != nil {
		for _, other := range r.categories {
			if other.ID != c.ID && other.UserID == userID && other.Type == c.Type && strings.EqualFold(other.Name, *input.Name) {
				return domain.Category{}, domain.ErrCategoryNameExists
			}
		}
		c.Name = *input.Name
	}
	if input.Icon != nil {
		c.Icon = *input.Icon
	}
	if input.Color != nil {
		c.Color = *input.Color
	}
	r.categories[c.ID] = c
	return c, nil
}

func (r *memoryLedgerRepo) DeleteCategory(_ context.Context, userID domain.UserID, categoryID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	c, ok := r.categories[categoryID]
	if !ok || c.UserID != userID {
		return domain.ErrNotFound
	}
	delete(r.categories, categoryID)
	for id, tx := range r.transactions {
		if tx.UserID == userID && tx.CategoryID != nil && *tx.CategoryID == categoryID {
			tx.CategoryID = nil
			r.transactions[id] = tx
		}
	}
	return nil
}

func (r *memoryLedgerRepo) ListTransactions(_ context.Context, userID domain.UserID, filter ledger.TransactionFilter) ([]domain.Transaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.Transaction, 0)
	for _, tx := range r.transactions {
		if tx.UserID != userID {
			continue
		}
		if filter.From != nil && tx.OccurredAt.Before(*filter.From) {
			continue
		}
		if filter.To != nil && tx.OccurredAt.After(*filter.To) {
			continue
		}
		if filter.Type != nil && tx.Type != *filter.Type {
			continue
		}
		if filter.Status != nil && tx.Status != *filter.Status {
			continue
		}
		if filter.Uncategorized && tx.CategoryID != nil {
			continue
		}
		if !filter.Uncategorized && filter.CategoryID != nil {
			if tx.CategoryID == nil || *tx.CategoryID != *filter.CategoryID {
				continue
			}
		}
		if filter.Query != "" {
			q := strings.ToLower(filter.Query)
			if !strings.Contains(strings.ToLower(tx.MerchantOrCounterparty), q) &&
				!strings.Contains(strings.ToLower(tx.Note), q) &&
				!strings.Contains(strings.ToLower(tx.CounterpartyBank), q) &&
				!strings.Contains(strings.ToLower(tx.CounterpartyAccount), q) {
				continue
			}
		}
		out = append(out, tx)
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].OccurredAt.Equal(out[j].OccurredAt) {
			return out[i].OccurredAt.After(out[j].OccurredAt)
		}
		return out[i].ID.String() > out[j].ID.String()
	})
	if filter.Cursor != nil {
		filtered := make([]domain.Transaction, 0, len(out))
		cur := filter.Cursor
		for _, tx := range out {
			if tx.OccurredAt.Before(cur.OccurredAt) || (tx.OccurredAt.Equal(cur.OccurredAt) && tx.ID.String() < cur.ID.String()) {
				filtered = append(filtered, tx)
			}
		}
		out = filtered
	}
	if filter.Limit > 0 && len(out) > filter.Limit+1 {
		out = out[:filter.Limit+1]
	}
	return out, nil
}

func (r *memoryLedgerRepo) GetTransaction(_ context.Context, userID domain.UserID, txID uuid.UUID) (domain.Transaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	tx, ok := r.transactions[txID]
	if !ok || tx.UserID != userID {
		return domain.Transaction{}, domain.ErrNotFound
	}
	return tx, nil
}

func (r *memoryLedgerRepo) CreateTransaction(_ context.Context, userID domain.UserID, input ledger.CreateTransactionInput) (domain.Transaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := time.Now().UTC()
	tx := domain.Transaction{
		ID:                     uuid.New(),
		UserID:                 userID,
		CategoryID:             input.CategoryID,
		Type:                   input.Type,
		Status:                 input.Status,
		AmountVND:              input.AmountVND,
		MerchantOrCounterparty: input.MerchantOrCounterparty,
		CounterpartyBank:       input.CounterpartyBank,
		CounterpartyAccount:    input.CounterpartyAccount,
		Note:                   input.Note,
		OccurredAt:             input.OccurredAt,
		CreatedAt:              now,
		UpdatedAt:              now,
	}
	if len(input.Attachments) > 0 {
		tx.AttachmentID = &input.Attachments[0].ID
		for _, a := range input.Attachments {
			tx.AttachmentIDs = append(tx.AttachmentIDs, a.ID.String())
		}
	}
	r.transactions[tx.ID] = tx
	return tx, nil
}

func (r *memoryLedgerRepo) UpdateTransaction(_ context.Context, userID domain.UserID, txID uuid.UUID, input ledger.UpdateTransactionInput) (domain.Transaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	tx, ok := r.transactions[txID]
	if !ok || tx.UserID != userID {
		return domain.Transaction{}, domain.ErrNotFound
	}
	if input.Type != nil {
		tx.Type = *input.Type
	}
	if input.AmountVND != nil {
		tx.AmountVND = *input.AmountVND
	}
	if input.CategoryIDSet {
		tx.CategoryID = input.CategoryID
	}
	if input.MerchantOrCounterparty != nil {
		tx.MerchantOrCounterparty = *input.MerchantOrCounterparty
	}
	if input.CounterpartyBank != nil {
		tx.CounterpartyBank = *input.CounterpartyBank
	}
	if input.CounterpartyAccount != nil {
		tx.CounterpartyAccount = *input.CounterpartyAccount
	}
	if input.Note != nil {
		tx.Note = *input.Note
	}
	if input.OccurredAt != nil {
		tx.OccurredAt = *input.OccurredAt
	}
	if input.Status != nil {
		tx.Status = *input.Status
	}
	for _, a := range input.Attachments {
		tx.AttachmentIDs = append(tx.AttachmentIDs, a.ID.String())
	}
	if input.SplitCount != nil {
		tx.SplitCount = *input.SplitCount
		tx.ReceiptTotalVND = input.ReceiptTotalVND
	}
	tx.UpdatedAt = time.Now().UTC()
	r.transactions[txID] = tx
	return tx, nil
}

func (r *memoryLedgerRepo) UpsertCounterpartyRule(_ context.Context, userID domain.UserID, rule domain.CounterpartyRule) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := time.Now().UTC()
	for i, existing := range r.rules {
		if existing.UserID == userID &&
			existing.Type == rule.Type &&
			existing.CounterpartyBank == rule.CounterpartyBank &&
			existing.CounterpartyAccount == rule.CounterpartyAccount {
			existing.CategoryID = rule.CategoryID
			existing.PreferredMerchant = rule.PreferredMerchant
			existing.HitCount++
			if !now.After(existing.LastUsedAt) {
				now = existing.LastUsedAt.Add(time.Millisecond)
			}
			existing.LastUsedAt = now
			existing.UpdatedAt = now
			r.rules[i] = existing
			return nil
		}
	}
	for _, existing := range r.rules {
		if !now.After(existing.LastUsedAt) {
			now = existing.LastUsedAt.Add(time.Millisecond)
		}
	}
	rule.ID = uuid.New()
	rule.UserID = userID
	rule.HitCount = 1
	rule.LastUsedAt = now
	rule.CreatedAt = now
	rule.UpdatedAt = now
	r.rules = append(r.rules, rule)
	return nil
}

func (r *memoryLedgerRepo) FindCounterpartyRule(
	_ context.Context,
	userID domain.UserID,
	txType domain.TransactionType,
	bank, account string,
) (domain.CounterpartyRule, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var matches []domain.CounterpartyRule
	for _, rule := range r.rules {
		if rule.UserID != userID || rule.Type != txType || rule.CounterpartyAccount != account {
			continue
		}
		if bank == "" || rule.CounterpartyBank == "" || rule.CounterpartyBank == bank {
			matches = append(matches, rule)
		}
	}
	if len(matches) == 0 {
		return domain.CounterpartyRule{}, false, nil
	}
	sort.Slice(matches, func(i, j int) bool {
		if !matches[i].LastUsedAt.Equal(matches[j].LastUsedAt) {
			return matches[i].LastUsedAt.After(matches[j].LastUsedAt)
		}
		return (matches[i].CounterpartyBank == bank) && (matches[j].CounterpartyBank != bank)
	})
	return matches[0], true, nil
}

func (r *memoryLedgerRepo) SyncDraftsForCounterpartyRule(
	_ context.Context,
	userID domain.UserID,
	rule domain.CounterpartyRule,
) (int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var updated int64
	now := time.Now().UTC()
	for id, tx := range r.transactions {
		if tx.UserID != userID ||
			tx.Status != domain.TransactionStatusDraftAI ||
			tx.Type != rule.Type ||
			tx.CounterpartyAccount != rule.CounterpartyAccount {
			continue
		}
		if rule.CounterpartyBank != "" && tx.CounterpartyBank != "" && tx.CounterpartyBank != rule.CounterpartyBank {
			continue
		}
		tx.CategoryID = rule.CategoryID
		if rule.PreferredMerchant != "" {
			tx.MerchantOrCounterparty = rule.PreferredMerchant
		}
		if tx.CounterpartyBank == "" && rule.CounterpartyBank != "" {
			tx.CounterpartyBank = rule.CounterpartyBank
		}
		tx.SuggestionSource = domain.SuggestionSourceAccountMemory
		tx.UpdatedAt = now
		r.transactions[id] = tx
		updated++
	}
	return updated, nil
}

func (r *memoryLedgerRepo) DeleteTransaction(_ context.Context, userID domain.UserID, txID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	tx, ok := r.transactions[txID]
	if !ok || tx.UserID != userID {
		return domain.ErrNotFound
	}
	delete(r.transactions, txID)
	return nil
}

func (r *memoryLedgerRepo) SumConfirmedByMonth(_ context.Context, userID domain.UserID, startUTC, endUTC time.Time) ([]ledger.MonthlyBucketTotal, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	type key struct {
		month string
		typ   domain.TransactionType
	}
	acc := make(map[key]int64)
	for _, tx := range r.transactions {
		if tx.UserID != userID || tx.Status != domain.TransactionStatusConfirmed {
			continue
		}
		if tx.OccurredAt.Before(startUTC) || !tx.OccurredAt.Before(endUTC) {
			continue
		}
		m := tx.OccurredAt.In(vietnamLocation).Format("2006-01")
		acc[key{month: m, typ: tx.Type}] += tx.AmountVND
	}
	out := make([]ledger.MonthlyBucketTotal, 0, len(acc))
	for k, total := range acc {
		out = append(out, ledger.MonthlyBucketTotal{Month: k.month, Type: k.typ, TotalVND: total})
	}
	return out, nil
}

func (r *memoryLedgerRepo) SummarizeDrafts(_ context.Context, userID domain.UserID) (ledger.DraftAggregate, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var agg ledger.DraftAggregate
	for _, tx := range r.transactions {
		if tx.UserID == userID && tx.Status == domain.TransactionStatusDraftAI {
			agg.Count++
			agg.TotalVND += tx.AmountVND
		}
	}
	return agg, nil
}

func (r *memoryLedgerRepo) SumConfirmedExpensesByCategory(_ context.Context, userID domain.UserID, startUTC, endUTC time.Time) ([]domain.CategorySpendSummary, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	totals := make(map[string]int64)
	cats := make(map[string]domain.Category)
	for _, tx := range r.transactions {
		if tx.UserID != userID || tx.Status != domain.TransactionStatusConfirmed || tx.Type != domain.TransactionTypeExpense {
			continue
		}
		if tx.OccurredAt.Before(startUTC) || !tx.OccurredAt.Before(endUTC) {
			continue
		}
		key := "uncategorized"
		if tx.CategoryID != nil {
			if c, ok := r.categories[*tx.CategoryID]; ok && c.UserID == userID {
				key = c.ID.String()
				cats[key] = c
			}
		}
		totals[key] += tx.AmountVND
	}
	out := make([]domain.CategorySpendSummary, 0, len(totals))
	for k, total := range totals {
		item := domain.CategorySpendSummary{
			CategoryName: "Chưa phân loại",
			Color:        "#8E7CA0",
			TotalVND:     total,
		}
		if c, ok := cats[k]; ok {
			idCopy := c.ID
			item.CategoryID = &idCopy
			item.CategoryName = c.Name
			item.Color = c.Color
		}
		out = append(out, item)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TotalVND > out[j].TotalVND })
	return out, nil
}

func setupPhase2TestHarness(t *testing.T) (http.Handler, string, string, string) {
	t.Helper()
	ctx := context.Background()
	authRepo := newMemoryAuthRepo()
	mail := &mockMailer{}
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)

	tm, err := auth.NewTokenManager("test-secret-key-at-least-32-bytes!", 24*time.Hour)
	if err != nil {
		t.Fatalf("NewTokenManager: %v", err)
	}
	authSvc := auth.NewService(authRepo, tm, mail, "https://billbox.example.com",
		auth.WithBcryptCost(bcrypt.MinCost),
		auth.WithClock(func() time.Time { return now }),
	)
	if err := authSvc.EnsureBootstrapAdmin(ctx, "admin@billbox.local", "Boss Admin", "AdminPass123!"); err != nil {
		t.Fatalf("EnsureBootstrapAdmin: %v", err)
	}

	adminJWT, adminUser, err := authSvc.Login(ctx, "admin@billbox.local", "AdminPass123!")
	if err != nil {
		t.Fatalf("admin login: %v", err)
	}

	inviteMember := func(email, name string) string {
		if _, err := authSvc.CreateInvite(ctx, adminUser, email); err != nil {
			t.Fatalf("CreateInvite(%s): %v", email, err)
		}
		tok := mail.LastToken()
		jwtTok, _, err := authSvc.AcceptInvite(ctx, tok, name, "MemberPass123!")
		if err != nil {
			t.Fatalf("AcceptInvite(%s): %v", email, err)
		}
		return jwtTok
	}

	userAToken := inviteMember("usera@billbox.local", "User A")
	userBToken := inviteMember("userb@billbox.local", "User B")

	ledgerSvc := ledger.NewService(newMemoryLedgerRepo(), ledger.WithReceiptStorage(storage.NewLocalFileStore(t.TempDir()), nil), ledger.WithClock(func() time.Time { return now }))

	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{
		DBHealth: stubDBChecker{connected: true},
		Auth:     authSvc,
		Ledger:   ledgerSvc,
	})
	return router, adminJWT, userAToken, userBToken
}

func TestPhase2CategoriesTransactionsDashboardAndZeroPeek(t *testing.T) {
	router, adminToken, userAToken, userBToken := setupPhase2TestHarness(t)

	// 1. Unauthenticated access rejected.
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/categories", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on GET /categories without token, got %d", rec.Code)
	}

	// 2. Category CRUD + duplicate check.
	rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/categories", userAToken, map[string]string{
		"name":  "Ăn uống",
		"type":  "expense",
		"icon":  "utensils",
		"color": "#e06d53",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 creating category, got %d: %s", rec.Code, rec.Body.String())
	}
	var catResp categoryResponse
	_ = json.NewDecoder(rec.Body).Decode(&catResp)
	catA := catResp.Category

	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/categories", userAToken, map[string]string{
		"name": "ăn uống",
		"type": "expense",
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 on duplicate category, got %d", rec.Code)
	}

	// Update category.
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/categories/"+catA.ID.String(), userAToken, map[string]string{
		"name": "Cafe & Ăn uống",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 updating category, got %d: %s", rec.Code, rec.Body.String())
	}

	// 3. Transaction validation: integer VND > 0 only, floats & zero rejected.
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", userAToken, map[string]any{
		"type":       "expense",
		"amountVnd":  12.5,
		"occurredAt": "2026-12-10T09:00:00Z",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for float amountVnd, got %d", rec.Code)
	}
	rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", userAToken, map[string]any{
		"type":       "expense",
		"amountVnd":  0,
		"occurredAt": "2026-12-10T09:00:00Z",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for zero amountVnd, got %d", rec.Code)
	}

	// 4. Create transactions for User A (2 confirmed expense, 1 confirmed income, 1 draft_ai).
	postTx := func(tok string, payload map[string]any) domain.Transaction {
		r := doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", tok, payload)
		if r.Code != http.StatusCreated {
			t.Fatalf("POST /transactions expected 201, got %d: %s", r.Code, r.Body.String())
		}
		var out transactionResponse
		_ = json.NewDecoder(r.Body).Decode(&out)
		return out.Transaction
	}

	txFood := postTx(userAToken, map[string]any{
		"type":                   "expense",
		"amountVnd":              65000,
		"categoryId":             catA.ID.String(),
		"merchantOrCounterparty": "Highlands Coffee",
		"note":                   "Cà phê sáng",
		"occurredAt":             "2026-12-10T09:15:00+07:00",
		"status":                 "confirmed",
	})
	txLunch := postTx(userAToken, map[string]any{
		"type":                   "expense",
		"amountVnd":              85000,
		"categoryId":             catA.ID.String(),
		"merchantOrCounterparty": "Cơm Tấm",
		"occurredAt":             "2026-12-10T12:00:00+07:00",
		"status":                 "confirmed",
	})
	txIncome := postTx(userAToken, map[string]any{
		"type":                   "income",
		"amountVnd":              15000000,
		"merchantOrCounterparty": "Lương",
		"occurredAt":             "2026-12-05T10:00:00+07:00",
		"status":                 "confirmed",
	})
	txDraft := postTx(userAToken, map[string]any{
		"type":                   "expense",
		"amountVnd":              250000,
		"merchantOrCounterparty": "GrabCar",
		"occurredAt":             "2026-12-09T18:00:00+07:00",
		"status":                 "draft_ai",
	})

	// 5. Keyset pagination (limit=2) + search query.
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?limit=2", userAToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /transactions limit=2 expected 200, got %d", rec.Code)
	}
	var page1 transactionsResponse
	_ = json.NewDecoder(rec.Body).Decode(&page1)
	if len(page1.Transactions) != 2 || page1.NextCursor == "" || page1.Transactions[0].ID != txLunch.ID {
		t.Fatalf("unexpected page1: %+v", page1)
	}
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?limit=2&cursor="+page1.NextCursor, userAToken, nil)
	var page2 transactionsResponse
	_ = json.NewDecoder(rec.Body).Decode(&page2)
	if len(page2.Transactions) != 2 || page2.NextCursor != "" {
		t.Fatalf("unexpected page2: len=%d cursor=%q", len(page2.Transactions), page2.NextCursor)
	}

	// Search query.
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?q=Highlands", userAToken, nil)
	var searchRes transactionsResponse
	_ = json.NewDecoder(rec.Body).Decode(&searchRes)
	if len(searchRes.Transactions) != 1 || searchRes.Transactions[0].ID != txFood.ID {
		t.Fatalf("expected 1 Highlands match, got %d", len(searchRes.Transactions))
	}

	// 6. STRICT ZERO-PEEK & CROSS-TENANT ISOLATION MATRIX:
	// User B and Admin MUST get 404 when trying to touch User A's category or transaction IDs,
	// and MUST NOT see User A's records in lists or dashboard summary.
	for _, actor := range []struct {
		name  string
		token string
	}{
		{"userB", userBToken},
		{"admin", adminToken},
	} {
		// Cannot attach User A's categoryId.
		rec = doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", actor.token, map[string]any{
			"type":       "expense",
			"amountVnd":  50000,
			"categoryId": catA.ID.String(),
			"occurredAt": "2026-12-10T10:00:00Z",
		})
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s attaching User A category expected 404, got %d", actor.name, rec.Code)
		}

		// Cannot PATCH or DELETE User A's category or transaction -> 404.
		if rec := doJSONRequest(t, router, http.MethodPatch, "/api/v1/categories/"+catA.ID.String(), actor.token, map[string]string{"name": "Hack"}); rec.Code != http.StatusNotFound {
			t.Fatalf("%s PATCH User A category expected 404, got %d", actor.name, rec.Code)
		}
		if rec := doJSONRequest(t, router, http.MethodDelete, "/api/v1/categories/"+catA.ID.String(), actor.token, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s DELETE User A category expected 404, got %d", actor.name, rec.Code)
		}
		if rec := doJSONRequest(t, router, http.MethodPatch, "/api/v1/transactions/"+txFood.ID.String(), actor.token, map[string]any{"amountVnd": 1}); rec.Code != http.StatusNotFound {
			t.Fatalf("%s PATCH User A transaction expected 404, got %d", actor.name, rec.Code)
		}
		if rec := doJSONRequest(t, router, http.MethodDelete, "/api/v1/transactions/"+txFood.ID.String(), actor.token, nil); rec.Code != http.StatusNotFound {
			t.Fatalf("%s DELETE User A transaction expected 404, got %d", actor.name, rec.Code)
		}

		// Lists & Dashboard summary return 0 records / 0 VND for actor.
		rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions", actor.token, nil)
		var actorTxs transactionsResponse
		_ = json.NewDecoder(rec.Body).Decode(&actorTxs)
		if len(actorTxs.Transactions) != 0 {
			t.Fatalf("%s saw %d transactions from User A!", actor.name, len(actorTxs.Transactions))
		}

		rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/dashboard/summary?month=2026-12", actor.token, nil)
		var actorSum domain.DashboardSummary
		_ = json.NewDecoder(rec.Body).Decode(&actorSum)
		if actorSum.ConfirmedIncomeVND != 0 || actorSum.ConfirmedExpenseVND != 0 || actorSum.DraftCount != 0 {
			t.Fatalf("%s dashboard leaked User A totals: %+v", actor.name, actorSum)
		}
	}

	// 7. Draft confirmation (draft_ai -> confirmed) succeeds, while confirmed -> draft_ai fails (400).
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/transactions/"+txDraft.ID.String(), userAToken, map[string]any{
		"status":     "confirmed",
		"categoryId": nil,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 confirming draft_ai, got %d: %s", rec.Code, rec.Body.String())
	}
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/transactions/"+txIncome.ID.String(), userAToken, map[string]any{
		"status": "draft_ai",
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 reverting confirmed to draft_ai, got %d", rec.Code)
	}

	// 8. Delete category preserves transactions (categoryId cleared) & summary shows confirmed totals.
	if rec := doJSONRequest(t, router, http.MethodDelete, "/api/v1/categories/"+catA.ID.String(), userAToken, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 deleting category, got %d", rec.Code)
	}
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?categoryId=uncategorized", userAToken, nil)
	var uncatRes transactionsResponse
	_ = json.NewDecoder(rec.Body).Decode(&uncatRes)
	if len(uncatRes.Transactions) != 4 {
		t.Fatalf("expected all 4 transactions uncategorized after category deletion, got %d", len(uncatRes.Transactions))
	}

	// Dashboard summary now includes txDraft (since confirmed above): 15,000,000 income, 400,000 expense, 0 drafts.
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/dashboard/summary?month=2026-12", userAToken, nil)
	var sum domain.DashboardSummary
	_ = json.NewDecoder(rec.Body).Decode(&sum)
	if sum.ConfirmedIncomeVND != 15000000 || sum.ConfirmedExpenseVND != 400000 || sum.NetCashflowVND != 14600000 || sum.DraftCount != 0 {
		t.Fatalf("unexpected dashboard summary: %+v", sum)
	}
}

func TestLedgerUnavailableReturns503WhenUnconfigured(t *testing.T) {
	ctx := context.Background()
	authRepo := newMemoryAuthRepo()
	tm, _ := auth.NewTokenManager("test-secret-key-at-least-32-bytes!", time.Hour)
	authSvc := auth.NewService(authRepo, tm, &mockMailer{}, "https://billbox.example.com", auth.WithBcryptCost(bcrypt.MinCost))
	_ = authSvc.EnsureBootstrapAdmin(ctx, "admin@billbox.local", "Admin", "AdminPass123!")
	tok, _, _ := authSvc.Login(ctx, "admin@billbox.local", "AdminPass123!")

	router := NewRouter(config.Config{DBSchema: "billbox_test"}, Dependencies{
		Auth:   authSvc,
		Ledger: nil,
	})
	if rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/categories", tok, nil); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when ledger service is nil, got %d", rec.Code)
	}
}

func TestCounterpartyRuleHTTPFlowAndZeroPeek(t *testing.T) {
	router, adminToken, userAToken, userBToken := setupPhase2TestHarness(t)

	createCat := func(name string) domain.Category {
		rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/categories", userAToken, map[string]string{
			"name":  name,
			"type":  "expense",
			"color": "#C23C26",
		})
		if rec.Code != http.StatusCreated {
			t.Fatalf("create category %q failed: %d %s", name, rec.Code, rec.Body.String())
		}
		var out categoryResponse
		_ = json.NewDecoder(rec.Body).Decode(&out)
		return out.Category
	}

	billsCat := createCat("Hóa đơn & Nhà ở")
	shopCat := createCat("Mua sắm")

	// Create draft_ai transfer with full bank & account number.
	rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", userAToken, map[string]any{
		"type":                   "expense",
		"amountVnd":              3500000,
		"merchantOrCounterparty": "NGUYEN VAN A",
		"counterpartyBank":       "Techcombank",
		"counterpartyAccount":    "1903 6868 1234 56",
		"occurredAt":             "2026-12-10T09:00:00+07:00",
		"status":                 "draft_ai",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST draft transfer failed: %d %s", rec.Code, rec.Body.String())
	}
	var created transactionResponse
	_ = json.NewDecoder(rec.Body).Decode(&created)
	if created.Transaction.CounterpartyBank != "TCB" || created.Transaction.CounterpartyAccount != "19036868123456" {
		t.Fatalf("unexpected normalized bank/account: %+v", created.Transaction)
	}

	// Lookup before confirm -> null rule.
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/counterparty-rules/lookup?type=expense&bank=TCB&account=19036868123456", userAToken, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("lookup expected 200, got %d", rec.Code)
	}
	var lookupResp counterpartyRuleLookupResponse
	_ = json.NewDecoder(rec.Body).Decode(&lookupResp)
	if lookupResp.Rule != nil {
		t.Fatalf("expected nil rule before confirmation, got %+v", lookupResp.Rule)
	}

	// Confirm draft_ai -> teaches Option B rule (category + preferredMerchant).
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/transactions/"+created.Transaction.ID.String(), userAToken, map[string]any{
		"status":                 "confirmed",
		"categoryId":             billsCat.ID.String(),
		"merchantOrCounterparty": "Tiền phòng trọ",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("confirm failed: %d %s", rec.Code, rec.Body.String())
	}

	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/counterparty-rules/lookup?type=expense&bank=TCB&account=19036868123456", userAToken, nil)
	_ = json.NewDecoder(rec.Body).Decode(&lookupResp)
	if lookupResp.Rule == nil || lookupResp.Rule.CategoryID == nil || *lookupResp.Rule.CategoryID != billsCat.ID || lookupResp.Rule.PreferredMerchant != "Tiền phòng trọ" {
		t.Fatalf("expected Option B rule after confirm, got %+v", lookupResp.Rule)
	}

	// Search by full account number finds User A's transaction.
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?q=19036868123456", userAToken, nil)
	var searchResp transactionsResponse
	_ = json.NewDecoder(rec.Body).Decode(&searchResp)
	if len(searchResp.Transactions) != 1 || searchResp.Transactions[0].ID != created.Transaction.ID {
		t.Fatalf("expected account search match, got %+v", searchResp.Transactions)
	}

	// Create a sibling pending draft_ai for User A and one for User B sharing the same account number.
	recDraftA2 := doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", userAToken, map[string]any{
		"type":                   "expense",
		"amountVnd":              3600000,
		"merchantOrCounterparty": "NGUYEN VAN A",
		"counterpartyAccount":    "19036868123456",
		"occurredAt":             "2026-12-10T11:00:00+07:00",
		"status":                 "draft_ai",
	})
	if recDraftA2.Code != http.StatusCreated {
		t.Fatalf("POST sibling draft A failed: %d", recDraftA2.Code)
	}
	var siblingRespA transactionsResponse
	_ = json.NewDecoder(recDraftA2.Body).Decode(&siblingRespA)
	_ = siblingRespA
	recDraftB2 := doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", userBToken, map[string]any{
		"type":                   "expense",
		"amountVnd":              3600000,
		"merchantOrCounterparty": "NGUYEN VAN A",
		"counterpartyBank":       "TCB",
		"counterpartyAccount":    "19036868123456",
		"occurredAt":             "2026-12-10T11:05:00+07:00",
		"status":                 "draft_ai",
	})
	if recDraftB2.Code != http.StatusCreated {
		t.Fatalf("POST sibling draft B failed: %d", recDraftB2.Code)
	}

	// Edit confirmed tx -> latest edit overrides learned rule AND auto-syncs User A's sibling draft_ai.
	rec = doJSONRequest(t, router, http.MethodPatch, "/api/v1/transactions/"+created.Transaction.ID.String(), userAToken, map[string]any{
		"categoryId":             shopCat.ID.String(),
		"merchantOrCounterparty": "Tiền cọc nội thất",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("edit confirmed tx failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/counterparty-rules/lookup?type=expense&account=19036868123456", userAToken, nil)
	_ = json.NewDecoder(rec.Body).Decode(&lookupResp)
	if lookupResp.Rule == nil || lookupResp.Rule.CategoryID == nil || *lookupResp.Rule.CategoryID != shopCat.ID || lookupResp.Rule.PreferredMerchant != "Tiền cọc nội thất" {
		t.Fatalf("expected latest edit to win on lookup, got %+v", lookupResp.Rule)
	}
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?status=draft_ai", userAToken, nil)
	var syncedDraftsA transactionsResponse
	_ = json.NewDecoder(rec.Body).Decode(&syncedDraftsA)
	if len(syncedDraftsA.Transactions) != 1 ||
		syncedDraftsA.Transactions[0].CategoryID == nil ||
		*syncedDraftsA.Transactions[0].CategoryID != shopCat.ID ||
		syncedDraftsA.Transactions[0].MerchantOrCounterparty != "Tiền cọc nội thất" ||
		syncedDraftsA.Transactions[0].CounterpartyBank != "TCB" ||
		syncedDraftsA.Transactions[0].SuggestionSource != domain.SuggestionSourceAccountMemory {
		t.Fatalf("expected sibling draft_ai synced for User A, got %+v", syncedDraftsA.Transactions)
	}
	rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?status=draft_ai", userBToken, nil)
	var draftsB transactionsResponse
	_ = json.NewDecoder(rec.Body).Decode(&draftsB)
	if len(draftsB.Transactions) != 1 || draftsB.Transactions[0].MerchantOrCounterparty != "NGUYEN VAN A" || draftsB.Transactions[0].CategoryID != nil {
		t.Fatalf("User B draft_ai should remain completely isolated, got %+v", draftsB.Transactions)
	}

	// Zero-Peek cross-tenant checks for User B and Admin.
	for _, actor := range []struct {
		name  string
		token string
	}{
		{"userB", userBToken},
		{"admin", adminToken},
	} {
		rec := doJSONRequest(t, router, http.MethodGet, "/api/v1/counterparty-rules/lookup?type=expense&bank=TCB&account=19036868123456", actor.token, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s lookup expected 200, got %d", actor.name, rec.Code)
		}
		var actorLookup counterpartyRuleLookupResponse
		_ = json.NewDecoder(rec.Body).Decode(&actorLookup)
		if actorLookup.Rule != nil {
			t.Fatalf("%s leaked User A counterparty rule: %+v", actor.name, actorLookup.Rule)
		}

		rec = doJSONRequest(t, router, http.MethodGet, "/api/v1/transactions?q=19036868123456", actor.token, nil)
		var actorSearch transactionsResponse
		_ = json.NewDecoder(rec.Body).Decode(&actorSearch)
		wantLen := 0
		if actor.name == "userB" {
			wantLen = 1 // User B's own un-synced draft_ai only
		}
		if len(actorSearch.Transactions) != wantLen {
			t.Fatalf("%s account search leaked User A tx: want=%d got=%d (%+v)", actor.name, wantLen, len(actorSearch.Transactions), actorSearch.Transactions)
		}
	}
}

func (r *memoryLedgerRepo) ListTransactionSuggestions(ctx context.Context, userID domain.UserID, typ domain.TransactionType, prefix string) ([]domain.TransactionSuggestion, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []domain.TransactionSuggestion{}
	for _, tx := range r.transactions {
		if tx.UserID == userID && tx.Type == typ && strings.HasPrefix(tx.MerchantOrCounterparty, prefix) {
			out = append(out, domain.TransactionSuggestion{Type: typ, MerchantOrCounterparty: tx.MerchantOrCounterparty, AmountVND: tx.AmountVND, Pinned: r.pins[tx.ID]})
		}
	}
	return out, nil
}

func (r *memoryLedgerRepo) SetTransactionPin(ctx context.Context, userID domain.UserID, typ domain.TransactionType, merchant string, pinned bool) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, tx := range r.transactions {
		if tx.UserID == userID && tx.Type == typ && tx.MerchantOrCounterparty == merchant {
			r.pins[tx.ID] = pinned
			return nil
		}
	}
	return domain.ErrNotFound
}

func TestTransactionSuggestionsHTTP(t *testing.T) {
	router, admin, owner, other := setupPhase2TestHarness(t)
	const path = "/api/v1/transaction-suggestions"
	const get = path + "?type=expense"
	if rec := doJSONRequest(t, router, http.MethodGet, get, "", nil); rec.Code != 401 {
		t.Fatalf("unauthenticated status %d", rec.Code)
	}
	for _, suffix := range []string{"", "?type=invalid", "?type=income&q=" + strings.Repeat("a", 161)} {
		if rec := doJSONRequest(t, router, http.MethodGet, path+suffix, owner, nil); rec.Code != 400 {
			t.Fatalf("bad filter status %d", rec.Code)
		}
	}
	body := map[string]any{"type": "expense", "merchantOrCounterparty": "Xăng xe"}
	if rec := doJSONRequest(t, router, http.MethodPatch, path, owner, body); rec.Code != 400 {
		t.Fatalf("missing pinned status %d", rec.Code)
	}
	tx := map[string]any{"type": "expense", "merchantOrCounterparty": "Xăng xe", "amountVnd": 50000, "note": "private", "occurredAt": "2026-12-13T09:00:00Z"}
	if rec := doJSONRequest(t, router, http.MethodPost, "/api/v1/transactions", owner, tx); rec.Code != 201 {
		t.Fatalf("create failed: %d %s", rec.Code, rec.Body.String())
	}
	body["pinned"] = true
	for _, token := range []string{other, admin} {
		if rec := doJSONRequest(t, router, http.MethodPatch, path, token, body); rec.Code != 404 {
			t.Fatalf("foreign pin status %d", rec.Code)
		}
		if rec := doJSONRequest(t, router, http.MethodGet, get, token, nil); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"suggestions":[]}` {
			t.Fatalf("foreign suggestions %d %s", rec.Code, rec.Body.String())
		}
	}
	for _, pinned := range []bool{true, false} {
		body["pinned"] = pinned
		if rec := doJSONRequest(t, router, http.MethodPatch, path, owner, body); rec.Code != 204 {
			t.Fatalf("pin failed: %d %s", rec.Code, rec.Body.String())
		}
		rec := doJSONRequest(t, router, http.MethodGet, get+"&q=X", owner, nil)
		var payload struct {
			Suggestions []domain.TransactionSuggestion `json:"suggestions"`
		}
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &payload) != nil || len(payload.Suggestions) != 1 || payload.Suggestions[0].Pinned != pinned ||
			!strings.Contains(rec.Body.String(), `"categoryId":null`) || strings.Contains(rec.Body.String(), "private") {
			t.Fatalf("unexpected status or response: %d %s", rec.Code, rec.Body.String())
		}
	}
}

func TestManualReceiptMultipartWrites(t *testing.T) {
	router, _, owner, other := setupPhase2TestHarness(t)
	send := func(method, path, token, payload string, images int, want int) domain.Transaction {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		if err := form.WriteField("transaction", payload); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < images; i++ {
			page, err := form.CreateFormFile("file", "page.webp")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := page.Write(sampleWebPFixture()); err != nil {
				t.Fatal(err)
			}
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, path, &body)
		req.Header.Set("Content-Type", form.FormDataContentType())
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s: got %d want %d: %s", method, rec.Code, want, rec.Body.String())
		}
		var result transactionResponse
		if want < 300 {
			if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result.Transaction
	}
	path := "/api/v1/transactions"
	entry := send("POST", path, owner, `{"type":"expense","amountVnd":100000,"occurredAt":"2026-12-16T01:00:00Z"}`, 2, 201)
	if len(entry.AttachmentIDs) != 2 {
		t.Fatal("missing manual images")
	}
	path += "/" + entry.ID.String()
	send("PATCH", path, other, "{}", 1, 404)
	send("PATCH", path, owner, `{"splitCount":3,"receiptTotalVnd":100000,"amountVnd":33333}`, 1, 400)
	send("PATCH", path, owner, `{"attachmentId":"spoof"}`, 1, 400)
	entry = send("PATCH", path, owner, `{"splitCount":3,"receiptTotalVnd":100000}`, 3, 200)
	if len(entry.AttachmentIDs) != 5 || entry.AmountVND != 33334 {
		t.Fatalf("unexpected shared expense %+v", entry)
	}
	send("PATCH", path, owner, "{}", 1, 400)
}
