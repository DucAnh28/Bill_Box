package receipt

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/DucAnh28/Bill_Box/backend/internal/domain"
	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
)

const (
	defaultAIHTTPTimeout = 45 * time.Second
	maxAIResponseBytes   = 2 << 20
	maxMerchantRunes     = 160
	maxNoteRunes         = 500
	maxCategoryHintRunes = 60
)

type Image struct {
	Bytes    []byte
	MimeType string
}

// ReceiptAiProvider abstracts AI receipt extraction (9router vision API in production,
// deterministic stubs in unit tests).
type ReceiptAiProvider interface {
	Extract(ctx context.Context, images []Image, categories []domain.Category) (domain.ReceiptExtractionResult, json.RawMessage, error)
}

// ParseExtractionJSON extracts and validates a ReceiptExtractionResult from raw LLM text,
// handling optional markdown code fences (```json ... ```) and rejecting non-integer VND amounts.
func ParseExtractionJSON(rawContent string) (domain.ReceiptExtractionResult, json.RawMessage, error) {
	cleaned := stripMarkdownCodeFence(rawContent)
	if cleaned == "" {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: empty AI extraction response", domain.ErrAIExtractionFailed)
	}

	var wire struct {
		Type                   string      `json:"type"`
		AmountVND              json.Number `json:"amount_vnd"`
		CategoryHint           string      `json:"category_hint"`
		MerchantOrCounterparty string      `json:"merchant_or_counterparty"`
		CounterpartyBank       string      `json:"counterparty_bank"`
		CounterpartyAccount    string      `json:"counterparty_account"`
		OccurredAt             string      `json:"occurred_at"`
		Note                   string      `json:"note"`
		Confidence             *float64    `json:"confidence"`
	}

	dec := json.NewDecoder(strings.NewReader(cleaned))
	dec.UseNumber()
	if err := dec.Decode(&wire); err != nil {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: invalid extraction JSON: %v", domain.ErrAIExtractionFailed, err)
	}
	var trailing any
	if err := dec.Decode(&trailing); err != io.EOF {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: unexpected trailing data after extraction JSON", domain.ErrAIExtractionFailed)
	}

	txType := domain.TransactionType(strings.TrimSpace(wire.Type))
	if txType != domain.TransactionTypeIncome && txType != domain.TransactionTypeExpense {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: type must be income or expense, got %q", domain.ErrAIExtractionFailed, wire.Type)
	}

	amountStr := strings.TrimSpace(wire.AmountVND.String())
	if amountStr == "" || strings.ContainsAny(amountStr, ".eE") {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: amount_vnd must be a positive integer", domain.ErrAIExtractionFailed)
	}
	amountVND, err := strconv.ParseInt(amountStr, 10, 64)
	if err != nil || amountVND <= 0 {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: amount_vnd must be > 0", domain.ErrAIExtractionFailed)
	}

	if wire.Confidence == nil {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: confidence is required", domain.ErrAIExtractionFailed)
	}
	confidence := *wire.Confidence
	if math.IsNaN(confidence) || math.IsInf(confidence, 0) || confidence < 0.0 || confidence > 1.0 {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: confidence must be within [0.0, 1.0]", domain.ErrAIExtractionFailed)
	}

	occurredRaw := strings.TrimSpace(wire.OccurredAt)
	if occurredRaw != "" {
		if _, err := time.Parse(time.RFC3339Nano, occurredRaw); err != nil {
			return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: occurred_at must be valid RFC3339", domain.ErrAIExtractionFailed)
		}
	}

	result := domain.ReceiptExtractionResult{
		Type:                   txType,
		AmountVND:              amountVND,
		CategoryHint:           truncateRunes(strings.TrimSpace(wire.CategoryHint), maxCategoryHintRunes),
		MerchantOrCounterparty: truncateRunes(strings.TrimSpace(wire.MerchantOrCounterparty), maxMerchantRunes),
		CounterpartyBank:       domain.NormalizeCounterpartyBank(wire.CounterpartyBank),
		CounterpartyAccount:    domain.NormalizeCounterpartyAccount(wire.CounterpartyAccount),
		OccurredAt:             occurredRaw,
		Note:                   truncateRunes(strings.TrimSpace(wire.Note), maxNoteRunes),
		Confidence:             confidence,
	}

	var compact bytes.Buffer
	if err := json.Compact(&compact, []byte(cleaned)); err != nil {
		rawBytes, _ := json.Marshal(result)
		return result, json.RawMessage(rawBytes), nil
	}
	return result, json.RawMessage(compact.Bytes()), nil
}

// ValidateAndFinalizeExtraction enforces docs/SPEC.md §6 validation on any provider output
// (including unit-test mocks) and applies the fallback upload timestamp with lowered confidence
// strictly when occurred_at is absent.
func ValidateAndFinalizeExtraction(
	res domain.ReceiptExtractionResult,
	fallbackOccurredAt time.Time,
) (domain.ReceiptExtractionResult, time.Time, error) {
	txType := domain.TransactionType(strings.TrimSpace(string(res.Type)))
	if txType != domain.TransactionTypeIncome && txType != domain.TransactionTypeExpense {
		return domain.ReceiptExtractionResult{}, time.Time{}, fmt.Errorf("%w: type must be income or expense", domain.ErrAIExtractionFailed)
	}
	if res.AmountVND <= 0 {
		return domain.ReceiptExtractionResult{}, time.Time{}, fmt.Errorf("%w: amount_vnd must be a positive integer", domain.ErrAIExtractionFailed)
	}
	if math.IsNaN(res.Confidence) || math.IsInf(res.Confidence, 0) || res.Confidence < 0.0 || res.Confidence > 1.0 {
		return domain.ReceiptExtractionResult{}, time.Time{}, fmt.Errorf("%w: confidence must be within [0.0, 1.0]", domain.ErrAIExtractionFailed)
	}

	res.Type = txType
	res.CategoryHint = truncateRunes(strings.TrimSpace(res.CategoryHint), maxCategoryHintRunes)
	res.MerchantOrCounterparty = truncateRunes(strings.TrimSpace(res.MerchantOrCounterparty), maxMerchantRunes)
	res.CounterpartyBank = domain.NormalizeCounterpartyBank(res.CounterpartyBank)
	res.CounterpartyAccount = domain.NormalizeCounterpartyAccount(res.CounterpartyAccount)
	res.Note = truncateRunes(strings.TrimSpace(res.Note), maxNoteRunes)

	occurredRaw := strings.TrimSpace(res.OccurredAt)
	if occurredRaw == "" {
		if fallbackOccurredAt.IsZero() {
			fallbackOccurredAt = time.Now().UTC()
		}
		fallbackUTC := fallbackOccurredAt.UTC()
		res.OccurredAt = fallbackUTC.Format(time.RFC3339)
		if res.Confidence > 0 {
			lowered := math.Round(res.Confidence*70) / 100
			if lowered >= res.Confidence {
				lowered = math.Max(0, res.Confidence-0.1)
			}
			res.Confidence = lowered
		}
		return res, fallbackUTC, nil
	}

	parsedTime, err := time.Parse(time.RFC3339Nano, occurredRaw)
	if err != nil {
		return domain.ReceiptExtractionResult{}, time.Time{}, fmt.Errorf("%w: occurred_at must be valid RFC3339", domain.ErrAIExtractionFailed)
	}
	res.OccurredAt = parsedTime.Format(time.RFC3339)
	return res, parsedTime.UTC(), nil
}

// NineRouterProvider calls a local/remote OpenAI-compatible Vision Chat Completions endpoint (9router).
type NineRouterProvider struct {
	BaseURL    string
	Model      string
	APIKey     string
	HTTPClient *http.Client
	Logf       func(format string, args ...any)
}

// NewNineRouterProvider constructs a NineRouterProvider.
func NewNineRouterProvider(baseURL, model, apiKey string, client *http.Client) *NineRouterProvider {
	if client == nil {
		client = &http.Client{
			Timeout:       defaultAIHTTPTimeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}
	}
	return &NineRouterProvider{
		BaseURL:    strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		Model:      strings.TrimSpace(model),
		APIKey:     strings.TrimSpace(apiKey),
		HTTPClient: client,
	}
}

func (p *NineRouterProvider) Extract(
	ctx context.Context,
	images []Image,
	categories []domain.Category,
) (domain.ReceiptExtractionResult, json.RawMessage, error) {
	if p.BaseURL == "" || p.Model == "" {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: AI provider base URL or model is not configured", domain.ErrAIExtractionFailed)
	}
	if len(images) == 0 || len(images) > storage.MaxReceiptImages {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: invalid number of receipt images", domain.ErrAIExtractionFailed)
	}

	endpoint := p.BaseURL + "/chat/completions"
	contentParts := []map[string]any{{
		"type": "text",
		"text": "Tất cả ảnh thuộc cùng một giao dịch. Đọc các trang và đối chiếu ảnh hóa đơn với ảnh thanh toán. Chỉ lấy tổng tiền của cả giao dịch một lần, không cộng trùng, không chia tiền. Trả về đúng 1 JSON object.",
	}}
	for _, img := range images {
		if len(img.Bytes) == 0 {
			return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: empty receipt image", domain.ErrAIExtractionFailed)
		}
		dataURL := "data:" + img.MimeType + ";base64," + base64.StdEncoding.EncodeToString(img.Bytes)
		contentParts = append(contentParts, map[string]any{
			"type": "image_url", "image_url": map[string]string{"url": dataURL},
		})
	}

	reqPayload := map[string]any{
		"model":       p.Model,
		"stream":      false,
		"temperature": 0,
		"messages": []map[string]any{
			{
				"role":    "system",
				"content": buildExtractionSystemPrompt(categories),
			},
			{
				"role":    "user",
				"content": contentParts,
			},
		},
	}

	bodyBytes, err := json.Marshal(reqPayload)
	if err != nil {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: marshal AI request: %v", domain.ErrAIExtractionFailed, err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: build AI HTTP request: %v", domain.ErrAIExtractionFailed, err)
	}
	req.Header.Set("Content-Type", "application/json")
	if p.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+p.APIKey)
	}

	resp, err := p.HTTPClient.Do(req)
	if err != nil {
		if p.Logf != nil {
			p.Logf("receipt AI request failed")
		}
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: AI gateway request failed", domain.ErrAIExtractionFailed)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, maxAIResponseBytes))
	if err != nil {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: read AI response: %v", domain.ErrAIExtractionFailed, err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		if p.Logf != nil {
			p.Logf("receipt AI returned HTTP %d", resp.StatusCode)
		}
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: AI gateway HTTP %d", domain.ErrAIExtractionFailed, resp.StatusCode)
	}

	content, err := extractChatCompletionContent(respBody)
	if err != nil {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: %v", domain.ErrAIExtractionFailed, err)
	}

	// An upstream response can echo request headers. Never persist a reflected key.
	if p.APIKey != "" && strings.Contains(content, p.APIKey) {
		return domain.ReceiptExtractionResult{}, nil, fmt.Errorf("%w: unsafe AI response", domain.ErrAIExtractionFailed)
	}
	return ParseExtractionJSON(content)
}

func buildExtractionSystemPrompt(categories []domain.Category) string {
	var expenseNames, incomeNames []string
	for _, cat := range categories {
		name := strings.TrimSpace(cat.Name)
		if name == "" {
			continue
		}
		switch cat.Type {
		case domain.TransactionTypeExpense:
			expenseNames = append(expenseNames, name)
		case domain.TransactionTypeIncome:
			incomeNames = append(incomeNames, name)
		}
	}

	var b strings.Builder
	b.WriteString("You extract Vietnamese personal finance receipts and bank transfer screenshots into strict JSON.\n")
	b.WriteString("Return ONLY a single JSON object with keys: type, amount_vnd, category_hint, merchant_or_counterparty, counterparty_bank, counterparty_account, occurred_at, note, confidence.\n")
	b.WriteString("Rules:\n")
	b.WriteString("- type: \"expense\" or \"income\".\n")
	b.WriteString("- amount_vnd: strictly positive integer in VND (no decimals, no commas, no currency symbols).\n")
	b.WriteString("- counterparty_bank: short recipient bank/wallet code if visible on transfer screenshot (e.g. \"TCB\", \"VCB\", \"MB\", \"BIDV\", \"VPBANK\", \"TPBANK\", \"ACB\", \"MOMO\"), or \"\" if not applicable/not visible.\n")
	b.WriteString("- counterparty_account: FULL recipient bank account number or wallet account string visible on transfer screenshot (no spaces or dashes), or \"\" if not applicable/not visible.\n")
	b.WriteString("- occurred_at: RFC3339 timestamp with +07:00 offset if visible on receipt, or \"\" if not visible.\n")
	b.WriteString("- note: always return \"\". The user enters this field manually.\n")
	b.WriteString("- confidence: float between 0.0 and 1.0.\n")
	if len(expenseNames) > 0 {
		b.WriteString("- Available expense categories: " + strings.Join(expenseNames, ", ") + ".\n")
	}
	if len(incomeNames) > 0 {
		b.WriteString("- Available income categories: " + strings.Join(incomeNames, ", ") + ".\n")
	}
	return b.String()
}

func extractChatCompletionContent(respBody []byte) (string, error) {
	var envelope struct {
		Choices []struct {
			Message struct {
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(respBody, &envelope); err != nil {
		return "", fmt.Errorf("invalid chat completions JSON envelope")
	}
	if len(envelope.Choices) == 0 {
		return "", fmt.Errorf("chat completions response contained no choices")
	}

	raw := bytes.TrimSpace(envelope.Choices[0].Message.Content)
	if len(raw) == 0 || bytes.Equal(raw, []byte("null")) {
		return "", fmt.Errorf("chat completions message content is empty")
	}

	var asString string
	if err := json.Unmarshal(raw, &asString); err == nil {
		return asString, nil
	}

	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if err := json.Unmarshal(raw, &parts); err == nil {
		var sb strings.Builder
		for _, part := range parts {
			if part.Text != "" {
				sb.WriteString(part.Text)
			}
		}
		if sb.Len() > 0 {
			return sb.String(), nil
		}
	}

	return "", fmt.Errorf("unsupported chat completions content format")
}

func stripMarkdownCodeFence(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if !strings.HasPrefix(trimmed, "```") {
		return trimmed
	}

	firstNewline := strings.IndexByte(trimmed, '\n')
	if firstNewline == -1 {
		return strings.TrimSpace(strings.Trim(trimmed, "`"))
	}
	body := trimmed[firstNewline+1:]
	if closing := strings.LastIndex(body, "```"); closing >= 0 {
		body = body[:closing]
	}
	return strings.TrimSpace(body)
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 || utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:maxRunes])
}
