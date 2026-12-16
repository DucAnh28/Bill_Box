package domain

import (
	"math"
	"testing"
)

func TestExpenseShare(t *testing.T) {
	for _, tc := range []struct {
		total int64
		count int
		want  int64
	}{
		{100000, 3, 33334}, {100001, 3, 33334}, {90000, 3, 30000}, {2, 2, 1},
		{math.MaxInt64, 2, 1 << 62}, {1, 2, 0}, {100, 1, 0}, {100, 0, 0}, {100000, 1001, 0},
	} {
		amount, err := ExpenseShare(tc.total, tc.count)
		if amount != tc.want || (err != nil) != (tc.want == 0) {
			t.Errorf("%d / %d got %d %v", tc.total, tc.count, amount, err)
		}
	}
}
