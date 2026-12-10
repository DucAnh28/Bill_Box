# ADR: Go + React/Capacitor + Supabase Multi-Schema Stack

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decision Maker:** Anh Đức Anh

## Decision

On 2026-12-09, anh Đức Anh decided to build BillBox on a three-part stack:
1. **Backend:** Pure-Go (`CGO_ENABLED=0`) single binary using `chi/v5` and `pgx/v5`, serving both `/api/v1/*` and the compiled web SPA embedded via `go:embed`.
2. **Frontend & Mobile:** React 19, Vite, TypeScript (`strict: true`), TailwindCSS, wrapped with Capacitor (`app.ducanh.billbox`) for Android distribution.
3. **Database:** Supabase PostgreSQL with dedicated schema isolation (`DB_SCHEMA=billbox_test` for local/test and `DB_SCHEMA=billbox_prod` for production), enabling `pgx.QueryExecModeSimpleProtocol` when targeting Supabase Transaction Pooler (`:6543`).

## Rationale

- **Low HomeServer RAM footprint:** A pure-Go binary runs at ~25 MB RAM inside an Alpine container, leaving HomeServer capacity free for other self-hosted services (`9router`, OpenClaw, tunnels).
- **Windows Laptop compatibility without C toolchains:** Enforcing `CGO_ENABLED=0` avoids requiring `gcc` or `cl.exe` on Windows while guaranteeing identical static cross-compilation for `linux/amd64`.
- **Single codebase for Web + Android:** React + Capacitor lets the same UI run in browsers and as an installable Android APK supporting `ACTION_SEND` share targets, camera capture, and local daily reminder notifications.
- **Cost-efficient isolated environments:** Using `DB_SCHEMA` inside an existing Supabase PostgreSQL project cleanly separates test data (`billbox_test`) from production (`billbox_prod`) without provisioning separate database instances, while strict regex validation (`^[a-z_][a-z0-9_]{0,62}$`) prevents SQL injection during schema setup.

## Consequences

- Every Go dependency introduced in the repository must be pure-Go (`CGO_ENABLED=0`).
- All SQL migrations and queries must omit `public.` prefixes and rely on `search_path = "<DB_SCHEMA>,public"`.
- Monetary amounts are stored strictly as positive `BIGINT` (`int64` VND) to eliminate floating-point rounding bugs.
