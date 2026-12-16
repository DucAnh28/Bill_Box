package ledger

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
)

const (
	defaultListLimit = 50
	maxListLimit     = 200
	maxCategoryName  = 60
	maxIconRunes     = 40
	maxMerchantRunes = 160
	maxNoteRunes     = 500
	maxSearchRunes   = 120
)

var (
	vietnamTZ  = time.FixedZone("UTC+7", 7*3600)
	hexColorRE = regexp.MustCompile(`^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$`)
)

// CreateCategoryInput defines validated fields for creating a user-owned category.
type CreateCategoryInput struct {
	Name  string
	Type  domain.TransactionType
	Icon  string
	Color string
}

// UpdateCategoryInput defines partial updates to a user-owned category.
type UpdateCategoryInput struct {
	Name  *string
	Icon  *string
	Color *string
}

// TransactionFilter defines query bounds and keyset cursor options for listing transactions.
type TransactionFilter struct {
	From          *time.Time
	To            *time.Time
	Type          *domain.TransactionType
	Status        *domain.TransactionStatus
	CategoryID    *uuid.UUID
	Uncategorized bool
	Query         string
	Limit         int
	Cursor        *Cursor
}

// TransactionPage returns one keyset page of transactions with an optional nextCursor.
type TransactionPage struct {
	Transactions []domain.Transaction
	NextCursor   string
}

// CreateTransactionInput defines validated fields for creating a transaction.
type CreateTransactionInput struct {
	Pages                  [][]byte
	Attachments            []domain.Attachment
	Type                   domain.TransactionType
	AmountVND              int64
	CategoryID             *uuid.UUID
	MerchantOrCounterparty string
	CounterpartyBank       string
	CounterpartyAccount    string
	Note                   string
	OccurredAt             time.Time
	Status                 domain.TransactionStatus
}

// UpdateTransactionInput defines partial updates to an existing transaction.
type UpdateTransactionInput struct {
	Pages                  [][]byte
	Attachments            []domain.Attachment
	SplitCount             *int
	ReceiptTotalVND        *int64
	Type                   *domain.TransactionType
	AmountVND              *int64
	CategoryIDSet          bool
	CategoryID             *uuid.UUID
	MerchantOrCounterparty *string
	CounterpartyBank       *string
	CounterpartyAccount    *string
	Note                   *string
	OccurredAt             *time.Time
	Status                 *domain.TransactionStatus
}

// MonthlyBucketTotal represents aggregated integer VND totals grouped by YYYY-MM and type.
type MonthlyBucketTotal struct {
	Month    string
	Type     domain.TransactionType
	TotalVND int64
}

// DraftAggregate summarizes unconfirmed draft_ai transactions for a single user.
type DraftAggregate struct {
	Count    int
	TotalVND int64
}

// Repository enforces user_id scoping on every category and transaction operation.
// Every method accepts userID domain.UserID immediately after context.Context (CODING_STANDARDS.md Rule 1).
type Repository interface {
	ListCategories(ctx context.Context, userID domain.UserID, txType *domain.TransactionType) ([]domain.Category, error)
	GetCategory(ctx context.Context, userID domain.UserID, categoryID uuid.UUID) (domain.Category, error)
	CreateCategory(ctx context.Context, userID domain.UserID, input CreateCategoryInput) (domain.Category, error)
	UpdateCategory(ctx context.Context, userID domain.UserID, categoryID uuid.UUID, input UpdateCategoryInput) (domain.Category, error)
	DeleteCategory(ctx context.Context, userID domain.UserID, categoryID uuid.UUID) error

	ListTransactions(ctx context.Context, userID domain.UserID, filter TransactionFilter) ([]domain.Transaction, error)
	GetTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID) (domain.Transaction, error)
	CreateTransaction(ctx context.Context, userID domain.UserID, input CreateTransactionInput) (domain.Transaction, error)
	UpdateTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID, input UpdateTransactionInput) (domain.Transaction, error)
	DeleteTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID) error
	ListTransactionSuggestions(ctx context.Context, userID domain.UserID, txType domain.TransactionType, prefix string) ([]domain.TransactionSuggestion, error)
	SetTransactionPin(ctx context.Context, userID domain.UserID, txType domain.TransactionType, merchant string, pinned bool) error
	UpsertCounterpartyRule(ctx context.Context, userID domain.UserID, rule domain.CounterpartyRule) error
	FindCounterpartyRule(ctx context.Context, userID domain.UserID, txType domain.TransactionType, bank, account string) (domain.CounterpartyRule, bool, error)
	SyncDraftsForCounterpartyRule(ctx context.Context, userID domain.UserID, rule domain.CounterpartyRule) (int64, error)

	SumConfirmedByMonth(ctx context.Context, userID domain.UserID, startUTC, endUTC time.Time) ([]MonthlyBucketTotal, error)
	SummarizeDrafts(ctx context.Context, userID domain.UserID) (DraftAggregate, error)
	SumConfirmedExpensesByCategory(ctx context.Context, userID domain.UserID, startUTC, endUTC time.Time) ([]domain.CategorySpendSummary, error)
}

// Option customizes Service behavior.
type Option func(*Service)

// WithClock overrides time.Now for deterministic dashboard month calculations in tests.
func WithClock(now func() time.Time) Option {
	return func(s *Service) {
		if now != nil {
			s.now = now
		}
	}
}

func WithReceiptStorage(local *storage.LocalFileStore, notifyCleanup func()) Option {
	return func(s *Service) { s.local = local; s.notifyCleanup = notifyCleanup }
}

// Service validates and orchestrates strictly tenant-scoped category, transaction, and dashboard logic.
type Service struct {
	notifyCleanup func()
	local         *storage.LocalFileStore
	repo          Repository
	now           func() time.Time
}

// NewService constructs a ledger Service.
func NewService(repo Repository, opts ...Option) *Service {
	svc := &Service{
		repo: repo,
		now:  time.Now,
	}
	for _, opt := range opts {
		opt(svc)
	}
	return svc
}

func (s *Service) ListCategories(ctx context.Context, userID domain.UserID, txType *domain.TransactionType) ([]domain.Category, error) {
	if txType != nil && !isValidTxType(*txType) {
		return nil, fmt.Errorf("%w: invalid category type %q", domain.ErrInvalidInput, *txType)
	}
	items, err := s.repo.ListCategories(ctx, userID, txType)
	if err != nil {
		return nil, err
	}
	if items == nil {
		return []domain.Category{}, nil
	}
	return items, nil
}

func (s *Service) CreateCategory(ctx context.Context, userID domain.UserID, input CreateCategoryInput) (domain.Category, error) {
	name, err := normalizeCategoryName(input.Name)
	if err != nil {
		return domain.Category{}, err
	}
	if !isValidTxType(input.Type) {
		return domain.Category{}, fmt.Errorf("%w: category type must be income or expense", domain.ErrInvalidInput)
	}
	icon, err := normalizeIcon(input.Icon)
	if err != nil {
		return domain.Category{}, err
	}
	color, err := normalizeColor(input.Color)
	if err != nil {
		return domain.Category{}, err
	}

	return s.repo.CreateCategory(ctx, userID, CreateCategoryInput{
		Name:  name,
		Type:  input.Type,
		Icon:  icon,
		Color: color,
	})
}

func (s *Service) UpdateCategory(ctx context.Context, userID domain.UserID, categoryID uuid.UUID, input UpdateCategoryInput) (domain.Category, error) {
	if input.Name == nil && input.Icon == nil && input.Color == nil {
		return domain.Category{}, fmt.Errorf("%w: at least one category field is required", domain.ErrInvalidInput)
	}

	var sanitized UpdateCategoryInput
	if input.Name != nil {
		name, err := normalizeCategoryName(*input.Name)
		if err != nil {
			return domain.Category{}, err
		}
		sanitized.Name = &name
	}
	if input.Icon != nil {
		icon, err := normalizeIcon(*input.Icon)
		if err != nil {
			return domain.Category{}, err
		}
		sanitized.Icon = &icon
	}
	if input.Color != nil {
		color, err := normalizeColor(*input.Color)
		if err != nil {
			return domain.Category{}, err
		}
		sanitized.Color = &color
	}

	return s.repo.UpdateCategory(ctx, userID, categoryID, sanitized)
}

func (s *Service) DeleteCategory(ctx context.Context, userID domain.UserID, categoryID uuid.UUID) error {
	return s.repo.DeleteCategory(ctx, userID, categoryID)
}

func (s *Service) ListTransactions(ctx context.Context, userID domain.UserID, filter TransactionFilter) (TransactionPage, error) {
	if filter.Type != nil && !isValidTxType(*filter.Type) {
		return TransactionPage{}, fmt.Errorf("%w: invalid transaction type %q", domain.ErrInvalidInput, *filter.Type)
	}
	if filter.Status != nil && !isValidTxStatus(*filter.Status) {
		return TransactionPage{}, fmt.Errorf("%w: invalid transaction status %q", domain.ErrInvalidInput, *filter.Status)
	}
	if filter.From != nil && filter.To != nil && filter.From.After(*filter.To) {
		return TransactionPage{}, fmt.Errorf("%w: from timestamp must not be after to timestamp", domain.ErrInvalidInput)
	}

	limit := filter.Limit
	if limit == 0 {
		limit = defaultListLimit
	} else if limit < 0 || limit > maxListLimit {
		return TransactionPage{}, fmt.Errorf("%w: limit must be between 1 and %d", domain.ErrInvalidInput, maxListLimit)
	}

	q := strings.TrimSpace(filter.Query)
	if utf8.RuneCountInString(q) > maxSearchRunes {
		return TransactionPage{}, fmt.Errorf("%w: search query must be at most %d characters", domain.ErrInvalidInput, maxSearchRunes)
	}

	sanitized := TransactionFilter{
		From:          filter.From,
		To:            filter.To,
		Type:          filter.Type,
		Status:        filter.Status,
		CategoryID:    filter.CategoryID,
		Uncategorized: filter.Uncategorized,
		Query:         q,
		Limit:         limit,
		Cursor:        filter.Cursor,
	}

	rows, err := s.repo.ListTransactions(ctx, userID, sanitized)
	if err != nil {
		return TransactionPage{}, err
	}
	if rows == nil {
		rows = []domain.Transaction{}
	}

	var nextCursor string
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		nextCursor = EncodeCursor(last.OccurredAt, last.ID)
	}

	return TransactionPage{
		Transactions: rows,
		NextCursor:   nextCursor,
	}, nil
}

func (s *Service) ListTransactionSuggestions(ctx context.Context, userID domain.UserID, txType domain.TransactionType, prefix string) ([]domain.TransactionSuggestion, error) {
	if !isValidTxType(txType) {
		return nil, fmt.Errorf("%w: type must be income or expense", domain.ErrInvalidInput)
	}
	prefix, err := normalizeTextField("q", prefix, maxMerchantRunes)
	if err != nil {
		return nil, err
	}
	return s.repo.ListTransactionSuggestions(ctx, userID, txType, prefix)
}

func (s *Service) SetTransactionPin(ctx context.Context, userID domain.UserID, txType domain.TransactionType, merchant string, pinned bool) error {
	if !isValidTxType(txType) {
		return fmt.Errorf("%w: type must be income or expense", domain.ErrInvalidInput)
	}
	merchant, err := normalizeTextField("merchantOrCounterparty", merchant, maxMerchantRunes)
	if err != nil {
		return err
	}
	if merchant == "" {
		return fmt.Errorf("%w: merchantOrCounterparty is required", domain.ErrInvalidInput)
	}
	return s.repo.SetTransactionPin(ctx, userID, txType, merchant, pinned)
}

func (s *Service) CreateTransaction(ctx context.Context, userID domain.UserID, input CreateTransactionInput) (domain.Transaction, error) {
	if !isValidTxType(input.Type) {
		return domain.Transaction{}, fmt.Errorf("%w: type must be income or expense", domain.ErrInvalidInput)
	}
	if input.AmountVND <= 0 {
		return domain.Transaction{}, fmt.Errorf("%w: amountVnd must be a positive integer", domain.ErrInvalidInput)
	}
	status := input.Status
	if status == "" {
		status = domain.TransactionStatusConfirmed
	} else if !isValidTxStatus(status) {
		return domain.Transaction{}, fmt.Errorf("%w: invalid status %q", domain.ErrInvalidInput, status)
	}

	if input.OccurredAt.IsZero() {
		return domain.Transaction{}, fmt.Errorf("%w: occurredAt is required", domain.ErrInvalidInput)
	}
	merchant, err := normalizeTextField("merchantOrCounterparty", input.MerchantOrCounterparty, maxMerchantRunes)
	if err != nil {
		return domain.Transaction{}, err
	}
	bank, err := normalizeCounterpartyBankInput(input.CounterpartyBank)
	if err != nil {
		return domain.Transaction{}, err
	}
	account, err := normalizeCounterpartyAccountInput(input.CounterpartyAccount)
	if err != nil {
		return domain.Transaction{}, err
	}
	note, err := normalizeTextField("note", input.Note, maxNoteRunes)
	if err != nil {
		return domain.Transaction{}, err
	}

	if input.CategoryID != nil {
		if _, err := s.repo.GetCategory(ctx, userID, *input.CategoryID); err != nil {
			if errors.Is(err, domain.ErrNotFound) {
				return domain.Transaction{}, domain.ErrCategoryNotFound
			}
			return domain.Transaction{}, err
		}
	}

	var atts []domain.Attachment
	if len(input.Pages) > 0 {
		atts, err = s.local.SaveReceiptImages(userID, input.Pages)
		if err != nil {
			return domain.Transaction{}, err
		}
	}
	created, err := s.repo.CreateTransaction(ctx, userID, CreateTransactionInput{
		Attachments:            atts,
		Type:                   input.Type,
		AmountVND:              input.AmountVND,
		CategoryID:             input.CategoryID,
		MerchantOrCounterparty: merchant,
		CounterpartyBank:       bank,
		CounterpartyAccount:    account,
		Note:                   note,
		OccurredAt:             input.OccurredAt.UTC(),
		Status:                 status,
	})
	if err != nil {
		s.local.DiscardReceiptImages(atts)
		return domain.Transaction{}, err
	}
	if err := s.learnCounterpartyRule(ctx, userID, created); err != nil {
		return domain.Transaction{}, err
	}
	return created, nil
}

func (s *Service) UpdateTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID, input UpdateTransactionInput) (domain.Transaction, error) {
	if len(input.Pages) == 0 && input.Type == nil &&
		input.AmountVND == nil && input.SplitCount == nil && input.ReceiptTotalVND == nil &&
		!input.CategoryIDSet &&
		input.MerchantOrCounterparty == nil &&
		input.CounterpartyBank == nil &&
		input.CounterpartyAccount == nil &&
		input.Note == nil &&
		input.OccurredAt == nil &&
		input.Status == nil {
		return domain.Transaction{}, fmt.Errorf("%w: at least one field is required", domain.ErrInvalidInput)
	}

	existing, err := s.repo.GetTransaction(ctx, userID, txID)
	if err != nil {
		return domain.Transaction{}, err
	}

	var sanitized UpdateTransactionInput
	if input.Type != nil {
		if !isValidTxType(*input.Type) {
			return domain.Transaction{}, fmt.Errorf("%w: type must be income or expense", domain.ErrInvalidInput)
		}
		sanitized.Type = input.Type
	}
	if input.AmountVND != nil {
		if *input.AmountVND <= 0 {
			return domain.Transaction{}, fmt.Errorf("%w: amountVnd must be a positive integer", domain.ErrInvalidInput)
		}
		sanitized.AmountVND = input.AmountVND
	}
	kind := existing.Type
	if input.Type != nil {
		kind = *input.Type
	}
	if input.SplitCount != nil || input.ReceiptTotalVND != nil {
		if input.SplitCount == nil || *input.SplitCount < 1 || existing.AttachmentID == nil {
			return domain.Transaction{}, fmt.Errorf("%w: invalid receipt split", domain.ErrInvalidInput)
		}
		sanitized.SplitCount = input.SplitCount
		if *input.SplitCount == 1 {
			if input.ReceiptTotalVND != nil || input.AmountVND == nil {
				return domain.Transaction{}, fmt.Errorf("%w: specify only amountVnd when paying alone", domain.ErrInvalidInput)
			}
		} else {
			if kind != domain.TransactionTypeExpense || input.ReceiptTotalVND == nil {
				return domain.Transaction{}, fmt.Errorf("%w: splitting requires an expense and receipt total", domain.ErrInvalidInput)
			}
			share, err := domain.ExpenseShare(*input.ReceiptTotalVND, *input.SplitCount)
			if err != nil {
				return domain.Transaction{}, err
			}
			if input.AmountVND != nil && *input.AmountVND != share {
				return domain.Transaction{}, fmt.Errorf("%w: amountVnd must match expense share", domain.ErrInvalidInput)
			}
			sanitized.AmountVND = &share
			sanitized.ReceiptTotalVND = input.ReceiptTotalVND
		}
	} else if existing.SplitCount > 1 && (kind != domain.TransactionTypeExpense || (input.AmountVND != nil && *input.AmountVND != existing.AmountVND)) {
		return domain.Transaction{}, fmt.Errorf("%w: specify splitCount when changing a shared expense", domain.ErrInvalidInput)
	}
	if input.Status != nil {
		if !isValidTxStatus(*input.Status) {
			return domain.Transaction{}, fmt.Errorf("%w: invalid status %q", domain.ErrInvalidInput, *input.Status)
		}
		if existing.Status == domain.TransactionStatusConfirmed && *input.Status == domain.TransactionStatusDraftAI {
			return domain.Transaction{}, domain.ErrInvalidStatusTransition
		}
		sanitized.Status = input.Status
	}
	if input.OccurredAt != nil {
		if input.OccurredAt.IsZero() {
			return domain.Transaction{}, fmt.Errorf("%w: occurredAt must be valid", domain.ErrInvalidInput)
		}
		t := input.OccurredAt.UTC()
		sanitized.OccurredAt = &t
	}
	if input.MerchantOrCounterparty != nil {
		m, err := normalizeTextField("merchantOrCounterparty", *input.MerchantOrCounterparty, maxMerchantRunes)
		if err != nil {
			return domain.Transaction{}, err
		}
		sanitized.MerchantOrCounterparty = &m
	}
	if input.CounterpartyBank != nil {
		b, err := normalizeCounterpartyBankInput(*input.CounterpartyBank)
		if err != nil {
			return domain.Transaction{}, err
		}
		sanitized.CounterpartyBank = &b
	}
	if input.CounterpartyAccount != nil {
		a, err := normalizeCounterpartyAccountInput(*input.CounterpartyAccount)
		if err != nil {
			return domain.Transaction{}, err
		}
		sanitized.CounterpartyAccount = &a
	}
	if input.Note != nil {
		n, err := normalizeTextField("note", *input.Note, maxNoteRunes)
		if err != nil {
			return domain.Transaction{}, err
		}
		sanitized.Note = &n
	}
	if input.CategoryIDSet {
		sanitized.CategoryIDSet = true
		if input.CategoryID != nil {
			if _, err := s.repo.GetCategory(ctx, userID, *input.CategoryID); err != nil {
				if errors.Is(err, domain.ErrNotFound) {
					return domain.Transaction{}, domain.ErrCategoryNotFound
				}
				return domain.Transaction{}, err
			}
			sanitized.CategoryID = input.CategoryID
		}
	}

	if len(input.Pages) > 0 {
		if len(existing.AttachmentIDs)+len(input.Pages) > storage.MaxReceiptImages {
			return domain.Transaction{}, fmt.Errorf("%w: Mỗi giao dịch tối đa 5 ảnh.", domain.ErrInvalidInput)
		}
		sanitized.Attachments, err = s.local.SaveReceiptImages(userID, input.Pages)
		if err != nil {
			return domain.Transaction{}, err
		}
	}
	updated, err := s.repo.UpdateTransaction(ctx, userID, txID, sanitized)
	if err != nil {
		s.local.DiscardReceiptImages(sanitized.Attachments)
		return domain.Transaction{}, err
	}
	if err := s.learnCounterpartyRule(ctx, userID, updated); err != nil {
		return domain.Transaction{}, err
	}
	return updated, nil
}

// LookupCounterpartyRule fetches the most recently confirmed counterparty rule belonging exclusively to userID.
func (s *Service) LookupCounterpartyRule(
	ctx context.Context,
	userID domain.UserID,
	txType domain.TransactionType,
	bank, account string,
) (*domain.CounterpartyRule, error) {
	if !isValidTxType(txType) {
		return nil, fmt.Errorf("%w: type must be income or expense", domain.ErrInvalidInput)
	}
	normBank := domain.NormalizeCounterpartyBank(bank)
	normAccount := domain.NormalizeCounterpartyAccount(account)
	if !domain.IsUsableCounterpartyAccountForMemory(normAccount) {
		return nil, nil
	}

	rule, found, err := s.repo.FindCounterpartyRule(ctx, userID, txType, normBank, normAccount)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, nil
	}

	if rule.CategoryID != nil {
		cat, err := s.repo.GetCategory(ctx, userID, *rule.CategoryID)
		if err != nil {
			if errors.Is(err, domain.ErrNotFound) {
				rule.CategoryID = nil
			} else {
				return nil, err
			}
		} else if cat.Type != txType {
			rule.CategoryID = nil
		}
	}

	if rule.CategoryID == nil && strings.TrimSpace(rule.PreferredMerchant) == "" {
		return nil, nil
	}
	return &rule, nil
}

func (s *Service) learnCounterpartyRule(ctx context.Context, userID domain.UserID, tx domain.Transaction) error {
	if tx.Status != domain.TransactionStatusConfirmed {
		return nil
	}
	account := domain.NormalizeCounterpartyAccount(tx.CounterpartyAccount)
	if !domain.IsUsableCounterpartyAccountForMemory(account) {
		return nil
	}
	preferred := strings.TrimSpace(tx.MerchantOrCounterparty)
	if tx.CategoryID == nil && preferred == "" {
		return nil
	}
	rule := domain.CounterpartyRule{
		Type:                tx.Type,
		CounterpartyBank:    domain.NormalizeCounterpartyBank(tx.CounterpartyBank),
		CounterpartyAccount: account,
		CategoryID:          tx.CategoryID,
		PreferredMerchant:   preferred,
	}
	if err := s.repo.UpsertCounterpartyRule(ctx, userID, rule); err != nil {
		return err
	}
	_, err := s.repo.SyncDraftsForCounterpartyRule(ctx, userID, rule)
	return err
}

func (s *Service) DeleteTransaction(ctx context.Context, userID domain.UserID, txID uuid.UUID) error {
	err := s.repo.DeleteTransaction(ctx, userID, txID)
	if err == nil && s.notifyCleanup != nil {
		s.notifyCleanup()
	}
	return err
}

func (s *Service) GetDashboardSummary(ctx context.Context, userID domain.UserID, monthParam string) (domain.DashboardSummary, error) {
	monthStartVN, err := resolveMonthStartVN(monthParam, s.now())
	if err != nil {
		return domain.DashboardSummary{}, err
	}
	monthEndVN := monthStartVN.AddDate(0, 1, 0)
	sixMonthStartVN := monthStartVN.AddDate(0, -5, 0)

	monthlyBuckets, err := s.repo.SumConfirmedByMonth(ctx, userID, sixMonthStartVN.UTC(), monthEndVN.UTC())
	if err != nil {
		return domain.DashboardSummary{}, err
	}
	draftAgg, err := s.repo.SummarizeDrafts(ctx, userID)
	if err != nil {
		return domain.DashboardSummary{}, err
	}
	categorySpend, err := s.repo.SumConfirmedExpensesByCategory(ctx, userID, monthStartVN.UTC(), monthEndVN.UTC())
	if err != nil {
		return domain.DashboardSummary{}, err
	}
	if categorySpend == nil {
		categorySpend = []domain.CategorySpendSummary{}
	}

	points := make([]domain.MonthlyCashflowPoint, 6)
	indexByMonth := make(map[string]int, 6)
	for i := 0; i < 6; i++ {
		label := sixMonthStartVN.AddDate(0, i, 0).Format("2006-01")
		points[i] = domain.MonthlyCashflowPoint{Month: label}
		indexByMonth[label] = i
	}
	for _, b := range monthlyBuckets {
		idx, ok := indexByMonth[b.Month]
		if !ok {
			continue
		}
		switch b.Type {
		case domain.TransactionTypeIncome:
			points[idx].IncomeVND += b.TotalVND
		case domain.TransactionTypeExpense:
			points[idx].ExpenseVND += b.TotalVND
		}
	}

	selectedLabel := monthStartVN.Format("2006-01")
	currentPoint := points[len(points)-1]

	return domain.DashboardSummary{
		Month:               selectedLabel,
		ConfirmedIncomeVND:  currentPoint.IncomeVND,
		ConfirmedExpenseVND: currentPoint.ExpenseVND,
		NetCashflowVND:      currentPoint.IncomeVND - currentPoint.ExpenseVND,
		DraftCount:          draftAgg.Count,
		DraftTotalVND:       draftAgg.TotalVND,
		Cashflow6M:          points,
		ExpenseByCategory:   categorySpend,
	}, nil
}

func resolveMonthStartVN(raw string, now time.Time) (time.Time, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		vnNow := now.In(vietnamTZ)
		return time.Date(vnNow.Year(), vnNow.Month(), 1, 0, 0, 0, 0, vietnamTZ), nil
	}
	if len(trimmed) != 7 {
		return time.Time{}, fmt.Errorf("%w: month must use YYYY-MM format", domain.ErrInvalidInput)
	}
	parsed, err := time.ParseInLocation("2006-01", trimmed, vietnamTZ)
	if err != nil {
		return time.Time{}, fmt.Errorf("%w: month must use YYYY-MM format", domain.ErrInvalidInput)
	}
	return time.Date(parsed.Year(), parsed.Month(), 1, 0, 0, 0, 0, vietnamTZ), nil
}

func isValidTxType(t domain.TransactionType) bool {
	return t == domain.TransactionTypeIncome || t == domain.TransactionTypeExpense
}

func isValidTxStatus(st domain.TransactionStatus) bool {
	return st == domain.TransactionStatusDraftAI || st == domain.TransactionStatusConfirmed
}

func normalizeCategoryName(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	runes := utf8.RuneCountInString(trimmed)
	if runes == 0 || runes > maxCategoryName {
		return "", fmt.Errorf("%w: category name must be between 1 and %d characters", domain.ErrInvalidInput, maxCategoryName)
	}
	return trimmed, nil
}

func normalizeIcon(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) > maxIconRunes {
		return "", fmt.Errorf("%w: icon must be at most %d characters", domain.ErrInvalidInput, maxIconRunes)
	}
	return trimmed, nil
}

func normalizeColor(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if !hexColorRE.MatchString(trimmed) {
		return "", fmt.Errorf("%w: color must be a valid hex code like #C23C26", domain.ErrInvalidInput)
	}
	return strings.ToUpper(trimmed), nil
}

func normalizeTextField(field, raw string, maxRunes int) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) > maxRunes {
		return "", fmt.Errorf("%w: %s must be at most %d characters", domain.ErrInvalidInput, field, maxRunes)
	}
	return trimmed, nil
}

func normalizeCounterpartyBankInput(raw string) (string, error) {
	trimmed, err := normalizeTextField("counterpartyBank", raw, domain.MaxCounterpartyBankRunes)
	if err != nil {
		return "", err
	}
	return domain.NormalizeCounterpartyBank(trimmed), nil
}

func normalizeCounterpartyAccountInput(raw string) (string, error) {
	trimmed, err := normalizeTextField("counterpartyAccount", raw, domain.MaxCounterpartyAccountRunes)
	if err != nil {
		return "", err
	}
	return domain.NormalizeCounterpartyAccount(trimmed), nil
}
