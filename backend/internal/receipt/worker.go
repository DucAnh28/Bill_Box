package receipt

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"strings"
	"time"
	"unicode"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
)

const maxJobErrorRunes = 400

// WorkerOption customizes Worker behavior.
type WorkerOption func(*Worker)

// WithWorkerMaxAttempts overrides the maximum extraction attempts per job (default 3).
func WithWorkerMaxAttempts(maxAttempts int) WorkerOption {
	return func(w *Worker) {
		if maxAttempts > 0 {
			w.maxAttempts = maxAttempts
		}
	}
}

// WithWorkerLogger overrides the background worker logger.
func WithWorkerLogger(logf func(string, ...any)) WorkerOption {
	return func(w *Worker) {
		if logf != nil {
			w.logf = logf
		}
	}
}

// Worker asynchronously claims pending receipt jobs via FOR UPDATE SKIP LOCKED,
// executes AI extraction strictly outside any DB transaction, and persists the resulting
// draft_ai transaction or failure state in a short transaction.
type Worker struct {
	repo        Repository
	local       *storage.LocalFileStore
	drive       storage.DriveSyncer
	provider    ReceiptAiProvider
	maxAttempts int
	logf        func(string, ...any)
	wakeCh      chan struct{}
}

// NewWorker constructs an asynchronous receipt AI extraction Worker.
func NewWorker(
	repo Repository,
	local *storage.LocalFileStore,
	drive storage.DriveSyncer,
	provider ReceiptAiProvider,
	opts ...WorkerOption,
) *Worker {
	w := &Worker{
		repo:        repo,
		local:       local,
		drive:       drive,
		provider:    provider,
		maxAttempts: MaxJobAttempts,
		logf:        log.Printf,
		wakeCh:      make(chan struct{}, 1),
	}
	for _, opt := range opts {
		opt(w)
	}
	return w
}

// Notify signals the running worker loop to check for pending jobs immediately.
func (w *Worker) Notify() {
	if w == nil || w.wakeCh == nil {
		return
	}
	select {
	case w.wakeCh <- struct{}{}:
	default:
	}
}

// ProcessNext atomically claims one pending job (attempts < maxAttempts), runs AI extraction
// outside any DB transaction, and writes either a draft_ai transaction + succeeded job or a
// failed job status. Returns (true, nil) when a job was processed, (false, nil) when idle.
func (w *Worker) ProcessNext(ctx context.Context) (bool, error) {
	if w.repo == nil || w.provider == nil {
		return false, nil
	}

	// Short TX #1: Atomic claim via FOR UPDATE SKIP LOCKED + UPDATE ... RETURNING.
	claimed, found, err := w.repo.ClaimNextPendingJob(ctx, w.maxAttempts)
	if err != nil {
		return false, fmt.Errorf("claim pending receipt job: %w", err)
	}
	if !found {
		return false, nil
	}

	userID := claimed.Job.UserID
	jobID := claimed.Job.ID

	// Step 2 (OUTSIDE DB TX): Read receipt image bytes from NVMe or cold Drive.
	resolved, err := openAttachmentContent(ctx, claimed.Attachment, w.local, w.drive)
	if err != nil {
		return true, w.recordFailure(ctx, userID, jobID, fmt.Sprintf("unable to read attachment: %v", err), nil)
	}
	imgBytes, readErr := io.ReadAll(io.LimitReader(resolved.Content, storage.MaxReceiptBytes+1))
	_ = resolved.Content.Close()
	if readErr != nil {
		return true, w.recordFailure(ctx, userID, jobID, fmt.Sprintf("failed reading attachment bytes: %v", readErr), nil)
	}
	if int64(len(imgBytes)) > storage.MaxReceiptBytes {
		return true, w.recordFailure(ctx, userID, jobID, "attachment exceeds maximum supported size", nil)
	}

	// Step 3 (OUTSIDE DB TX): Load caller's own categories & call ReceiptAiProvider (9router).
	categories, err := w.repo.ListUserCategories(ctx, userID)
	if err != nil {
		return true, w.recordFailure(ctx, userID, jobID, fmt.Sprintf("failed loading user categories: %v", err), nil)
	}

	extracted, rawJSON, err := w.provider.Extract(ctx, imgBytes, claimed.Attachment.MimeType, categories)
	if err != nil {
		return true, w.recordFailure(ctx, userID, jobID, err.Error(), rawJSON)
	}

	// Step 4: Strict SPEC §6 validation + upload timestamp fallback with lowered confidence.
	fallbackTime := claimed.Attachment.CreatedAt
	if fallbackTime.IsZero() {
		fallbackTime = claimed.Job.CreatedAt
	}
	finalized, occurredAtUTC, err := ValidateAndFinalizeExtraction(extracted, fallbackTime)
	if err != nil {
		return true, w.recordFailure(ctx, userID, jobID, err.Error(), rawJSON)
	}

	if len(rawJSON) == 0 || !json.Valid(rawJSON) {
		if marshaled, mErr := json.Marshal(finalized); mErr == nil {
			rawJSON = json.RawMessage(marshaled)
		}
	}

	// Step 5: Match learned counterparty rule first (user-owned recency-first Option B),
	// then fall back to AI category_hint matching within userID's own categories.
	categoryByID := make(map[uuid.UUID]domain.Category, len(categories))
	for _, cat := range categories {
		categoryByID[cat.ID] = cat
	}

	var matchedCatID *uuid.UUID
	merchant := finalized.MerchantOrCounterparty
	bank := domain.NormalizeCounterpartyBank(finalized.CounterpartyBank)
	account := domain.NormalizeCounterpartyAccount(finalized.CounterpartyAccount)
	suggestionSource := domain.SuggestionSourceNone

	if domain.IsUsableCounterpartyAccountForMemory(account) {
		rule, found, ruleErr := w.repo.FindCounterpartyRule(ctx, userID, finalized.Type, bank, account)
		if ruleErr != nil {
			w.logf("receipt worker: lookup counterparty rule failed: %v", ruleErr)
		} else if found {
			appliedMemory := false
			if rule.CategoryID != nil {
				if cat, ok := categoryByID[*rule.CategoryID]; ok && cat.Type == finalized.Type {
					id := *rule.CategoryID
					matchedCatID = &id
					appliedMemory = true
				}
			}
			if preferred := strings.TrimSpace(rule.PreferredMerchant); preferred != "" {
				merchant = preferred
				appliedMemory = true
			}
			if bank == "" && strings.TrimSpace(rule.CounterpartyBank) != "" {
				bank = domain.NormalizeCounterpartyBank(rule.CounterpartyBank)
			}
			if appliedMemory {
				suggestionSource = domain.SuggestionSourceAccountMemory
			}
		}
	}

	if matchedCatID == nil {
		matchedCatID = matchCategoryHint(finalized.CategoryHint, finalized.Type, categories)
		if matchedCatID != nil && suggestionSource == domain.SuggestionSourceNone {
			suggestionSource = domain.SuggestionSourceAIHint
		}
	}

	// Short TX #2: Insert draft_ai transaction + mark receipt job succeeded.
	txInput := DraftTransactionInput{
		CategoryID:             matchedCatID,
		Type:                   finalized.Type,
		AmountVND:              finalized.AmountVND,
		MerchantOrCounterparty: merchant,
		CounterpartyBank:       bank,
		CounterpartyAccount:    account,
		SuggestionSource:       suggestionSource,
		Note:                   "", // Only the user fills in the note during review.
		OccurredAt:             occurredAtUTC,
		AttachmentID:           claimed.Attachment.ID,
	}
	if _, _, err := w.repo.CompleteJobWithDraftTransaction(ctx, userID, jobID, txInput, rawJSON); err != nil {
		return true, w.recordFailure(ctx, userID, jobID, fmt.Sprintf("failed saving draft transaction: %v", err), rawJSON)
	}

	return true, nil
}

// Run polls and drains pending receipt jobs until ctx is cancelled.
func (w *Worker) Run(ctx context.Context, pollInterval time.Duration) {
	if pollInterval <= 0 {
		pollInterval = 2 * time.Second
	}
	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()

	drain := func() {
		for {
			if ctx.Err() != nil {
				return
			}
			processed, err := w.ProcessNext(ctx)
			if err != nil && ctx.Err() == nil {
				w.logf("receipt worker: process error: %v", err)
				return
			}
			if !processed {
				return
			}
		}
	}

	drain()
	for {
		select {
		case <-ctx.Done():
			return
		case <-w.wakeCh:
			drain()
		case <-ticker.C:
			drain()
		}
	}
}

func (w *Worker) recordFailure(ctx context.Context, userID domain.UserID, jobID uuid.UUID, msg string, rawJSON json.RawMessage) error {
	cleanMsg := truncateRunes(strings.TrimSpace(msg), maxJobErrorRunes)
	if cleanMsg == "" {
		cleanMsg = "receipt extraction failed"
	}
	if len(rawJSON) > 0 && !json.Valid(rawJSON) {
		rawJSON = nil
	}
	if _, err := w.repo.FailReceiptJob(ctx, userID, jobID, cleanMsg, rawJSON); err != nil {
		return fmt.Errorf("mark receipt job failed: %w", err)
	}
	return nil
}

// matchCategoryHint performs lightweight matching of AI category_hint against the user's own
// categories matching txType: exact lowercase match, diacritic-folded exact match, then substring match.
func matchCategoryHint(hint string, txType domain.TransactionType, categories []domain.Category) *uuid.UUID {
	cleanHint := strings.TrimSpace(hint)
	if cleanHint == "" {
		return nil
	}

	lowerHint := strings.ToLower(cleanHint)
	foldedHint := foldVietnamese(lowerHint)

	var foldedMatch *uuid.UUID
	var partialMatch *uuid.UUID

	for _, cat := range categories {
		if cat.Type != txType {
			continue
		}
		lowerName := strings.ToLower(strings.TrimSpace(cat.Name))
		if lowerName == "" {
			continue
		}
		if lowerName == lowerHint {
			id := cat.ID
			return &id
		}
		foldedName := foldVietnamese(lowerName)
		if foldedMatch == nil && foldedName == foldedHint {
			id := cat.ID
			foldedMatch = &id
		}
		if partialMatch == nil && foldedHint != "" && (strings.Contains(foldedName, foldedHint) || strings.Contains(foldedHint, foldedName)) {
			id := cat.ID
			partialMatch = &id
		}
	}

	if foldedMatch != nil {
		return foldedMatch
	}
	return partialMatch
}

func foldVietnamese(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		b.WriteRune(foldVietnameseRune(unicode.ToLower(r)))
	}
	return strings.TrimSpace(b.String())
}

func foldVietnameseRune(r rune) rune {
	switch r {
	case 'à', 'á', 'ạ', 'ả', 'ã', 'â', 'ầ', 'ấ', 'ậ', 'ẩ', 'ẫ', 'ă', 'ằ', 'ắ', 'ặ', 'ẳ', 'ẵ':
		return 'a'
	case 'è', 'é', 'ẹ', 'ẻ', 'ẽ', 'ê', 'ề', 'ế', 'ệ', 'ể', 'ễ':
		return 'e'
	case 'ì', 'í', 'ị', 'ỉ', 'ĩ':
		return 'i'
	case 'ò', 'ó', 'ọ', 'ỏ', 'õ', 'ô', 'ồ', 'ố', 'ộ', 'ổ', 'ỗ', 'ơ', 'ờ', 'ớ', 'ợ', 'ở', 'ỡ':
		return 'o'
	case 'ù', 'ú', 'ụ', 'ủ', 'ũ', 'ư', 'ừ', 'ứ', 'ự', 'ử', 'ữ':
		return 'u'
	case 'ỳ', 'ý', 'ỵ', 'ỷ', 'ỹ':
		return 'y'
	case 'đ':
		return 'd'
	default:
		return r
	}
}
