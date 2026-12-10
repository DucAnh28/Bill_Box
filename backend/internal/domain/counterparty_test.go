package domain

import "testing"

func TestNormalizeCounterpartyAccountAndMemoryGuard(t *testing.T) {
	tests := []struct {
		raw        string
		wantNorm   string
		wantUsable bool
	}{
		{" 1903 6868-1234.56 ", "19036868123456", true},
		{"ducanh_28", "DUCANH28", true},
		{"****1234", "****1234", false},
		{"XXXX5678", "XXXX5678", false},
		{"••••9999", "••••9999", false},
		{"123", "123", false},
		{"   ", "", false},
	}
	for _, tc := range tests {
		got := NormalizeCounterpartyAccount(tc.raw)
		if got != tc.wantNorm {
			t.Errorf("NormalizeCounterpartyAccount(%q) = %q, want %q", tc.raw, got, tc.wantNorm)
		}
		if usable := IsUsableCounterpartyAccountForMemory(got); usable != tc.wantUsable {
			t.Errorf("IsUsableCounterpartyAccountForMemory(%q) = %v, want %v", got, usable, tc.wantUsable)
		}
	}
}

func TestNormalizeCounterpartyBank(t *testing.T) {
	tests := []struct {
		raw  string
		want string
	}{
		{"TCB", "TCB"},
		{"Ngân hàng TMCP Kỹ Thương - Techcombank", "TCB"},
		{"vietcombank", "VCB"},
		{"MB Bank", "MB"},
		{"Ngân hàng Quân đội", "MB"},
		{"Eximbank", "EXIMBANK"},
		{"VPBank", "VPBANK"},
		{"TPBank", "TPBANK"},
		{"BIDV", "BIDV"},
		{"VietinBank", "VIETINBANK"},
		{"MoMo", "MOMO"},
		{"Custom Bank Ltd", "CUSTOM BANK LTD"},
		{"   ", ""},
	}
	for _, tc := range tests {
		if got := NormalizeCounterpartyBank(tc.raw); got != tc.want {
			t.Errorf("NormalizeCounterpartyBank(%q) = %q, want %q", tc.raw, got, tc.want)
		}
	}
}
