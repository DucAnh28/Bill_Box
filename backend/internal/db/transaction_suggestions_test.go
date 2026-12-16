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
	"github.com/DucAnh28/Bill_Box/backend/internal/ledger"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestTransactionSuggestionsPostgreSQL(t *testing.T) {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		t.Skip("DATABASE_URL required")
	}
	if os.Getenv("DB_SCHEMA") == "billbox_prod" {
		t.Fatal("integration tests require a test database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	schema := "suggestions_test_" + uuid.NewString()[:8]
	store, err := db.Open(ctx, config.Config{DatabaseURL: dsn, DBSchema: schema})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	defer store.Pool.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	svc := ledger.NewService(db.NewLedgerRepo(store))
	owner, other, category := uuid.New(), uuid.New(), uuid.New()
	_, err = store.Pool.Exec(ctx, `
        INSERT INTO users(id,email,display_name,password_hash,role) VALUES
            ($1,'a@example.test','A','unused','member'), ($2,'b@example.test','B','unused','admin');
        INSERT INTO categories(id,user_id,name,type) VALUES ($3,$1,'Di chuyển','expense');
        INSERT INTO transactions(user_id,type,amount_vnd,merchant_or_counterparty,occurred_at,category_id) VALUES
            ($1,'expense',100,'XĂNG XE','2026-01-01',NULL),
            ($1,'expense',200,'Xăng xe','2026-01-03',$3),
            ($1,'expense',300,'Cà phê','2026-01-02',NULL),
            ($1,'expense',400,' Quán cơm ','2026-01-04',NULL),
            ($1,'expense',500,' ','2026-01-05',NULL),
            ($1,'income',600,'Xăng xe','2026-01-06',NULL),
            ($2,'expense',700,'Xăng xe','2026-01-07',NULL);
        WITH file AS (
            INSERT INTO attachments(user_id,mime_type,byte_size) VALUES ($1,'image/webp',1) RETURNING id
        )
        INSERT INTO transactions(user_id,type,status,amount_vnd,merchant_or_counterparty,occurred_at,counterparty_bank,counterparty_account,attachment_id,suggestion_source,note) VALUES
            ($1,'expense','confirmed',1,'AI',now(),'','',(SELECT id FROM file),'',''),
            ($1,'expense','confirmed',1,'AI hint',now(),'','',NULL,'ai_hint',''),
            ($1,'expense','draft_ai',1,'Draft',now(),'','',NULL,'',''),
            ($1,'expense','confirmed',1,'Bank',now(),'MB','',NULL,'',''),
            ($1,'expense','confirmed',1,'Transfer',now(),'','12345',NULL,'',''),
            ($1,'income','confirmed',1,'Deposit',now(),'','',NULL,'','Lãi tiền gửi');
        INSERT INTO receipt_jobs(user_id,attachment_id,transaction_id,status)
        SELECT user_id,attachment_id,id,'succeeded' FROM transactions
        WHERE user_id=$1 AND merchant_or_counterparty='AI';
    `, pgx.QueryExecModeSimpleProtocol, owner, other, category)
	if err != nil {
		t.Fatal(err)
	}
	list := func(user domain.UserID, typ domain.TransactionType, prefix string) []domain.TransactionSuggestion {
		t.Helper()
		items, err := svc.ListTransactionSuggestions(ctx, user, typ, prefix)
		if err != nil {
			t.Fatal(err)
		}
		return items
	}
	items := list(owner, "expense", "")
	if len(items) != 3 || items[0].MerchantOrCounterparty != "Xăng xe" || items[0].CategoryID == nil || *items[0].CategoryID != category || items[0].AmountVND != 200 || items[1].MerchantOrCounterparty != "Quán cơm" {
		t.Fatalf("ranking, grouping or eligibility: %+v", items)
	}
	if got := list(owner, "income", ""); len(got) != 1 || got[0].AmountVND != 600 {
		t.Fatalf("income suggestions: %+v", got)
	}
	for _, q := range []string{"xang", "Xă", "  CA PHE ", "ca\u0300 phe\u0302"} {
		if got := list(owner, "expense", q); len(got) != 1 {
			t.Fatalf("prefix %q: %+v", q, got)
		}
	}
	for _, q := range []string{"%", "_", "xe"} {
		if got := list(owner, "expense", q); len(got) != 0 {
			t.Fatalf("literal prefix %q: %+v", q, got)
		}
	}
	for _, pin := range []bool{true, false} {
		if err := svc.SetTransactionPin(ctx, other, "expense", "Cà phê", pin); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("foreign pin: %v", err)
		}
		if err := svc.SetTransactionPin(ctx, owner, "expense", "Draft", pin); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("draft pin: %v", err)
		}
	}
	for range 2 {
		if err := svc.SetTransactionPin(ctx, owner, "expense", " xăng XE ", true); err != nil {
			t.Fatal(err)
		}
	}
	if got := list(other, "expense", ""); len(got) != 1 || got[0].Pinned || got[0].AmountVND != 700 {
		t.Fatalf("foreign history: %+v", got)
	}
	if list(owner, "income", "")[0].Pinned {
		t.Fatal("expense pin applied to income")
	}
	_, err = store.Pool.Exec(ctx, `
        INSERT INTO transactions(user_id,type,amount_vnd,merchant_or_counterparty,occurred_at)
        SELECT $1,'expense',n,'New '||n,now() FROM generate_series(1,7) n;
        INSERT INTO transactions(user_id,type,amount_vnd,merchant_or_counterparty,occurred_at)
        VALUES ($1,'expense',75000,'Xăng xe','2026-01-08')`, pgx.QueryExecModeSimpleProtocol, owner)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.SetTransactionPin(ctx, owner, "expense", "Cà phê", true); err != nil {
		t.Fatal(err)
	}
	items = list(owner, "expense", "")
	if len(items) != 5 || !items[0].Pinned || items[0].AmountVND != 75000 || items[0].CategoryID != nil || !items[1].Pinned || items[1].MerchantOrCounterparty != "Cà phê" {
		t.Fatalf("pin ranking and latest amount: %+v", items)
	}
	for range 2 {
		if err := svc.SetTransactionPin(ctx, owner, "expense", "Cà phê", false); err != nil {
			t.Fatal(err)
		}
	}
	if got := list(owner, "expense", "ca phe"); len(got) != 1 || got[0].Pinned {
		t.Fatalf("unpin or filter before limit failed: %+v", got)
	}
}
