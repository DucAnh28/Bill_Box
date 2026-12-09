# CODING_STANDARDS.md — BillBox Engineering & Security Rules

Every pull request in BillBox must satisfy the five rules below without exception.

---

## Rule 1 — Strict Tenant Isolation (Zero-Peek Privacy)

BillBox is designed so each household/team member's financial records remain strictly private — even from administrators.

- Every repository, service, or query function that reads or mutates `categories`, `transactions`, `attachments`, or `receipt_jobs` **MUST** accept `userID domain.UserID` (or `uuid.UUID`) as its **first domain parameter immediately after `context.Context`**, e.g.:
  ```go
  func (r *TransactionRepo) ListByMonth(ctx context.Context, userID domain.UserID, year, month int) ([]domain.Transaction, error)
  ```
- Every SQL `SELECT`, `UPDATE`, and `DELETE` against user-owned tables **MUST** include `WHERE user_id = $1` (or equivalent joined ownership predicate). Never authorize solely in Go memory after fetching unscoped rows.
- **Admin Zero-Peek Boundary:** Admin endpoints (`/api/v1/admin/*`) are strictly limited to user account lifecycle and invite management (`users`, `user_invites`). Admin APIs **MUST NEVER** expose endpoints, queries, exports, or debug views that inspect another user's transactions, balances, categories, receipt jobs, or receipt images.
- Attachment file serving (`GET /api/v1/attachments/:id/file`) **MUST** verify `attachment.user_id == authenticatedUserID` before reading local disk or fetching from Google Drive.

---

## Rule 2 — Integer Money Only

- All monetary amounts in PostgreSQL, Go, JSON payloads, and TypeScript **MUST** represent integer Vietnamese Dong (VND).
- PostgreSQL columns **MUST** use `BIGINT NOT NULL CHECK (amount_vnd > 0)`.
- Go domain models and DTOs **MUST** use `int64` (`AmountVND int64`).
- **NEVER** use `float32`, `float64`, `REAL`, `DOUBLE PRECISION`, or `NUMERIC` for VND money values. (Floating-point is allowed only for non-monetary metadata such as AI extraction `confidence`.)

---

## Rule 3 — PostgreSQL Multi-Schema Isolation

BillBox shares a single Supabase PostgreSQL project across test and production environments using dedicated schemas (`billbox_test` and `billbox_prod`).

- **NEVER** hardcode `public.` in SQL migrations or application queries.
- All application tables live unqualified inside the configured `DB_SCHEMA`, selected via `RuntimeParams["search_path"] = "<DB_SCHEMA>,public"` so `public` extensions such as `gen_random_uuid()` remain accessible while every BillBox table resolves inside `DB_SCHEMA`.
- Before constructing `CREATE SCHEMA IF NOT EXISTS` or setting `search_path`, `DB_SCHEMA` **MUST** pass strict validation against:
  ```regex
  ^[a-z_][a-z0-9_]{0,62}$
  ```
  and be identifier-quoted with `pgx.Identifier{schema}.Sanitize()`.
- When connecting through Supabase Transaction Pooler (`:6543`) or when `DB_SIMPLE_PROTOCOL=true`, `pgxpool` **MUST** enable `pgx.QueryExecModeSimpleProtocol` to avoid prepared-statement collisions across pooled connections.

---

## Rule 4 — `CGO_ENABLED=0` Pure-Go Single Binary

- All backend Go code and third-party dependencies **MUST** compile cleanly with `CGO_ENABLED=0` on both `windows/amd64` (Laptop) and `linux/amd64` (HomeServer Docker).
- **NEVER** add CGO-dependent packages (e.g., `github.com/mattn/go-sqlite3`, `github.com/chai2010/webp`, `github.com/h2non/bimg`, `github.com/disintegration/...` wrappers requiring `libvips`/`libwebp`).
- Image compression to WebP happens **client-side** in the browser / Capacitor WebView (Canvas / WebP encoder) before upload, keeping the Go server pure-Go and under ~25 MB RAM.

---

## Rule 5 — Quality & Git Discipline

- Follow **Conventional Commits** (`feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`, `chore(scope): ...`, `refactor(scope): ...`, `test(scope): ...`).
- Never commit secrets (`.env`, JWT secrets, API keys, service tokens), real personal receipt images, compiled binaries, `node_modules`, `web/dist`, or `*.apk` files.
- Before opening or updating any PR, all of the following checks **MUST** pass:
  1. `pnpm.cmd --dir web run typecheck` (TypeScript `strict: true`, zero errors)
  2. `pnpm.cmd --dir web run build`
  3. `$env:CGO_ENABLED='0'; go -C backend test -v ./...`
  4. `$env:CGO_ENABLED='0'; go -C backend build ./cmd/billbox`
