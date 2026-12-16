# GLOSSARY.md — BillBox Domain Model

Canonical terminology, entities, value objects, and state machines shared across the Go backend (`backend/internal/domain`), PostgreSQL schema (`001_init_schema.sql`), and React/TypeScript client (`web/src/types/api.ts`).

---

## Core Entities

### `User`
An authenticated person with a private financial workspace inside BillBox.
- **Fields:** `id` (`UUID`), `email` (unique, case-insensitive), `display_name`, `password_hash` (Argon2id/bcrypt), `role`, `status`, `created_at`, `updated_at`.
- **`Role` enum:**
  - `admin` — Can create/revoke `UserInvite` records and enable/disable `User` accounts. **Cannot** read or query any other user's financial data (Zero-Peek Privacy).
  - `member` — Standard user managing only their own categories, transactions, receipts, and attachments.
- **`UserStatus` enum:**
  - `active` — Permitted to log in and use API endpoints.
  - `disabled` — Login and active JWTs rejected immediately.

### `UserInvite`
A time-limited, single-use invitation issued by an `admin` to onboard a new `User` via email.
- **Fields:** `id` (`UUID`), `email`, `invited_by` (`UUID -> users.id`), `token_hash` (SHA-256 hex digest of raw invite token — plaintext token is never stored), `expires_at` (`created_at + 48h`), `accepted_at` (nullable timestamp), `created_at`.
- **Lifecycle:** `pending` (`accepted_at IS NULL AND expires_at > NOW()`) → `accepted` (`accepted_at IS NOT NULL`) or `expired` (`accepted_at IS NULL AND expires_at <= NOW()`).

### `Category`
A user-owned label used to group income or expense transactions.
- **Fields:** `id` (`UUID`), `user_id` (`UUID -> users.id`), `name`, `type` (`income` | `expense`), `icon`, `color`, `is_default`, `created_at`.
- **Uniqueness:** `(user_id, type, lower(name))` is unique per user.

### `Transaction`
A single monetary inflow or outflow owned by exactly one `User`. For a shared expense, `receipt_total_vnd` holds the full bill, `split_count` includes the owner and `amount_vnd` holds the owner's share rounded up to a whole đồng. Otherwise `split_count` is 1 and the receipt total is null.
- **Fields:** `id` (`UUID`), `user_id` (`UUID -> users.id`), `category_id` (nullable `UUID -> categories.id`), `type`, `status`, `amount_vnd` (`BIGINT > 0`), `merchant_or_counterparty`, `note`, `occurred_at` (`TIMESTAMPTZ`), `attachment_id` (nullable `UUID -> attachments.id`), `created_at`, `updated_at`.
- **`TransactionType` enum:**
  - `income` — Money received (salary, refund, transfer in).
  - `expense` — Money spent (food, bills, shopping, transfer out).
- **`TransactionStatus` enum:**
  - `draft_ai` — Automatically created by a succeeded `ReceiptJob`; awaits 1-tap user review/confirmation.
  - `confirmed` — Entered manually or approved by the user; included in confirmed totals/reports.

### `ReceiptJob`
An asynchronous AI extraction task for one transaction with one to five ordered images. Retries retain the images and requested split count.
- **Fields:** `id` (`UUID`), `user_id` (`UUID -> users.id`), `attachment_id` (`UUID -> attachments.id`), `transaction_id` (nullable `UUID -> transactions.id`), `status`, `ai_raw_json` (`JSONB`), `error_message`, `attempts`, `created_at`, `updated_at`.
- **`ReceiptJobStatus` state machine:**
  - `pending` → Initial state right after upload; queued for worker processing.
  - `processing` → Worker is calling `ReceiptAiProvider` (configured OpenAI-compatible vision API).
  - `succeeded` → Extraction valid; creates a `draft_ai` `Transaction` linked to the `Attachment`.
  - `failed` → Extraction failed or returned invalid payload; error recorded for user retry or manual entry.

### `Attachment`
The job and transaction retain the first attachment ID. Subsequent images reference it via `receipt_parent_id` with unique `receipt_position` values from 2 through 5. Each file has its own storage lifecycle.

Metadata tracking one of a user's uploaded receipt images across the hybrid local NVMe hot cache and Google Drive cold storage.
- **Fields:** `id` (`UUID`), `user_id` (`UUID -> users.id`), `storage_state`, `local_rel_path` (relative path under `UPLOAD_DIR`), `drive_file_id` (Google Drive file ID after sync), `mime_type` (typically `image/webp`), `byte_size` (`BIGINT > 0`), `sha256`, `created_at`, `synced_at`, `purged_local_at`.
- **`AttachmentStorageState` state machine:**
  - `hot_local` — Stored on HomeServer NVMe (`UPLOAD_DIR`); pending background upload to Google Drive.
  - `synced` — Present on both HomeServer NVMe hot cache AND Google Drive (`drive_file_id` populated). Served fast from local disk.
  - `cold_drive_only` — Local copy purged after `HOT_RETENTION_DAYS` (default 90 days) once `synced`; transparently streamed/re-cached from Google Drive via `gog drive` when requested.

### `BankDeposit`

A user-owned fixed-term bank deposit. Each term has an integer VND principal, an annual rate in basis points (520 means 5.20%), a start date and a maturity date. Interest estimates use actual days / 365, rounded to the nearest VND. Dates and the 09:00 Android maturity reminder use Vietnam time.

Maturity leaves the term pending until its owner confirms the actual interest and chooses to withdraw, renew the principal, or capitalize the interest. Confirmation posts positive actual interest once as confirmed income. A renewal also creates a new term starting on the confirmation date.

### `DailyReminder`
Client-side Android local notification preferences reminding the user to log daily expenses.
- **Scope:** Stored on-device (Preferences / Capacitor Storage) and scheduled locally via `@capacitor/local-notifications` — requires no Firebase/FCM server push infrastructure.
- **Fields:** `enabled` (`boolean`), `hour` (`0..23`), `minute` (`0..59`), `daysOfWeek` (optional subset).

---

## Value Objects & Shared Conventions

- **`AmountVND` (`int64` / `BIGINT`):** Strictly positive integer Vietnamese Dong (`> 0`). Direction (`income` vs `expense`) is represented by `TransactionType`, never by a negative amount.
- **`DB_SCHEMA`:** PostgreSQL schema identifier isolating environments (`billbox_test`, `billbox_prod`), matching `^[a-z_][a-z0-9_]{0,62}$`.
- **Timestamps:** Always stored as `TIMESTAMPTZ` in PostgreSQL and serialized as RFC 3339 UTC strings in JSON.
