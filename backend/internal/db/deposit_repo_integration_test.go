package db_test

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/DucAnh28/Bill_Box/backend/internal/config"
	"github.com/DucAnh28/Bill_Box/backend/internal/db"
	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/google/uuid"
)

func TestDepositSettlement(t *testing.T) {
	if os.Getenv("DB_SCHEMA") == "billbox_prod" {
		t.Fatal("integration tests require a test database")
	}
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// Use a fresh schema so unrelated users, balances and ledger entries are never touched.
	schema := "deposit_test_" + uuid.NewString()[:8]
	store, err := db.Open(ctx, config.Config{DatabaseURL: dsn, DBSchema: schema, DBSimpleProtocol: true})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	defer store.Pool.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	owner, other := uuid.New(), uuid.New()
	for _, u := range []uuid.UUID{owner, other} {
		if _, err = store.Pool.Exec(ctx, `INSERT INTO users(id,email,display_name,password_hash,role) VALUES($1,$2,'Test','unused','member')`, u, u.String()+"@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	term := domain.DepositTerm{Bank: "Ngân hàng mẫu", Principal: 50000000, RateBps: 520, Start: "2020-01-01", Maturity: "2020-07-01"}
	next := time.Now().AddDate(1, 0, 0).Format(time.DateOnly)
	gain := int64(1200000)
	for _, choice := range []string{"compound", "principal", "close"} {
		if err = store.CreateDeposit(ctx, owner, term); err != nil {
			t.Fatal(err)
		}
		rows, err := store.ListDeposits(ctx, owner)
		if err != nil {
			t.Fatal(err)
		}
		id := rows[0].ID
		decision := domain.DepositDecision{Choice: choice, Actual: &gain, RateBps: &term.RateBps, Maturity: next}
		if err = store.DecideDeposit(ctx, other, id, decision); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("foreign decision: %v", err)
		}
		if foreign, err := store.ListDeposits(ctx, other); err != nil || len(foreign) != 0 {
			t.Fatal("foreign list", foreign, err)
		}
		invalid := decision
		invalid.Actual = nil
		if err = store.DecideDeposit(ctx, owner, id, invalid); !errors.Is(err, domain.ErrInvalidInput) {
			t.Fatal("missing actual", err)
		}
		results := make(chan error, 2)
		for i := 0; i < 2; i++ {
			go func() { results <- store.DecideDeposit(ctx, owner, id, decision) }()
		}
		a, b := <-results, <-results
		if !(a == nil && errors.Is(b, domain.ErrConflict) || b == nil && errors.Is(a, domain.ErrConflict)) {
			t.Fatal("concurrent decision", a, b)
		}
	}
	rows, err := store.ListDeposits(ctx, owner)
	if err != nil || len(rows) != 5 {
		t.Fatal(rows, err)
	}
	if rows[0].Decision != "" || rows[1].Decision != "" || rows[0].Principal+rows[1].Principal != 2*term.Principal+gain {
		t.Fatal("rollover principals", rows)
	}
	zero := int64(0)
	if err := store.DecideDeposit(ctx, owner, rows[0].ID, domain.DepositDecision{Choice: "close", Actual: &zero}); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatal("early settlement", err)
	}
	var count int
	var sum int64
	if err = store.Pool.QueryRow(ctx, `SELECT count(*),coalesce(sum(amount_vnd),0)::bigint FROM transactions WHERE user_id=$1 AND type='income' AND status='confirmed'`, owner).Scan(&count, &sum); err != nil || count != 3 || sum != 3*gain {
		t.Fatal("ledger interest", count, sum, err)
	}
}
