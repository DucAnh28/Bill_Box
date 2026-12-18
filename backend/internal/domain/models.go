package domain

import (
	"time"

	"github.com/google/uuid"
)

// UserID identifies the owner of every tenant-scoped record.
type UserID = uuid.UUID

type Role string

const (
	RoleAdmin  Role = "admin"
	RoleMember Role = "member"
)

type UserStatus string

const (
	UserStatusActive   UserStatus = "active"
	UserStatusDisabled UserStatus = "disabled"
)

type TransactionType string

const (
	TransactionTypeIncome  TransactionType = "income"
	TransactionTypeExpense TransactionType = "expense"
)

type TransactionStatus string

const (
	TransactionStatusDraftAI   TransactionStatus = "draft_ai"
	TransactionStatusConfirmed TransactionStatus = "confirmed"
)

type SuggestionSource string

const (
	SuggestionSourceNone          SuggestionSource = ""
	SuggestionSourceAccountMemory SuggestionSource = "account_memory"
	SuggestionSourceAIHint        SuggestionSource = "ai_hint"
)

type ReceiptJobStatus string

const (
	ReceiptJobStatusPending    ReceiptJobStatus = "pending"
	ReceiptJobStatusProcessing ReceiptJobStatus = "processing"
	ReceiptJobStatusSucceeded  ReceiptJobStatus = "succeeded"
	ReceiptJobStatusFailed     ReceiptJobStatus = "failed"
)

type AttachmentStorageState string

const (
	AttachmentStorageHotLocal      AttachmentStorageState = "hot_local"
	AttachmentStorageSynced        AttachmentStorageState = "synced"
	AttachmentStorageColdDriveOnly AttachmentStorageState = "cold_drive_only"
)

type User struct {
	ID           UserID     `json:"id"`
	Email        string     `json:"email"`
	DisplayName  string     `json:"displayName"`
	PasswordHash string     `json:"-"`
	Role         Role       `json:"role"`
	Status       UserStatus `json:"status"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
}

type UserInvite struct {
	ID         uuid.UUID  `json:"id"`
	Email      string     `json:"email"`
	InvitedBy  UserID     `json:"invitedBy"`
	TokenHash  string     `json:"-"`
	ExpiresAt  time.Time  `json:"expiresAt"`
	AcceptedAt *time.Time `json:"acceptedAt,omitempty"`
	CreatedAt  time.Time  `json:"createdAt"`
}

type BiometricSession struct {
	ID          uuid.UUID `json:"id"`
	UserID      UserID    `json:"userId"`
	TokenHash   string    `json:"-"`
	DeviceLabel string    `json:"deviceLabel"`
	ExpiresAt   time.Time `json:"expiresAt"`
	LastUsedAt  time.Time `json:"lastUsedAt"`
	CreatedAt   time.Time `json:"createdAt"`
}

type Category struct {
	ID        uuid.UUID       `json:"id"`
	UserID    UserID          `json:"userId"`
	Name      string          `json:"name"`
	Type      TransactionType `json:"type"`
	Icon      string          `json:"icon"`
	Color     string          `json:"color"`
	IsDefault bool            `json:"isDefault"`
	CreatedAt time.Time       `json:"createdAt"`
}

type Attachment struct {
	ID            uuid.UUID              `json:"id"`
	UserID        UserID                 `json:"userId"`
	StorageState  AttachmentStorageState `json:"storageState"`
	LocalRelPath  string                 `json:"-"`
	DriveFileID   string                 `json:"driveFileId,omitempty"`
	MimeType      string                 `json:"mimeType"`
	ByteSize      int64                  `json:"byteSize"`
	SHA256        string                 `json:"sha256,omitempty"`
	CreatedAt     time.Time              `json:"createdAt"`
	SyncedAt      *time.Time             `json:"syncedAt,omitempty"`
	PurgedLocalAt *time.Time             `json:"purgedLocalAt,omitempty"`
}

type Transaction struct {
	ID                     uuid.UUID         `json:"id"`
	UserID                 UserID            `json:"userId"`
	CategoryID             *uuid.UUID        `json:"categoryId,omitempty"`
	Type                   TransactionType   `json:"type"`
	Status                 TransactionStatus `json:"status"`
	AmountVND              int64             `json:"amountVnd"`
	MerchantOrCounterparty string            `json:"merchantOrCounterparty"`
	CounterpartyBank       string            `json:"counterpartyBank,omitempty"`
	CounterpartyAccount    string            `json:"counterpartyAccount,omitempty"`
	SuggestionSource       SuggestionSource  `json:"suggestionSource,omitempty"`
	Note                   string            `json:"note"`
	OccurredAt             time.Time         `json:"occurredAt"`
	AttachmentIDs          []string          `json:"attachmentIds,omitempty"`
	SplitCount             int               `json:"splitCount"`
	ReceiptTotalVND        *int64            `json:"receiptTotalVnd,omitempty"`
	AttachmentID           *uuid.UUID        `json:"attachmentId,omitempty"`
	CreatedAt              time.Time         `json:"createdAt"`
	UpdatedAt              time.Time         `json:"updatedAt"`
}

// CounterpartyRule stores user-learned category and friendly counterparty defaults for an account number.
type CounterpartyRule struct {
	ID                  uuid.UUID       `json:"id"`
	UserID              UserID          `json:"userId"`
	Type                TransactionType `json:"type"`
	CounterpartyBank    string          `json:"counterpartyBank,omitempty"`
	CounterpartyAccount string          `json:"counterpartyAccount"`
	CategoryID          *uuid.UUID      `json:"categoryId,omitempty"`
	PreferredMerchant   string          `json:"preferredMerchant,omitempty"`
	HitCount            int             `json:"hitCount"`
	LastUsedAt          time.Time       `json:"lastUsedAt"`
	CreatedAt           time.Time       `json:"createdAt"`
	UpdatedAt           time.Time       `json:"updatedAt"`
}

type ReceiptJob struct {
	AIDestination string           `json:"-"`
	SplitCount    int              `json:"splitCount"`
	ID            uuid.UUID        `json:"id"`
	UserID        UserID           `json:"userId"`
	AttachmentID  uuid.UUID        `json:"attachmentId"`
	TransactionID *uuid.UUID       `json:"transactionId,omitempty"`
	Status        ReceiptJobStatus `json:"status"`
	ErrorMessage  string           `json:"errorMessage,omitempty"`
	Attempts      int              `json:"attempts"`
	CreatedAt     time.Time        `json:"createdAt"`
	UpdatedAt     time.Time        `json:"updatedAt"`
}

// ReceiptExtractionResult matches the strict AI extraction JSON contract from 9router.
type ReceiptExtractionResult struct {
	Type                   TransactionType `json:"type"`
	AmountVND              int64           `json:"amount_vnd"`
	CategoryHint           string          `json:"category_hint"`
	MerchantOrCounterparty string          `json:"merchant_or_counterparty"`
	CounterpartyBank       string          `json:"counterparty_bank,omitempty"`
	CounterpartyAccount    string          `json:"counterparty_account,omitempty"`
	OccurredAt             string          `json:"occurred_at"`
	Note                   string          `json:"note"`
	Confidence             float64         `json:"confidence"`
}
