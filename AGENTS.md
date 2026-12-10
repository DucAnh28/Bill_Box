# AGENTS.md — BillBox Operational Guide

This repository (`github.com/DucAnh28/Bill_Box`) contains **BillBox**, a private self-hosted personal expense tracker with AI receipt extraction, strict zero-peek tenant isolation, hybrid NVMe + Google Drive receipt storage, and an Android Capacitor mobile client.

Always read [CODING_STANDARDS.md](CODING_STANDARDS.md), [GLOSSARY.md](GLOSSARY.md), and [docs/wiki/index.md](docs/wiki/index.md) before making architectural or data-layer changes. Read [docs/ui/design-direction.md](docs/ui/design-direction.md) before any UI work (web or mobile).

---

## 1. Strict 2-Machine Boundary

BillBox is developed and operated across two strictly separated machines. Respect this boundary in every script, doc, and deployment decision:

| Machine | Workspace Path | Responsibility | Tooling Rules |
| :--- | :--- | :--- | :--- |
| **Laptop Windows** (Primary Dev & Android Build Host) | `D:\Workspace\PersonalProject\Bill_Box` | Primary development, unit & integration testing, PR authoring, and **exclusive** machine for Android `.apk` debug builds. | `JAVA_HOME=$env:USERPROFILE\.jdks\jbr-21.0.11`, `ANDROID_HOME=D:\Programs\SDK`. No local C compiler (`gcc` / `cl.exe`) — always use `CGO_ENABLED=0`. |
| **HomeServer** (Production Runtime Host) | `/home/ducanh/.openclaw/workspace/projects-github/Bill_Box` | Production runtime executing the ~25 MB RAM `CGO_ENABLED=0` Go binary via Docker Compose on `127.0.0.1:8095`, exposed via Cloudflare Zero Trust Tunnel (`billbox.ducanhdev2k.dpdns.org`). Integrates with local `9router` (`:20128`) and `gog` (`gmail` + `drive`). | **NEVER** install or configure Android SDK, JDK, or Gradle on HomeServer. |

---

## 2. Git & Branching Rules

- **Default branch:** `main`.
- **Feature branches:** Create focused branches from `main` (e.g., `feat/phase0-foundation`, `feat/phase1-auth-db`, `fix/...`).
- **Commit style:** Conventional Commits (`feat(...)`, `fix(...)`, `docs(...)`, `chore(...)`, `refactor(...)`, `test(...)`).
- **Never commit secrets or artifacts:** Keep `.env`, `data/`, compiled Go binaries (`backend/billbox`, `backend/billbox.exe`), `web/node_modules/`, `web/dist/`, `web/android/app/build/`, `*.apk`, and copied SPA assets under `backend/webdist/` out of Git. Only `backend/webdist/embed.go` and `backend/webdist/placeholder.html` stay tracked inside `backend/webdist/`.

---

## 3. Critical Windows Laptop Command Rules (PowerShell 5.1)

When working on the Windows Laptop in PowerShell 5.1, follow these rules strictly:

1. **`pnpm.cmd` instead of `pnpm`:** Windows PowerShell ExecutionPolicy blocks `pnpm.ps1`. Always run `pnpm.cmd` (for example, `pnpm.cmd --dir web install`, `pnpm.cmd --dir web run typecheck`, `pnpm.cmd --dir web run build`).
2. **PowerShell 5.1 Chaining:** Do NOT use POSIX `&&` or `||`. Use `;` and check `$LASTEXITCODE` / `$?`.
3. **Pure-Go Only (`CGO_ENABLED=0`):** No `gcc` or `cl.exe` exists on the laptop. Set `$env:CGO_ENABLED='0'` for every Go command (`go test`, `go build`, `go mod tidy`). Never introduce CGO-dependent Go packages (no `mattn/go-sqlite3`, `chai2010/webp`, `h2non/bimg`, etc.).
4. **Android APK Builds Are Laptop-Only:** Use `scripts/build-apk-debug.ps1`, which resolves `JAVA_HOME=$env:USERPROFILE\.jdks\jbr-21.0.11` and `ANDROID_HOME=D:\Programs\SDK`.

---

## 4. Directory Layout

```text
Bill_Box/
├── AGENTS.md                   # This operational handbook
├── CLAUDE.md                   # Concise pointer for Claude/LLM agents
├── CODING_STANDARDS.md         # Non-negotiable engineering & security rules
├── GLOSSARY.md                 # Domain entities, enums & state machines
├── .env.example                # Documented runtime configuration template
├── Dockerfile                  # Multi-stage Node + CGO_ENABLED=0 Go + Alpine build
├── docker-compose.yml          # HomeServer single-service compose (127.0.0.1:8095)
├── backend/                    # Pure-Go single binary API + embedded SPA server
│   ├── cmd/billbox/            # Main entrypoint
│   ├── internal/
│   │   ├── config/             # Env loading & DB_SCHEMA validation
│   │   ├── db/                 # pgxpool connection, schema isolation & SQL migrations
│   │   ├── domain/             # Core domain types & enums
│   │   └── httpapi/            # chi/v5 HTTP router, API handlers & SPA fallback
│   └── webdist/                # go:embed bridge (placeholder.html tracked; dist ignored)
├── web/                        # React 19 + Vite + TypeScript + Tailwind + Capacitor
│   ├── src/
│   │   ├── types/              # API TypeScript contracts mirroring Go structs
│   │   └── App.tsx             # Mobile-first shell
│   └── capacitor.config.ts     # Capacitor config (app.ducanh.billbox)
├── docs/                       # Product spec, machine guides & decision wiki
│   ├── SPEC.md
│   ├── ui/                     # Design direction + runnable UI prototype (not production code)
│   ├── ANDROID_DEBUG_GUIDE.md
│   ├── DEPLOYMENT_HOMESERVER.md
│   └── wiki/
└── scripts/                    # Windows Laptop helper scripts (.ps1)
    ├── dev-local.ps1
    └── build-apk-debug.ps1
```

---

## 5. Verification Commands (Run Before Opening or Updating a PR)

Run from the repository root on Windows PowerShell 5.1:

```powershell
# 1. Frontend install, strict typecheck, and production build
pnpm.cmd --dir web install
pnpm.cmd --dir web run typecheck
pnpm.cmd --dir web run build

# 2. Backend unit tests and pure-Go build
$env:CGO_ENABLED='0'; go -C backend test -v ./...
$env:CGO_ENABLED='0'; go -C backend build ./cmd/billbox
```

Verify `git status` is clean of build artifacts (delete any temporary `backend/billbox.exe` after verifying the build) before committing.

---

## 6. Knowledge Graph (graphify)

`graphify-out/` (graph.html, GRAPH_REPORT.md, graph.json) is a local, git-ignored knowledge graph of the repo. Query it before broad codebase searches.

- **Auto-refresh:** git hooks rebuild the graph after commit/checkout/merge. Hooks are not committed, so install once per machine: Laptop Windows `.\scripts\install-graphify-hook.ps1`; HomeServer `sh scripts/install-graphify-hook.sh` (needs `python3 -m pip install --user graphifyy` first).
- **Code only:** the hook re-extracts changed *code* files for free. After changing docs or screenshots (`docs/`, `*.md`, `docs/screens/`), run `/graphify --update` (this uses the LLM and costs tokens).
- Never commit `graphify-out/`.