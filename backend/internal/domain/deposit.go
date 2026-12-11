package domain

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

type DepositTerm struct {
	Bank      string `json:"bank"`
	Principal int64  `json:"principal"`
	RateBps   int    `json:"rateBps"`
	Start     string `json:"start"`
	Maturity  string `json:"maturity"`
}
type Deposit struct {
	DepositTerm
	ID             uuid.UUID `json:"id"`
	ReminderID     int32     `json:"reminderId"`
	Decision       string    `json:"decision"`
	ActualInterest *int64    `json:"actualInterest"`
}
type DepositDecision struct {
	Choice   string `json:"choice"`
	Actual   *int64 `json:"actual"`
	RateBps  *int   `json:"rateBps"`
	Maturity string `json:"maturity"`
}

// Cap amounts so every VND value, including estimates, is exactly representable by clients.
const MaxDepositVND int64 = 999999999999

func (t DepositTerm) Valid() bool {
	start, e1 := time.Parse(time.DateOnly, t.Start)
	end, e2 := time.Parse(time.DateOnly, t.Maturity)
	validDates := e1 == nil && e2 == nil && start.Year() > 0 && end.After(start) && !end.After(start.AddDate(50, 0, 0))
	validBank := strings.TrimSpace(t.Bank) != "" && utf8.RuneCountInString(t.Bank) <= 120
	return validDates && validBank && t.Principal > 0 && t.Principal <= MaxDepositVND && t.RateBps >= 0 && t.RateBps <= 10000
}
func DepositToday() string {
	return time.Now().In(time.FixedZone("ICT", 7*60*60)).Format(time.DateOnly)
}
