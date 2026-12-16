package domain

import (
	"fmt"

	"github.com/google/uuid"
)

const MaxSplitCount = 1000

// ExpenseShare assigns the owner one of the extra dong when division is uneven.
func ExpenseShare(total int64, people int) (int64, error) {
	if people < 2 || people > MaxSplitCount || total < int64(people) {
		return 0, fmt.Errorf("%w: invalid receipt total or split count", ErrInvalidInput)
	}
	return 1 + (total-1)/int64(people), nil
}

// MonthlyCashflowPoint holds confirmed integer VND income and expense totals for a YYYY-MM month.
type MonthlyCashflowPoint struct {
	Month      string `json:"month"`
	IncomeVND  int64  `json:"incomeVnd"`
	ExpenseVND int64  `json:"expenseVnd"`
}

// CategorySpendSummary aggregates confirmed expense totals by category for a selected month.
type CategorySpendSummary struct {
	CategoryID   *uuid.UUID `json:"categoryId,omitempty"`
	CategoryName string     `json:"categoryName"`
	Color        string     `json:"color"`
	TotalVND     int64      `json:"totalVnd"`
}

// DashboardSummary summarizes confirmed cashflow, 6-month history, category breakdown,
// and pending draft_ai totals (kept strictly separate from confirmed KPIs).
type DashboardSummary struct {
	Month               string                 `json:"month"`
	ConfirmedIncomeVND  int64                  `json:"confirmedIncomeVnd"`
	ConfirmedExpenseVND int64                  `json:"confirmedExpenseVnd"`
	NetCashflowVND      int64                  `json:"netCashflowVnd"`
	DraftCount          int                    `json:"draftCount"`
	DraftTotalVND       int64                  `json:"draftTotalVnd"`
	Cashflow6M          []MonthlyCashflowPoint `json:"cashflow6m"`
	ExpenseByCategory   []CategorySpendSummary `json:"expenseByCategory"`
}

// TransactionSuggestion contains only the reusable fields from a manual entry.
type TransactionSuggestion struct {
	Type                   TransactionType `json:"type"`
	MerchantOrCounterparty string          `json:"merchantOrCounterparty"`
	AmountVND              int64           `json:"amountVnd"`
	CategoryID             *uuid.UUID      `json:"categoryId"`
	Pinned                 bool            `json:"pinned"`
}
