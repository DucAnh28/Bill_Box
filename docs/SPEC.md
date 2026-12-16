# BillBox Product & Technical Specification (`docs/SPEC.md`)

## 1. Problem Statement

Tracking personal income and expenses across Vietnamese bank transfers (VietQR, MB, VCB, Techcombank, Momo, etc.) and paper receipts fails in practice for three reasons:
1. **Manual data entry friction:** Typing amounts, merchants, timestamps, and categories every day causes users to abandon logging within weeks.
2. **Privacy & cloud lock-in:** Commercial expense apps either store private financial histories on third-party servers or mix household accounts without strict isolation.
3. **Storage & RAM bloat on self-hosted hardware:** Storing uncompressed phone screenshots (3–8 MB each) fills HomeServer NVMe storage quickly, while heavy JVM/Node/Python stacks waste limited server RAM.

## 2. Solution

**BillBox** is a self-hosted personal expense tracker engineered for low resource footprint (~25 MB RAM pure-Go single binary), zero-peek privacy, and 1-tap AI receipt capture:
- **Zero-Peek Multi-User Privacy:** Every member logs in via email invite and sees strictly their own categories, transactions, receipts, and charts. Even `admin` accounts cannot read another member's financial data.
- **1-Tap AI Capture:** Users share a bank transfer screenshot directly from Android (or snap a paper receipt), the client compresses it to lightweight WebP before upload, and an async worker sends it to the configured vision model to create a `draft_ai` transaction ready for 1-tap confirmation.
- **Hybrid 90-Day Hot Cache + Cold Drive Storage:** Recent receipts load instantly from HomeServer NVMe (`hot_local`/`synced`), sync in the background to Google Drive via `gog drive`, and purge local copies after `HOT_RETENTION_DAYS` (`cold_drive_only`) with transparent on-demand reload.
- **Client-Side Habit Support:** Local Android daily reminder notifications keep the logging habit alive without Firebase/FCM backend complexity.

---

## 3. User Stories

1. **US-01 (Invite Activation):** As an invited member, I want to open my 48-hour email invite link and set my display name and password, so that my account is activated securely without sharing plaintext credentials.
2. **US-02 (Member Login & Session):** As a registered member, I want to log in with my email and password and receive a JWT session, so that I can access my personal expense ledger across Web and Android.
3. **US-03 (Strict Personal Dashboard):** As a member, I want my dashboard totals, monthly cashflow charts, categories, and transactions to reflect exclusively my own records, so that no other user's data ever leaks into my view.
4. **US-04 (Zero-Peek Admin Boundary):** As a member, I want system administrators to be technically unable to query my transactions, balances, or receipt images, so that my personal spending remains completely private.
5. **US-05 (Admin User & Invite Management):** As an admin, I want to issue new email invites, revoke pending invites, and enable or disable user accounts, so that I can manage who has access to BillBox without viewing their financial records.
6. **US-06 (Custom Categories):** As a member, I want to create, edit, and delete my own `income` and `expense` categories (starting from sensible defaults), so that my spending taxonomy matches my life.
7. **US-07 (Manual Income & Expense Entry):** As a member, I want to manually record an integer-VND income or expense transaction with category, merchant/counterparty, timestamp, and note, so that cash transactions without receipts are captured accurately.
8. **US-08 (Android Share-Target Capture):** As an Android user, I want to tap "Share -> BillBox" on a bank transfer screenshot right after paying, so that the receipt is uploaded without manually opening the app first.
9. **US-09 (Camera & Gallery Upload):** As a web or Android user, I want to capture a paper receipt with my camera or select an image from my gallery, so that physical and digital receipts use the same fast flow.
10. **US-10 (Client-Side WebP Compression):** As a user on mobile data, I want the client to resize and compress receipt images to WebP before uploading, so that uploads finish in under a second and server disk usage stays tiny.
11. **US-11 (Async AI Categorization & Draft Queue):** As a member, I want uploaded receipts to be processed asynchronously by AI into `draft_ai` transactions with predicted type, integer VND amount, category hint, merchant, timestamp, and confidence score, so that I never wait on a spinner during upload.
12. **US-12 (1-Tap Review & Confirmation):** As a member, I want to review `draft_ai` transactions side-by-side with the receipt image, edit any field if needed, and confirm them in one tap (`draft_ai` -> `confirmed`), so that my ledger stays accurate with minimal effort.
13. **US-13 (Failed Job Recovery):** As a member, I want to see when a `ReceiptJob` fails and either retry AI extraction or convert the attachment manually into a transaction, so that no receipt is silently lost.
14. **US-14 (Hybrid Hot/Cold Storage):** As a self-hoster, I want receipt images to serve instantaneously from HomeServer NVMe for 90 days while syncing to Google Drive in the background and pruning local files after 90 days, so that HomeServer SSD space never fills up.
15. **US-15 (Transparent Cold Receipt Reload):** As a member viewing an older transaction whose image is `cold_drive_only`, I want the server to stream the attachment transparently from Google Drive (after verifying my ownership), so that historical receipts remain viewable seamlessly.
16. **US-16 (Daily Local Android Reminder):** As an Android user, I want to configure a daily local notification reminder time on my phone, so that I remember to review `draft_ai` items and log cash expenses each evening.

---

## 4. Database Schema (PostgreSQL in `DB_SCHEMA`)

All tables are created unqualified inside the configured `DB_SCHEMA` (`billbox_test` or `billbox_prod`) via `search_path = "<DB_SCHEMA>,public"`. This DDL mirrors [`backend/internal/db/migrations/001_init_schema.sql`](../backend/internal/db/migrations/001_init_schema.sql) exactly:

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    invited_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_invites_email ON user_invites (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_user_invites_expires_at ON user_invites (expires_at);

CREATE TABLE IF NOT EXISTS categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    icon TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_user_type_name
    ON categories (user_id, type, LOWER(name));
CREATE INDEX IF NOT EXISTS idx_categories_user_type
    ON categories (user_id, type);

CREATE TABLE IF NOT EXISTS attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    storage_state TEXT NOT NULL DEFAULT 'hot_local'
        CHECK (storage_state IN ('hot_local', 'synced', 'cold_drive_only')),
    local_rel_path TEXT NOT NULL DEFAULT '',
    drive_file_id TEXT NOT NULL DEFAULT '',
    mime_type TEXT NOT NULL,
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    sha256 TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    synced_at TIMESTAMPTZ,
    purged_local_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_attachments_storage_created
    ON attachments (storage_state, created_at);
CREATE INDEX IF NOT EXISTS idx_attachments_user_created
    ON attachments (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    status TEXT NOT NULL DEFAULT 'confirmed'
        CHECK (status IN ('draft_ai', 'confirmed')),
    amount_vnd BIGINT NOT NULL CHECK (amount_vnd > 0),
    merchant_or_counterparty TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    occurred_at TIMESTAMPTZ NOT NULL,
    attachment_id UUID REFERENCES attachments(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_occurred
    ON transactions (user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_user_type
    ON transactions (user_id, type);
CREATE INDEX IF NOT EXISTS idx_transactions_user_status
    ON transactions (user_id, status);

CREATE TABLE IF NOT EXISTS receipt_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    attachment_id UUID NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'succeeded', 'failed')),
    ai_raw_json JSONB,
    error_message TEXT NOT NULL DEFAULT '',
    attempts INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_receipt_jobs_status_created
    ON receipt_jobs (status, created_at);
CREATE INDEX IF NOT EXISTS idx_receipt_jobs_user_created
    ON receipt_jobs (user_id, created_at DESC);
```

---

## 5. REST API Contracts (`/api/v1/*`)

All authenticated endpoints expect `Authorization: Bearer <jwt>`. Unknown `/api/*` paths always return `404` JSON (`{"error":"not_found"}`).

### 5.1. Health (Implemented in Phase 0)
- **`GET /api/v1/health`** (public)
  - Response `200 OK`:
    ```json
    {
      "status": "ok",
      "app": "BillBox",
      "dbSchema": "billbox_test",
      "dbConnected": false
    }
    ```

### 5.2. Authentication (Phase 1)
- **`POST /api/v1/auth/login`** (public) — Body: `{ "email": "...", "password": "..." }` → `200 OK`: `{ "token": "...", "user": { ... } }`
- **`POST /api/v1/auth/accept-invite`** (public) — Body: `{ "token": "...", "displayName": "...", "password": "..." }` → `201 Created`: `{ "token": "...", "user": { ... } }`
- **`GET /api/v1/auth/me`** (authenticated) → `200 OK`: `{ "user": { "id", "email", "displayName", "role", "status" } }`

### 5.3. Admin Account & Invite Management (Phase 1 — Zero-Peek Enforced)
Requires `role == "admin"`. Never touches `categories`, `transactions`, `attachments`, or `receipt_jobs`.
- **`POST /api/v1/admin/invites`** — Body: `{ "email": "..." }` → `201 Created` (creates 48h SHA-256 hashed invite and triggers email delivery).
- **`GET /api/v1/admin/invites`** — Lists invites (id, email, invitedBy, expiresAt, acceptedAt, createdAt).
- **`DELETE /api/v1/admin/invites/{id}`** — Revokes an unaccepted invite.
- **`GET /api/v1/admin/users`** — Lists user accounts (id, email, displayName, role, status, createdAt).
- **`PATCH /api/v1/admin/users/{id}`** — Updates user `status` (`active` | `disabled`) or `role` (`admin` | `member`).

### 5.4. Categories (Phase 2 — User-Scoped)
- **`GET /api/v1/categories`** — Optional query `?type=income|expense`. Returns only authenticated user's categories.
- **`POST /api/v1/categories`** — Body: `{ "name", "type", "icon", "color" }` → `201 Created`.
- **`PATCH /api/v1/categories/{id}`** — Updates caller-owned category.
- **`DELETE /api/v1/categories/{id}`** — Deletes caller-owned category (transactions keep `category_id = NULL`).

### 5.5. Transactions, Counterparty Memory & Dashboard Summary (Phase 2 — User-Scoped)
- **`GET /api/v1/transactions`** — Query params: `from`, `to`, `type`, `status`, `categoryId` (hoặc `uncategorized`), `q` (tìm theo đối tác, ghi chú, ngân hàng hoặc số tài khoản nhận), `limit`, `cursor`. Returns `{ "transactions": [...], "nextCursor": "..." }` scoped to authenticated user.
- **`POST /api/v1/transactions`** — Body: `{ "type", "amountVnd", "categoryId", "merchantOrCounterparty", "counterpartyBank", "counterpartyAccount", "note", "occurredAt", "status" }` → `201 Created`. Validates `amountVnd > 0` and caller ownership of `categoryId`; if `status == "confirmed"` and full `counterpartyAccount` is present, updates user's `counterparty_rules` with the latest edited category & counterparty label and automatically syncs any remaining `draft_ai` transactions belonging to the same user and account.
- **`PATCH /api/v1/transactions/{id}`** — Edits caller-owned fields (supports `"categoryId": null`, `counterpartyBank`, `counterpartyAccount`) and/or transitions `draft_ai` → `confirmed`, updating `counterparty_rules` to the caller's most recent edit and auto-syncing matching unconfirmed `draft_ai` rows of that same user.
- **`DELETE /api/v1/transactions/{id}`** — Deletes caller-owned transaction (`204 No Content`).
- **`GET /api/v1/counterparty-rules/lookup`** — Query params: `type` (`expense` | `income`), `bank`, `account`. Returns caller's most recently used learned counterparty rule `{ "rule": { ... } }` (`null` if none; strictly user-scoped).
- **`GET /api/v1/dashboard/summary`** — Optional query `?month=YYYY-MM` (Asia/Ho_Chi_Minh). Returns confirmed integer-VND totals (`confirmedIncomeVnd`, `confirmedExpenseVnd`, `netCashflowVnd`), separate `draftCount`/`draftTotalVnd`, zero-filled 6-month `cashflow6m`, and `expenseByCategory` for the caller.

### 5.6. Receipts & Attachments (Phase 3 — User-Scoped)
- **`POST /api/v1/receipts/upload`** — Repeat the multipart `file` field for 1–5 ordered WebP, JPEG or PNG images, up to 10 MiB per request. The optional `splitCount` defaults to 1. One upload creates one job. The `202` response includes `attachment` for the first page, `attachments` for the full group and `job`.
- **`POST /api/v1/transactions`** and **`PATCH /api/v1/transactions/{id}`** also accept multipart requests with the original JSON in `transaction` and repeated `file` fields. These writes append images without AI and enforce five images per transaction. Responses include the first `attachmentId` and ordered `attachmentIds`.
- For a shared expense, PATCH with `receiptTotalVnd` and `splitCount` (2–1000 people including the owner). The backend derives `amountVnd` as the personal share rounded up to the next whole đồng. Each person must have at least 1 ₫. To pay alone, send `splitCount: 1` and `amountVnd` without a receipt total. Income is always recorded in full.
- **`GET /api/v1/receipt-jobs`** includes `aiConfigured` and, when enabled, `aiDestination` with the origin, model and a digest of the destination. The client automatically includes the current ID as the multipart `aiDestination` field on upload or as the JSON `aiDestination` property on retry. A stale destination returns `409 ai_changed`. The worker never forwards a queued job to a different destination. Upload and retry return `503 ai_unconfigured` until the administrator configures AI.
- **`GET /api/v1/receipt-jobs/{id}`** — Returns job status (`pending` | `processing` | `succeeded` | `failed`), linked `transactionId`, and error info if caller owns the job.
- **`GET /api/v1/attachments/{id}/file`** — Verifies ownership (`user_id == caller`). Streams file from local NVMe if `hot_local`/`synced`, or fetches transparently via `DriveSyncer` if `cold_drive_only`.

---

## 6. AI Extraction JSON Contract

Administrators use **Cài đặt → AI đọc hóa đơn**. `GET /api/v1/settings/ai` returns `baseUrl`, `model` and `hasApiKey`. PATCH takes `baseUrl`, `model` and an optional `apiKey`. Omit the key to keep it or send an empty string to clear it. Changing the address requires replacing or clearing an existing key. External gateways require HTTPS. Settings apply to all accounts on the server.

The worker sends all selected images in one OpenAI-compatible Chat Completions request. The model returns the full transaction amount before splitting. Expected extraction format follows.

```json
{
  "type": "expense",
  "amount_vnd": 65000,
  "category_hint": "Ăn uống",
  "merchant_or_counterparty": "Highlands Coffee",
  "counterparty_bank": "TCB",
  "counterparty_account": "19036868123456",
  "occurred_at": "2026-12-09T09:15:00+07:00",
  "note": "Cà phê sáng qua VietQR",
  "confidence": 0.94
}
```

Validation & enrichment rules before creating a `draft_ai` transaction:
- `type` MUST be `"income"` or `"expense"`.
- `amount_vnd` MUST be an integer `> 0`.
- `counterparty_bank` & `counterparty_account` are optional (normalized uppercase/de-spaced; full recipient account preserved without masking). When `counterparty_account` matches a previously confirmed rule owned by the same user, the worker prioritizes the user's most recently confirmed `category_id` and friendly `merchant_or_counterparty` label (`suggestionSource = "account_memory"`).
- `occurred_at` MUST parse as RFC 3339 (falls back to upload timestamp only if explicitly absent, with lowered confidence).
- `confidence` MUST be in `[0.0, 1.0]`.

---

## 7. Testing Seams

BillBox is structured around explicit seams so automated tests remain fast, deterministic, and safe against production data:

1. **Schema-Isolated DB Seam (`internal/db`):** Integration tests connect to `DB_SCHEMA=billbox_test` (or a unique per-run test schema validated by `config.ValidateSchemaName`), guaranteeing zero touch on `billbox_prod`.
2. **HTTP Router, Auth & Tenant Isolation Seam (`internal/httpapi`):** Handlers are mounted on an injectable `http.Handler` tested in-process via `net/http/httptest`. Cross-tenant tests assert that User B receives `404` when requesting User A's transaction, category, receipt job, or attachment IDs, and that `admin` JWTs cannot access user financial data.
3. **External Dependency Interfaces (Mockable in Unit Tests):**
   - `ReceiptAiProvider` — abstracts calls to the configured vision API so receipt worker tests run offline with canned JSON and malformed-payload edge cases.
   - `DriveSyncer` — abstracts `gog drive` CLI upload/download/purge operations so hybrid storage state transitions (`hot_local` → `synced` → `cold_drive_only`) are tested without touching real Google Drive.
   - `Mailer` — abstracts `gog gmail` primary delivery and SMTP fallback so invite flows verify token hashing and expiry without sending real emails.
