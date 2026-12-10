package domain

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	MaxCounterpartyBankRunes    = 32
	MaxCounterpartyAccountRunes = 40
	minMemoryAccountRunes       = 4
)

var canonicalBankAliases = map[string]string{
	"TCB":          "TCB",
	"VCB":          "VCB",
	"MB":           "MB",
	"BIDV":         "BIDV",
	"VIETINBANK":   "VIETINBANK",
	"CTG":          "VIETINBANK",
	"VPB":          "VPBANK",
	"VPBANK":       "VPBANK",
	"TPB":          "TPBANK",
	"TPBANK":       "TPBANK",
	"ACB":          "ACB",
	"AGRIBANK":     "AGRIBANK",
	"VBARD":        "AGRIBANK",
	"STB":          "SACOMBANK",
	"SACOMBANK":    "SACOMBANK",
	"VIB":          "VIB",
	"OCB":          "OCB",
	"MSB":          "MSB",
	"SHB":          "SHB",
	"HDB":          "HDBANK",
	"HDBANK":       "HDBANK",
	"EXIMBANK":     "EXIMBANK",
	"EIB":          "EXIMBANK",
	"SEABANK":      "SEABANK",
	"LPB":          "LPBANK",
	"LPBANK":       "LPBANK",
	"NAMABANK":     "NAMABANK",
	"NAB":          "NAMABANK",
	"BVBANK":       "BVBANK",
	"TIMO":         "BVBANK",
	"CAKE":         "CAKE",
	"MOMO":         "MOMO",
	"ZALOPAY":      "ZALOPAY",
	"VIETTELMONEY": "VIETTELMONEY",
	"VIETTELPAY":   "VIETTELMONEY",
	"SHOPEEPAY":    "SHOPEEPAY",
}

type bankKeywordAlias struct {
	keyword string
	code    string
}

var bankKeywordAliases = []bankKeywordAlias{
	{keyword: "TECHCOMBANK", code: "TCB"},
	{keyword: "KY THUONG", code: "TCB"},
	{keyword: "VIETCOMBANK", code: "VCB"},
	{keyword: "NGOAI THUONG", code: "VCB"},
	{keyword: "MBBANK", code: "MB"},
	{keyword: "MB BANK", code: "MB"},
	{keyword: "QUAN DOI", code: "MB"},
	{keyword: "BIDV", code: "BIDV"},
	{keyword: "DAU TU VA PHAT TRIEN", code: "BIDV"},
	{keyword: "VIETINBANK", code: "VIETINBANK"},
	{keyword: "CONG THUONG", code: "VIETINBANK"},
	{keyword: "VPBANK", code: "VPBANK"},
	{keyword: "VIET NAM THINH VUONG", code: "VPBANK"},
	{keyword: "TPBANK", code: "TPBANK"},
	{keyword: "TIEN PHONG", code: "TPBANK"},
	{keyword: "A CHAU", code: "ACB"},
	{keyword: "AGRIBANK", code: "AGRIBANK"},
	{keyword: "NONG NGHIEP", code: "AGRIBANK"},
	{keyword: "SACOMBANK", code: "SACOMBANK"},
	{keyword: "SAI GON THUONG TIN", code: "SACOMBANK"},
	{keyword: "QUOC TE", code: "VIB"},
	{keyword: "PHUONG DONG", code: "OCB"},
	{keyword: "HANG HAI", code: "MSB"},
	{keyword: "SAI GON HA NOI", code: "SHB"},
	{keyword: "HDBANK", code: "HDBANK"},
	{keyword: "EXIMBANK", code: "EXIMBANK"},
	{keyword: "XUAT NHAP KHAU", code: "EXIMBANK"},
	{keyword: "SEABANK", code: "SEABANK"},
	{keyword: "DONG NAM A", code: "SEABANK"},
	{keyword: "LPBANK", code: "LPBANK"},
	{keyword: "LIEN VIET", code: "LPBANK"},
	{keyword: "NAMABANK", code: "NAMABANK"},
	{keyword: "NAM A", code: "NAMABANK"},
	{keyword: "BVBANK", code: "BVBANK"},
	{keyword: "BAN VIET", code: "BVBANK"},
	{keyword: "TIMO", code: "BVBANK"},
	{keyword: "CAKE", code: "CAKE"},
	{keyword: "MOMO", code: "MOMO"},
	{keyword: "ZALO PAY", code: "ZALOPAY"},
	{keyword: "ZALOPAY", code: "ZALOPAY"},
	{keyword: "VIETTELPAY", code: "VIETTELMONEY"},
	{keyword: "VIETTEL MONEY", code: "VIETTELMONEY"},
	{keyword: "SHOPEEPAY", code: "SHOPEEPAY"},
}

// NormalizeCounterpartyAccount canonicalizes a recipient bank account / wallet string by
// removing separator punctuation/spaces, uppercasing, and bounding length.
func NormalizeCounterpartyAccount(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	var b strings.Builder
	b.Grow(len(trimmed))
	for _, r := range trimmed {
		if unicode.IsSpace(r) || r == '-' || r == '.' || r == '_' {
			continue
		}
		b.WriteRune(unicode.ToUpper(r))
	}
	return truncateDomainRunes(b.String(), MaxCounterpartyAccountRunes)
}

// IsUsableCounterpartyAccountForMemory guards rule learning & lookup against empty,
// overly short, or masked account strings (e.g. "****1234", "XXXX1234", "••••5678").
func IsUsableCounterpartyAccountForMemory(normalizedAccount string) bool {
	acct := NormalizeCounterpartyAccount(normalizedAccount)
	if utf8.RuneCountInString(acct) < minMemoryAccountRunes {
		return false
	}
	if strings.ContainsAny(acct, "*•·") {
		return false
	}
	if strings.Contains(acct, "XXXX") {
		return false
	}
	return true
}

// NormalizeCounterpartyBank maps common Vietnamese bank names and aliases into canonical
// short codes (e.g. "Ngân hàng TMCP Kỹ Thương - Techcombank" -> "TCB") while preserving
// unrecognized uppercase bank labels up to MaxCounterpartyBankRunes.
func NormalizeCounterpartyBank(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}

	folded := collapseSpaces(foldVietnameseUpper(trimmed))
	if folded == "" {
		return ""
	}

	if code, ok := canonicalBankAliases[folded]; ok {
		return code
	}

	compact := strings.ReplaceAll(folded, " ", "")
	if code, ok := canonicalBankAliases[compact]; ok {
		return code
	}

	for _, kw := range bankKeywordAliases {
		if strings.Contains(folded, kw.keyword) {
			return kw.code
		}
	}

	return truncateDomainRunes(collapseSpaces(strings.ToUpper(trimmed)), MaxCounterpartyBankRunes)
}

func foldVietnameseUpper(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		b.WriteRune(foldUpperRune(unicode.ToUpper(r)))
	}
	return b.String()
}

func collapseSpaces(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

func truncateDomainRunes(s string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	return string([]rune(s)[:maxRunes])
}

func foldUpperRune(r rune) rune {
	switch r {
	case 'À', 'Á', 'Ạ', 'Ả', 'Ã', 'Â', 'Ầ', 'Ấ', 'Ậ', 'Ẩ', 'Ẫ', 'Ă', 'Ằ', 'Ắ', 'Ặ', 'Ẳ', 'Ẵ':
		return 'A'
	case 'È', 'É', 'Ẹ', 'Ẻ', 'Ẽ', 'Ê', 'Ề', 'Ế', 'Ệ', 'Ể', 'Ễ':
		return 'E'
	case 'Ì', 'Í', 'Ị', 'Ỉ', 'Ĩ':
		return 'I'
	case 'Ò', 'Ó', 'Ọ', 'Ỏ', 'Õ', 'Ô', 'Ồ', 'Ố', 'Ộ', 'Ổ', 'Ỗ', 'Ơ', 'Ờ', 'Ớ', 'Ợ', 'Ở', 'Ỡ':
		return 'O'
	case 'Ù', 'Ú', 'Ụ', 'Ủ', 'Ũ', 'Ư', 'Ừ', 'Ứ', 'Ự', 'Ử', 'Ữ':
		return 'U'
	case 'Ỳ', 'Ý', 'Ỵ', 'Ỷ', 'Ỹ':
		return 'Y'
	case 'Đ':
		return 'D'
	default:
		return r
	}
}
