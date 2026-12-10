package domain

// DefaultCategorySpec defines a starter income or expense category seeded for newly activated users.
type DefaultCategorySpec struct {
	Name  string
	Type  TransactionType
	Icon  string
	Color string
}

// DefaultCategories returns BillBox's starter categories (6 expense + 3 income).
func DefaultCategories() []DefaultCategorySpec {
	return []DefaultCategorySpec{
		{Name: "Ăn uống", Type: TransactionTypeExpense, Icon: "utensils", Color: "#E06D53"},
		{Name: "Di chuyển", Type: TransactionTypeExpense, Icon: "car", Color: "#2F52C4"},
		{Name: "Mua sắm", Type: TransactionTypeExpense, Icon: "shopping-bag", Color: "#C23C26"},
		{Name: "Hóa đơn & Nhà ở", Type: TransactionTypeExpense, Icon: "home", Color: "#7A5C9A"},
		{Name: "Sức khỏe", Type: TransactionTypeExpense, Icon: "heart", Color: "#B8264A"},
		{Name: "Giải trí", Type: TransactionTypeExpense, Icon: "sparkles", Color: "#D9822B"},
		{Name: "Lương", Type: TransactionTypeIncome, Icon: "wallet", Color: "#0D6B4A"},
		{Name: "Thưởng & Freelance", Type: TransactionTypeIncome, Icon: "award", Color: "#1B8A6B"},
		{Name: "Thu nhập khác", Type: TransactionTypeIncome, Icon: "plus-circle", Color: "#3C8DAD"},
	}
}
