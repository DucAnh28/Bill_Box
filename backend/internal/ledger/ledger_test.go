package ledger

import (
	"context"
	"errors"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
)

type stubLedgerRepo struct {
	mu           sync.Mutex
	categories   map[uuid.UUID]domain.Category
	transactions map[uuid.UUID]domain.Transaction
	rules        []domain.CounterpartyRule
}

func newStubLedgerRepo() *stubLedgerRepo {
	return &stubLedgerRepo{
		categories:   make(map[uuid.UUID]domain.Category),
		transactions: make(map[uuid.UUID]domain.Transaction),
		rules:        make([]domain.CounterpartyRule, 0),
	}
}

func (r *stubLedgerRepo) ListCategories(_ context.Context, userID domain.UserID, txType *domain.TransactionType) ([]domain.Category, error) {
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
	return out, nil
}

func (r *stubLedgerRepo) GetCategory(_ context.Context, userID domain.UserID, categoryID uuid.UUID) (domain.Category, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	c, ok := r.categories[categoryID]
	if !ok || c.UserID != userID {
		return domain.Category{}, domain.ErrNotFound
	}
	return c, nil
}

func (r *stubLedgerRepo) CreateCategory(_ context.Context, userID domain.UserID, input CreateCategoryInput) (domain.Category, error) {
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

func (r *stubLedgerRepo) UpdateCategory(_ context.Context, userID domain.UserID, categoryID uuid.UUID, input UpdateCategoryInput) (domain.Category, error) {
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

func (r *stubLedgerRepo) DeleteCategory(_ context.Context, userID domain.UserID, categoryID uuid.UUID) error {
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

func (r *stubLedgerRepo) ListTransactions(_ context.Context, userID domain.UserID, filter TransactionFilter) ([]domain.Transaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.Transaction, 0)
	for _, tx := range r.transactions {
		if tx.UserID != userID {
			continue
		}
		out = append(out, tx)
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].OccurredAt.Equal(out[j].OccurredAt) {
			return out[i].OccurredAt.After(out[j].OccurredAt)
		}
		return out[i].ID.String() > out[j].ID.String()
	})
	return out, nil
}

func (r *stubLedgerRepo) GetTransaction(_ context.Context, userID domain.UserID, txID uuid.UUID) (domain.Transaction, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	tx, ok := r.transactions[txID]
	if !ok || tx.UserID != userID {
		return domain.Transaction{}, domain.ErrNotFound
	}
	return tx, nil
}

func (r *stubLedgerRepo) CreateTransaction(_ context.Context, userID domain.UserID, input CreateTransactionInput) (domain.Transaction, error) {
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
	r.transactions[tx.ID] = tx
	return tx, nil
}

func (r *stubLedgerRepo) UpdateTransaction(_ context.Context, userID domain.UserID, txID uuid.UUID, input UpdateTransactionInput) (domain.Transaction, error) {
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
	tx.UpdatedAt = time.Now().UTC()
	r.transactions[txID] = tx
	return tx, nil
}

func (r *stubLedgerRepo) UpsertCounterpartyRule(_ context.Context, userID domain.UserID, rule domain.CounterpartyRule) error {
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

func (r *stubLedgerRepo) FindCounterpartyRule(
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

func (r *stubLedgerRepo) SyncDraftsForCounterpartyRule(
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

func (r *stubLedgerRepo) DeleteTransaction(_ context.Context, userID domain.UserID, txID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	tx, ok := r.transactions[txID]
	if !ok || tx.UserID != userID {
		return domain.ErrNotFound
	}
	delete(r.transactions, txID)
	return nil
}

func (r *stubLedgerRepo) SumConfirmedByMonth(_ context.Context, userID domain.UserID, startUTC, endUTC time.Time) ([]MonthlyBucketTotal, error) {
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
		m := tx.OccurredAt.In(vietnamTZ).Format("2006-01")
		acc[key{month: m, typ: tx.Type}] += tx.AmountVND
	}
	out := make([]MonthlyBucketTotal, 0, len(acc))
	for k, total := range acc {
		out = append(out, MonthlyBucketTotal{Month: k.month, Type: k.typ, TotalVND: total})
	}
	return out, nil
}

func (r *stubLedgerRepo) SummarizeDrafts(_ context.Context, userID domain.UserID) (DraftAggregate, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var agg DraftAggregate
	for _, tx := range r.transactions {
		if tx.UserID == userID && tx.Status == domain.TransactionStatusDraftAI {
			agg.Count++
			agg.TotalVND += tx.AmountVND
		}
	}
	return agg, nil
}

func (r *stubLedgerRepo) SumConfirmedExpensesByCategory(_ context.Context, userID domain.UserID, startUTC, endUTC time.Time) ([]domain.CategorySpendSummary, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	totals := make(map[string]int64)
	catByKey := make(map[string]*domain.Category)
	for _, tx := range r.transactions {
		if tx.UserID != userID || tx.Status != domain.TransactionStatusConfirmed || tx.Type != domain.TransactionTypeExpense {
			continue
		}
		if tx.OccurredAt.Before(startUTC) || !tx.OccurredAt.Before(endUTC) {
			continue
		}
		k := "uncategorized"
		if tx.CategoryID != nil {
			k = tx.CategoryID.String()
			if c, ok := r.categories[*tx.CategoryID]; ok {
				catCopy := c
				catByKey[k] = &catCopy
			}
		}
		totals[k] += tx.AmountVND
	}
	out := make([]domain.CategorySpendSummary, 0, len(totals))
	for k, total := range totals {
		summary := domain.CategorySpendSummary{
			CategoryName: "Chưa phân loại",
			Color:        "#8E7CA0",
			TotalVND:     total,
		}
		if c := catByKey[k]; c != nil {
			idCopy := c.ID
			summary.CategoryID = &idCopy
			summary.CategoryName = c.Name
			summary.Color = c.Color
		}
		out = append(out, summary)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TotalVND > out[j].TotalVND })
	return out, nil
}

func TestCursorRoundTripAndValidation(t *testing.T) {
	id := uuid.New()
	ts := time.Date(2026, 12, 10, 9, 15, 0, 123000000, time.UTC)

	encoded := EncodeCursor(ts, id)
	decoded, err := DecodeCursor(encoded)
	if err != nil {
		t.Fatalf("DecodeCursor error: %v", err)
	}
	if !decoded.OccurredAt.Equal(ts) || decoded.ID != id {
		t.Fatalf("cursor mismatch: got (%v, %v), want (%v, %v)", decoded.OccurredAt, decoded.ID, ts, id)
	}

	for _, bad := range []string{"", "not-base64!!!", "b25seW9uZQ", "abc|" + id.String(), "123|not-a-uuid"} {
		if _, err := DecodeCursor(bad); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("expected ErrInvalidInput for cursor %q, got %v", bad, err)
		}
	}
}

func TestServiceValidationAndCrossTenantCategoryOwnership(t *testing.T) {
	ctx := context.Background()
	repo := newStubLedgerRepo()
	now := time.Date(2026, 12, 10, 11, 0, 0, 0, time.UTC)
	svc := NewService(repo, WithClock(func() time.Time { return now }))

	userA := uuid.New()
	userB := uuid.New()

	if _, err := svc.CreateCategory(ctx, userA, CreateCategoryInput{Name: "   ", Type: domain.TransactionTypeExpense}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("expected invalid blank category name, got %v", err)
	}
	if _, err := svc.CreateCategory(ctx, userA, CreateCategoryInput{Name: "Cafe", Type: domain.TransactionTypeExpense, Color: "red"}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("expected invalid color error, got %v", err)
	}

	catA, err := svc.CreateCategory(ctx, userA, CreateCategoryInput{Name: "Ăn uống", Type: domain.TransactionTypeExpense, Icon: "utensils", Color: "#e06d53"})
	if err != nil {
		t.Fatalf("CreateCategory error: %v", err)
	}
	if catA.Color != "#E06D53" {
		t.Fatalf("expected normalized uppercase hex color, got %q", catA.Color)
	}

	// AmountVND <= 0 rejected.
	if _, err := svc.CreateTransaction(ctx, userA, CreateTransactionInput{
		Type:       domain.TransactionTypeExpense,
		AmountVND:  0,
		OccurredAt: now,
	}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for zero amount, got %v", err)
	}

	// Cross-tenant category attachment must be rejected.
	if _, err := svc.CreateTransaction(ctx, userB, CreateTransactionInput{
		Type:       domain.TransactionTypeExpense,
		AmountVND:  45000,
		CategoryID: &catA.ID,
		OccurredAt: now,
	}); !errors.Is(err, domain.ErrCategoryNotFound) {
		t.Fatalf("expected ErrCategoryNotFound when userB attaches userA category, got %v", err)
	}

	// Disallow reverting confirmed -> draft_ai.
	txA, err := svc.CreateTransaction(ctx, userA, CreateTransactionInput{
		Type:       domain.TransactionTypeExpense,
		AmountVND:  65000,
		CategoryID: &catA.ID,
		OccurredAt: now,
		Status:     domain.TransactionStatusConfirmed,
	})
	if err != nil {
		t.Fatalf("CreateTransaction error: %v", err)
	}
	draft := domain.TransactionStatusDraftAI
	if _, err := svc.UpdateTransaction(ctx, userA, txA.ID, UpdateTransactionInput{Status: &draft}); !errors.Is(err, domain.ErrInvalidStatusTransition) {
		t.Fatalf("expected ErrInvalidStatusTransition on confirmed->draft_ai, got %v", err)
	}
}

func TestDashboardSummaryVietnamTZAndConfirmedSeparation(t *testing.T) {
	ctx := context.Background()
	repo := newStubLedgerRepo()
	// 2026-12-01 00:30 UTC+7 == 2026-11-30 17:30 UTC (must count in 2026-12 in Vietnam timezone!)
	boundaryDecVN := time.Date(2026, 11, 30, 17, 30, 0, 0, time.UTC)
	fixedNow := time.Date(2026, 12, 10, 4, 0, 0, 0, time.UTC)
	svc := NewService(repo, WithClock(func() time.Time { return fixedNow }))

	userA := uuid.New()
	userB := uuid.New()

	catFood, _ := svc.CreateCategory(ctx, userA, CreateCategoryInput{Name: "Ăn uống", Type: domain.TransactionTypeExpense, Color: "#E06D53"})
	_, _ = svc.CreateTransaction(ctx, userA, CreateTransactionInput{Type: domain.TransactionTypeIncome, AmountVND: 15000000, OccurredAt: boundaryDecVN, Status: domain.TransactionStatusConfirmed})
	_, _ = svc.CreateTransaction(ctx, userA, CreateTransactionInput{Type: domain.TransactionTypeExpense, AmountVND: 65000, CategoryID: &catFood.ID, OccurredAt: boundaryDecVN, Status: domain.TransactionStatusConfirmed})
	// Draft AI must NOT be included in confirmed KPIs or 6-month chart!
	_, _ = svc.CreateTransaction(ctx, userA, CreateTransactionInput{Type: domain.TransactionTypeExpense, AmountVND: 999000, OccurredAt: fixedNow, Status: domain.TransactionStatusDraftAI})
	// User B's transaction must never appear in User A's summary.
	_, _ = svc.CreateTransaction(ctx, userB, CreateTransactionInput{Type: domain.TransactionTypeExpense, AmountVND: 5000000, OccurredAt: fixedNow, Status: domain.TransactionStatusConfirmed})

	summary, err := svc.GetDashboardSummary(ctx, userA, "2026-12")
	if err != nil {
		t.Fatalf("GetDashboardSummary error: %v", err)
	}
	if summary.Month != "2026-12" {
		t.Fatalf("expected month 2026-12, got %q", summary.Month)
	}
	if summary.ConfirmedIncomeVND != 15000000 || summary.ConfirmedExpenseVND != 65000 || summary.NetCashflowVND != 14935000 {
		t.Fatalf("unexpected confirmed KPIs: %+v", summary)
	}
	if summary.DraftCount != 1 || summary.DraftTotalVND != 999000 {
		t.Fatalf("unexpected draft totals: %+v", summary)
	}
	if len(summary.Cashflow6M) != 6 || summary.Cashflow6M[0].Month != "2026-07" || summary.Cashflow6M[5].Month != "2026-12" {
		t.Fatalf("expected zero-filled 6-month series 2026-07..2026-12, got %+v", summary.Cashflow6M)
	}
	if len(summary.ExpenseByCategory) != 1 || summary.ExpenseByCategory[0].CategoryName != "Ăn uống" || summary.ExpenseByCategory[0].TotalVND != 65000 {
		t.Fatalf("unexpected category spend breakdown: %+v", summary.ExpenseByCategory)
	}
}

func TestCounterpartyMemoryAutoLearnAndRecencyOverride(t *testing.T) {
	ctx := context.Background()
	repo := newStubLedgerRepo()
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	svc := NewService(repo, WithClock(func() time.Time { return now }))

	userA := uuid.New()
	userB := uuid.New()

	billsCat, _ := svc.CreateCategory(ctx, userA, CreateCategoryInput{Name: "Hóa đơn & Nhà ở", Type: domain.TransactionTypeExpense, Color: "#C23C26"})
	shopCat, _ := svc.CreateCategory(ctx, userA, CreateCategoryInput{Name: "Mua sắm", Type: domain.TransactionTypeExpense, Color: "#8F4300"})

	// Draft AI must NOT teach counterparty memory before confirmation.
	draftTx, err := svc.CreateTransaction(ctx, userA, CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              3500000,
		MerchantOrCounterparty: "NGUYEN VAN A",
		CounterpartyBank:       "Techcombank",
		CounterpartyAccount:    "1903 6868 1234 56",
		OccurredAt:             now,
		Status:                 domain.TransactionStatusDraftAI,
	})
	if err != nil {
		t.Fatalf("CreateTransaction draft failed: %v", err)
	}
	if draftTx.CounterpartyBank != "TCB" || draftTx.CounterpartyAccount != "19036868123456" {
		t.Fatalf("expected normalized bank/account on draft, got bank=%q acct=%q", draftTx.CounterpartyBank, draftTx.CounterpartyAccount)
	}
	if rule, err := svc.LookupCounterpartyRule(ctx, userA, domain.TransactionTypeExpense, "TCB", "19036868123456"); err != nil || rule != nil {
		t.Fatalf("expected no learned rule from draft_ai, got rule=%+v err=%v", rule, err)
	}

	// Confirming draft_ai learns both category and friendly merchant name.
	confirmed := domain.TransactionStatusConfirmed
	friendlyRent := "Tiền phòng trọ"
	if _, err := svc.UpdateTransaction(ctx, userA, draftTx.ID, UpdateTransactionInput{
		Status:                 &confirmed,
		CategoryIDSet:          true,
		CategoryID:             &billsCat.ID,
		MerchantOrCounterparty: &friendlyRent,
	}); err != nil {
		t.Fatalf("UpdateTransaction confirm failed: %v", err)
	}

	learned, err := svc.LookupCounterpartyRule(ctx, userA, domain.TransactionTypeExpense, "TCB", "19036868123456")
	if err != nil || learned == nil {
		t.Fatalf("expected learned rule after confirm, got rule=%+v err=%v", learned, err)
	}
	if learned.CategoryID == nil || *learned.CategoryID != billsCat.ID || learned.PreferredMerchant != "Tiền phòng trọ" || learned.HitCount != 1 {
		t.Fatalf("unexpected learned rule: %+v", learned)
	}

	// User edits confirmed tx later -> most recent edit MUST win cleanly AND auto-sync sibling drafts.
	siblingDraftA, err := svc.CreateTransaction(ctx, userA, CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              4100000,
		MerchantOrCounterparty: "NGUYEN VAN A",
		CounterpartyBank:       "",
		CounterpartyAccount:    "19036868123456",
		OccurredAt:             now.Add(time.Hour),
		Status:                 domain.TransactionStatusDraftAI,
	})
	if err != nil {
		t.Fatalf("CreateTransaction siblingDraftA: %v", err)
	}
	siblingDraftB, err := svc.CreateTransaction(ctx, userB, CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              4100000,
		MerchantOrCounterparty: "NGUYEN VAN A",
		CounterpartyBank:       "TCB",
		CounterpartyAccount:    "19036868123456",
		OccurredAt:             now.Add(time.Hour),
		Status:                 domain.TransactionStatusDraftAI,
	})
	if err != nil {
		t.Fatalf("CreateTransaction siblingDraftB: %v", err)
	}
	olderConfirmedA, err := svc.CreateTransaction(ctx, userA, CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              3200000,
		CategoryID:             &billsCat.ID,
		MerchantOrCounterparty: "Tiền phòng tháng cũ",
		CounterpartyBank:       "TCB",
		CounterpartyAccount:    "19036868123456",
		OccurredAt:             now.Add(-30 * 24 * time.Hour),
		Status:                 domain.TransactionStatusConfirmed,
	})
	if err != nil {
		t.Fatalf("CreateTransaction olderConfirmedA: %v", err)
	}

	updatedMerchant := "Tiền cọc đồ nội thất"
	if _, err := svc.UpdateTransaction(ctx, userA, draftTx.ID, UpdateTransactionInput{
		CategoryIDSet:          true,
		CategoryID:             &shopCat.ID,
		MerchantOrCounterparty: &updatedMerchant,
	}); err != nil {
		t.Fatalf("UpdateTransaction edit failed: %v", err)
	}

	latest, err := svc.LookupCounterpartyRule(ctx, userA, domain.TransactionTypeExpense, "", "19036868123456")
	if err != nil || latest == nil {
		t.Fatalf("expected updated rule after edit, got %+v err=%v", latest, err)
	}
	if latest.CategoryID == nil || *latest.CategoryID != shopCat.ID || latest.PreferredMerchant != "Tiền cọc đồ nội thất" {
		t.Fatalf("expected latest edit to override rule, got %+v", latest)
	}

	// Sibling draft_ai owned by User A is auto-synced cleanly; older confirmed tx and User B's draft stay untouched.
	gotDraftA, _ := repo.GetTransaction(ctx, userA, siblingDraftA.ID)
	if gotDraftA.CategoryID == nil || *gotDraftA.CategoryID != shopCat.ID ||
		gotDraftA.MerchantOrCounterparty != "Tiền cọc đồ nội thất" ||
		gotDraftA.CounterpartyBank != "TCB" ||
		gotDraftA.SuggestionSource != domain.SuggestionSourceAccountMemory {
		t.Fatalf("expected sibling draft_ai auto-synced for User A, got %+v", gotDraftA)
	}
	gotOlderConfirmedA, _ := repo.GetTransaction(ctx, userA, olderConfirmedA.ID)
	if gotOlderConfirmedA.MerchantOrCounterparty != "Tiền phòng tháng cũ" || gotOlderConfirmedA.CategoryID == nil || *gotOlderConfirmedA.CategoryID != billsCat.ID {
		t.Fatalf("confirmed transaction must never be rewritten by draft auto-sync, got %+v", gotOlderConfirmedA)
	}
	gotDraftB, _ := repo.GetTransaction(ctx, userB, siblingDraftB.ID)
	if gotDraftB.MerchantOrCounterparty != "NGUYEN VAN A" || gotDraftB.CategoryID != nil || gotDraftB.SuggestionSource != "" {
		t.Fatalf("User B draft_ai leaked User A auto-sync: %+v", gotDraftB)
	}

	// Cross-tenant isolation: User B gets nil for User A's account.
	if leaked, err := svc.LookupCounterpartyRule(ctx, userB, domain.TransactionTypeExpense, "TCB", "19036868123456"); err != nil || leaked != nil {
		t.Fatalf("expected nil rule for cross-tenant User B, got %+v err=%v", leaked, err)
	}

	// Over-length counterpartyAccount is rejected with ErrInvalidInput.
	if _, err := svc.CreateTransaction(ctx, userA, CreateTransactionInput{
		Type:                domain.TransactionTypeExpense,
		AmountVND:           10000,
		CounterpartyAccount: strings.Repeat("9", domain.MaxCounterpartyAccountRunes+1),
		OccurredAt:          now,
		Status:              domain.TransactionStatusConfirmed,
	}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for overlong account, got %v", err)
	}
}

func (r *stubLedgerRepo) ListTransactionSuggestions(context.Context, domain.UserID, domain.TransactionType, string) ([]domain.TransactionSuggestion, error) {
	return []domain.TransactionSuggestion{}, nil
}

func (r *stubLedgerRepo) SetTransactionPin(context.Context, domain.UserID, domain.TransactionType, string, bool) error {
	return domain.ErrNotFound
}
