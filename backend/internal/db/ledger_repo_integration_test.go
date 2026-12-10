package db_test

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/auth"
	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/db"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

func TestLedgerRepoPostgreSQLIntegration(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if dsn == "" {
		t.Skip("skipping DB integration test: DATABASE_URL is empty")
	}

	schema := strings.TrimSpace(os.Getenv("DB_SCHEMA"))
	if schema == "" {
		schema = "billbox_test"
	}
	if schema == "billbox_prod" {
		t.Fatalf("refusing to execute integration test against DB_SCHEMA=billbox_prod")
	}

	cfg := config.Config{
		DatabaseURL:      dsn,
		DBSchema:         schema,
		DBSimpleProtocol: true,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	store, err := db.Open(ctx, cfg)
	if err != nil {
		t.Fatalf("db.Open(%s): %v", schema, err)
	}
	defer store.Close()

	authRepo := db.NewAuthRepo(store)
	ledgerRepo := db.NewLedgerRepo(store)
	svc := ledger.NewService(ledgerRepo)

	suffix := uuid.NewString()[:8]
	emailA := "ledger-a-" + suffix + "@example.com"
	emailB := "ledger-b-" + suffix + "@example.com"
	pwHash, _ := auth.HashPasswordWithCost("LedgerPass123!", bcrypt.MinCost)

	t.Cleanup(func() {
		cleanCtx, cleanCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cleanCancel()
		_, _ = store.Pool.Exec(cleanCtx, `DELETE FROM users WHERE LOWER(email) IN ($1, $2)`, emailA, emailB)
	})

	userA, err := authRepo.CreateUserWithDefaultCategories(ctx, uuid.New(), emailA, "User A", pwHash, domain.RoleMember, domain.DefaultCategories())
	if err != nil {
		t.Fatalf("create userA: %v", err)
	}
	userB, err := authRepo.CreateUserWithDefaultCategories(ctx, uuid.New(), emailB, "User B", pwHash, domain.RoleMember, domain.DefaultCategories())
	if err != nil {
		t.Fatalf("create userB: %v", err)
	}

	// 1. Custom category CRUD + duplicate check.
	catA, err := svc.CreateCategory(ctx, userA.ID, ledger.CreateCategoryInput{
		Name:  "Thú cưng",
		Type:  domain.TransactionTypeExpense,
		Icon:  "heart",
		Color: "#C23C26",
	})
	if err != nil {
		t.Fatalf("CreateCategory: %v", err)
	}
	if _, err := svc.CreateCategory(ctx, userA.ID, ledger.CreateCategoryInput{
		Name: "thú cưng",
		Type: domain.TransactionTypeExpense,
	}); !errors.Is(err, domain.ErrCategoryNameExists) {
		t.Fatalf("expected ErrCategoryNameExists, got %v", err)
	}

	// 2. Cross-tenant category isolation.
	if _, err := svc.CreateTransaction(ctx, userB.ID, ledger.CreateTransactionInput{
		Type:       domain.TransactionTypeExpense,
		AmountVND:  95000,
		CategoryID: &catA.ID,
		OccurredAt: time.Now().UTC(),
	}); !errors.Is(err, domain.ErrCategoryNotFound) {
		t.Fatalf("expected ErrCategoryNotFound when userB references userA category, got %v", err)
	}

	// 3. Create 3 transactions for User A for keyset pagination & search, plus 1 draft_ai.
	baseTime := time.Date(2026, 12, 10, 8, 0, 0, 0, time.UTC)
	tx1, err := svc.CreateTransaction(ctx, userA.ID, ledger.CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              65000,
		CategoryID:             &catA.ID,
		MerchantOrCounterparty: "Highlands Coffee",
		Note:                   "Cà phê sáng",
		OccurredAt:             baseTime.Add(3 * time.Minute),
		Status:                 domain.TransactionStatusConfirmed,
	})
	if err != nil {
		t.Fatalf("create tx1: %v", err)
	}
	tx2, err := svc.CreateTransaction(ctx, userA.ID, ledger.CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              140000,
		CategoryID:             &catA.ID,
		MerchantOrCounterparty: "Pet Mart",
		Note:                   "Hạt cho Bi",
		OccurredAt:             baseTime.Add(2 * time.Minute),
		Status:                 domain.TransactionStatusConfirmed,
	})
	if err != nil {
		t.Fatalf("create tx2: %v", err)
	}
	tx3, err := svc.CreateTransaction(ctx, userA.ID, ledger.CreateTransactionInput{
		Type:                   domain.TransactionTypeIncome,
		AmountVND:              20000000,
		MerchantOrCounterparty: "Công ty ABC",
		Note:                   "Lương tháng 12",
		OccurredAt:             baseTime.Add(1 * time.Minute),
		Status:                 domain.TransactionStatusConfirmed,
	})
	if err != nil {
		t.Fatalf("create tx3: %v", err)
	}
	_, err = svc.CreateTransaction(ctx, userA.ID, ledger.CreateTransactionInput{
		Type:                   domain.TransactionTypeExpense,
		AmountVND:              320000,
		MerchantOrCounterparty: "Draft AI Receipt",
		OccurredAt:             baseTime,
		Status:                 domain.TransactionStatusDraftAI,
	})
	if err != nil {
		t.Fatalf("create draft tx: %v", err)
	}

	// Keyset pagination page 1 (limit=2) -> page 2 -> no duplicates.
	page1, err := svc.ListTransactions(ctx, userA.ID, ledger.TransactionFilter{Limit: 2})
	if err != nil || len(page1.Transactions) != 2 || page1.NextCursor == "" {
		t.Fatalf("unexpected page1: len=%d cursor=%q err=%v", len(page1.Transactions), page1.NextCursor, err)
	}
	if page1.Transactions[0].ID != tx1.ID || page1.Transactions[1].ID != tx2.ID {
		t.Fatalf("unexpected page1 order")
	}
	cur, err := ledger.DecodeCursor(page1.NextCursor)
	if err != nil {
		t.Fatalf("DecodeCursor: %v", err)
	}
	page2, err := svc.ListTransactions(ctx, userA.ID, ledger.TransactionFilter{Limit: 2, Cursor: &cur})
	if err != nil || len(page2.Transactions) != 2 || page2.NextCursor != "" {
		t.Fatalf("unexpected page2: len=%d cursor=%q err=%v", len(page2.Transactions), page2.NextCursor, err)
	}
	if page2.Transactions[0].ID != tx3.ID {
		t.Fatalf("expected tx3 first on page2")
	}

	// Cross-tenant GET/UPDATE/DELETE must return ErrNotFound.
	if _, err := ledgerRepo.GetTransaction(ctx, userB.ID, tx1.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant GetTransaction, got %v", err)
	}
	if err := svc.DeleteTransaction(ctx, userB.ID, tx1.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for cross-tenant DeleteTransaction, got %v", err)
	}

	// Delete category keeps linked transactions with CategoryID == nil -> shows as "Chưa phân loại".
	if err := svc.DeleteCategory(ctx, userA.ID, catA.ID); err != nil {
		t.Fatalf("DeleteCategory: %v", err)
	}
	afterCatDelete, err := ledgerRepo.GetTransaction(ctx, userA.ID, tx1.ID)
	if err != nil || afterCatDelete.CategoryID != nil {
		t.Fatalf("expected tx1 CategoryID=nil after category delete, got %+v err=%v", afterCatDelete.CategoryID, err)
	}

	// Dashboard summary excludes draft_ai from confirmed KPIs and reflects uncategorized expenses.
	summary, err := svc.GetDashboardSummary(ctx, userA.ID, "2026-12")
	if err != nil {
		t.Fatalf("GetDashboardSummary: %v", err)
	}
	if summary.ConfirmedIncomeVND != 20000000 || summary.ConfirmedExpenseVND != 205000 || summary.NetCashflowVND != 19795000 {
		t.Fatalf("unexpected confirmed summary: %+v", summary)
	}
	if summary.DraftCount != 1 || summary.DraftTotalVND != 320000 {
		t.Fatalf("unexpected draft summary: %+v", summary)
	}
	if len(summary.ExpenseByCategory) != 1 || summary.ExpenseByCategory[0].CategoryName != "Chưa phân loại" || summary.ExpenseByCategory[0].TotalVND != 205000 {
		t.Fatalf("expected uncategorized spend summary 205000, got %+v", summary.ExpenseByCategory)
	}
}
