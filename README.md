# BillBox

Private, self-hosted personal expense tracker with AI receipt extraction, strict zero-peek multi-user privacy, hybrid NVMe + Google Drive receipt storage, and an Android Capacitor app.

## Architecture Highlights

- **Ultra-lightweight Pure-Go Backend (`backend/`):** Single `CGO_ENABLED=0` binary (~25 MB RAM on HomeServer) using `chi/v5`, `pgx/v5`, and embedded static frontend assets via `go:embed`.
- **Strict Tenant Isolation (Zero-Peek Privacy):** Every financial query is scoped by `user_id`. Admins manage accounts and email invites only and cannot inspect any other user's transactions or receipts.
- **PostgreSQL Multi-Schema Isolation:** Uses `DB_SCHEMA` (`billbox_test` for local/test, `billbox_prod` for production) on Supabase PostgreSQL with automatic simple-protocol support for `:6543` transaction pooling.
- **Hybrid Receipt Storage:** Client-side WebP compression → 90-day HomeServer NVMe hot cache → background sync to Google Drive (`gog drive`) → transparent cold-storage reload.
- **React 19 + TypeScript + Tailwind + Capacitor (`web/`):** Mobile-first web SPA and Android client (`app.ducanh.billbox`) built exclusively on the Windows Laptop.

## Repository Map

| Path | Purpose |
| :--- | :--- |
| [AGENTS.md](AGENTS.md) | 2-machine boundary, PowerShell rules, verification checklist |
| [CODING_STANDARDS.md](CODING_STANDARDS.md) | Privacy, integer VND, multi-schema, `CGO_ENABLED=0`, and Git rules |
| [GLOSSARY.md](GLOSSARY.md) | Canonical domain entities and state machines |
| [docs/SPEC.md](docs/SPEC.md) | Product specification, DDL, REST API, AI JSON contract & testing seams |
| [docs/ANDROID_DEBUG_GUIDE.md](docs/ANDROID_DEBUG_GUIDE.md) | Windows Laptop-only Android APK debug guide |
| [docs/DEPLOYMENT_HOMESERVER.md](docs/DEPLOYMENT_HOMESERVER.md) | HomeServer Docker Compose, `9router`, `gog` & Cloudflare Tunnel guide |
| [docs/wiki/index.md](docs/wiki/index.md) | Historical architecture decision records |
| `backend/` | Pure-Go API server, migrations & `webdist` embed bridge |
| `web/` | React 19 + Vite + TypeScript + TailwindCSS + Capacitor client |
| `scripts/` | Windows PowerShell helper scripts (`dev-local.ps1`, `build-apk-debug.ps1`) |

## Quickstart (Windows Laptop — PowerShell 5.1)

```powershell
# 1. Install and verify web client
pnpm.cmd --dir web install
pnpm.cmd --dir web run typecheck
pnpm.cmd --dir web run build

# 2. Run Go unit tests and build pure-Go binary
$env:CGO_ENABLED='0'; go -C backend test -v ./...
$env:CGO_ENABLED='0'; go -C backend build ./cmd/billbox

# 3. Start local dev servers (Go API on :8095 + Vite dev server on :5173)
.\scripts\dev-local.ps1
```

See [docs/DEPLOYMENT_HOMESERVER.md](docs/DEPLOYMENT_HOMESERVER.md) for production Docker Compose deployment on HomeServer (`127.0.0.1:8095`).
