# AGENTS.md — BillBox Operational Guide

This repository (`github.com/DucAnh28/Bill_Box`) contains **BillBox**, a private self-hosted personal expense tracker with AI receipt extraction, strict zero-peek tenant isolation, hybrid NVMe + Google Drive receipt storage, and an Android Capacitor mobile client.

Always read [CODING_STANDARDS.md](CODING_STANDARDS.md), [GLOSSARY.md](GLOSSARY.md), [docs/conventions/git.md](docs/conventions/git.md), and [docs/wiki/index.md](docs/wiki/index.md) before making architectural or data-layer changes. Read [docs/ui/design-direction.md](docs/ui/design-direction.md) before any UI work (web or mobile).

---

## 1. Strict 2-Machine Boundary

BillBox is developed and operated across two strictly separated machines. Respect this boundary in every script, doc, and deployment decision:

| Machine | Workspace Path | Responsibility | Tooling Rules |
| :--- | :--- | :--- | :--- |
| **Laptop Windows** (Primary Dev & Android Build Host) | `D:\Workspace\PersonalProject\Bill_Box` | Primary development, unit & integration testing, PR authoring, and **exclusive** machine for Android `.apk` debug builds. | `JAVA_HOME=$env:USERPROFILE\.jdks\jbr-21.0.11`, `ANDROID_HOME=D:\Programs\SDK`. No local C compiler (`gcc` / `cl.exe`) — always use `CGO_ENABLED=0`. |
| **HomeServer** (Production Runtime Host) | `/home/ducanh/.openclaw/workspace/projects-github/Bill_Box` | Production runtime executing the ~25 MB RAM `CGO_ENABLED=0` Go binary connected to shared PostgreSQL on the `postgres_shared` network via Docker Compose on `127.0.0.1:8095`, exposed via Cloudflare Zero Trust Tunnel (`billbox.ducanhdev2k.dpdns.org`). Integrates with local `9router` (`:20128`) and `gog` (`gmail` + `drive`). | **NEVER** install or configure Android SDK, JDK, or Gradle on HomeServer. |

---

### Backend Run and Debug in OpenIDEA (Windows laptop)

Start the test backend from the **Bill_Box** project in OpenIDEA through its MCP so the user can follow the logs in **Run** or inspect breakpoints in **Debug**. If OpenIDEA tools are missing from the agent's tool list, connect the MCP client using `D:\Download\OpenIDEA\openidea.exe --mcp-stdio --project D:\Workspace\PersonalProject\Bill_Box`. Check `get_workspace_roots` before launching.

- **Run** — Use `run_command` for a visible Run tab. The existing S23+ test run is named `_agent_BillBox-S23-Test` and uses laptop port `18100`. Check its status before starting another instance.
- **Debug** — Use `xdebug_get_debugger_status` to reuse the active session, or launch **BillBox Backend (debug)** with `xdebug_start_debugger_session`. If the local configuration is missing, create a Go configuration with the Delve adapter, working directory `backend`, command `go run ./cmd/billbox`, and the repository-root `.env` as its env file. Set `CGO_ENABLED=0`, `DB_SCHEMA=billbox_test`, and `PORT=18101`. OpenIDEA stores this configuration in the git-ignored `.openidea/run.local.toml`.
- **S23+** — Keep the app's USB API URL at `http://127.0.0.1:8095`. For Debug use `adb -s <serial> reverse tcp:8095 tcp:18101`; for the Run tab use laptop port `18100`. Get the serial with `adb devices -l` and verify the route from the phone with `adb -s <serial> shell curl -fsS http://127.0.0.1:8095/api/v1/health`. While the debugger is running, expect `dbSchema=billbox_test` and `dbConnected=true`.
- **Receipt upload breakpoint** — Before starting Debug, set a breakpoint on the `receiptSvc.UploadReceipt(...)` call in `backend/internal/httpapi/receipt_handlers.go`. After switching ports, reopen the app to start a fresh connection, then upload the image from the phone. Confirm the stop with `xdebug_control_session` (`WAIT_FOR_PAUSE`). In `xdebug_get_threads`, find the goroutine named `httpapi.handleUploadReceipt.func1` and pass its current ID to `xdebug_get_stack`. When the user wants to inspect the request, leave that session paused.

## 2. Git, Commit & PR Rules

Full specification: [docs/conventions/git.md](docs/conventions/git.md) and [.github/pull_request_template.md](.github/pull_request_template.md).

- **Default branch:** `main` (always fetch & rebase onto `origin/main` before opening a PR; merge via PR).
- **Branch naming (Conventional Branch 1.1.0):** Use `<type>/<kebab-case-description>` from `main`:
  - `feature/<desc>` (new features, e.g., `feature/phase1-auth-db`, `feature/receipt-ai-worker`)
  - `bugfix/<desc>` (bug fixes, e.g., `bugfix/ledger-390px-overflow`)
  - `hotfix/<desc>` (urgent production fixes), `release/v<x.y.z>`, `chore/<desc>` (docs, infra, config, refactor)
  - Validate before push: `node scripts/check-branch-name.mjs`.
- **Commit style (Conventional Commits):** `<type>(<scope>): <clear description>`:
  - `feat(...)` MUST clearly explain what feature/flow was added (plus body for multi-file changes).
  - `fix(...)` (on `bugfix/` or `hotfix/`) MUST state specifically **what bug was fixed** and why (no generic `fix bug` messages).
  - Other valid types: `refactor`, `perf`, `test`, `docs`, `chore`, `build`, `ci`, `style`, `revert`.
- **Pull Request requirements:** Follow [.github/pull_request_template.md](.github/pull_request_template.md) — write clear Before -> After explanations, include real verification results, and **embed rendered screenshots (`docs/screens/...` via `?raw=true`) whenever UI changes** (including `390px` captures for mobile/responsive changes, checking UI font rules against [docs/ui/design-direction.md](docs/ui/design-direction.md)).
- **UTF-8 & font check on commits/PRs:** On Windows PowerShell 5.1, pass Vietnamese commit/PR text via UTF-8 no-BOM files (`git commit -F`, `gh pr ... --body-file`, `gh api --input`) and verify with `node scripts/check-text-encoding.mjs --commit HEAD` and `--pr <number>` so no mojibake or `\b` escape corruption lands on GitHub.
- **Never commit secrets or artifacts:** Keep `.env`, `data/`, compiled Go binaries (`backend/billbox`, `backend/billbox.exe`), `web/node_modules/`, `web/dist/`, `web/android/app/build/`, `*.apk`, and copied SPA assets under `backend/webdist/` out of Git. Only `backend/webdist/embed.go` and `backend/webdist/placeholder.html` stay tracked inside `backend/webdist/`.

---

## 3. Critical Windows Laptop Command Rules (PowerShell 5.1)

When working on the Windows Laptop in PowerShell 5.1, follow these rules strictly:

1. **`pnpm.cmd` instead of `pnpm`:** Windows PowerShell ExecutionPolicy blocks `pnpm.ps1`. Always run `pnpm.cmd` (for example, `pnpm.cmd --dir web install`, `pnpm.cmd --dir web run typecheck`, `pnpm.cmd --dir web run build`).
2. **PowerShell 5.1 Chaining:** Do NOT use POSIX `&&` or `||`. Use `;` and check `$LASTEXITCODE` / `$?`.
3. **Pure-Go Only (`CGO_ENABLED=0`):** No `gcc` or `cl.exe` exists on the laptop. Set `$env:CGO_ENABLED='0'` for every Go command (`go test`, `go build`, `go mod tidy`). Never introduce CGO-dependent Go packages (no `mattn/go-sqlite3`, `chai2010/webp`, `h2non/bimg`, etc.).
4. **Android debug APK builds are laptop-only. Release APKs are built and published by GitHub Actions.** For debug APKs, Use `scripts/build-apk-debug.ps1`, which resolves `JAVA_HOME=$env:USERPROFILE\.jdks\jbr-21.0.11` and `ANDROID_HOME=D:\Programs\SDK`.
5. **UTF-8 Commit & PR Text:** Never pass accented Vietnamese strings directly in PowerShell 5.1 CLI flags (`git commit -m`, `gh pr create --body`). Always use UTF-8 no-BOM files (`git commit -F`, `gh pr ... --body-file`) and run `node scripts/check-text-encoding.mjs`.

---

## 4. Directory Layout

```text
Bill_Box/
├── .github/
│   └── pull_request_template.md # Required PR structure + UI screenshot rule
├── AGENTS.md                   # This operational handbook
├── CLAUDE.md                   # Concise pointer for Claude/LLM agents
├── CODING_STANDARDS.md         # Non-negotiable engineering & security rules
├── GLOSSARY.md                 # Domain entities, enums & state machines
├── .env.example                # Documented runtime configuration template
├── Dockerfile                  # Multi-stage Node + CGO_ENABLED=0 Go + Alpine build
├── docker-compose.yml          # HomeServer compose: billbox (127.0.0.1:8095) on postgres_shared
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
│   ├── conventions/git.md      # Branching, commit, PR & UTF-8 checking rules
│   ├── ui/                     # Design direction + runnable UI prototype (not production code)
│   ├── screens/                # Desktop & mobile UI screenshots for docs/PRs
│   ├── ANDROID_DEBUG_GUIDE.md
│   ├── DEPLOYMENT_HOMESERVER.md
│   └── wiki/
└── scripts/                    # Helper scripts (.ps1 / .sh / .mjs)
    ├── check-branch-name.mjs
    ├── check-text-encoding.mjs
    ├── dev-local.ps1
    └── build-apk-debug.ps1
```

---

## 5. Verification Commands (Run Before Opening or Updating a PR)

Run from the repository root on Windows PowerShell 5.1:

```powershell
# 1. Branch & UTF-8 text checks
node scripts/check-branch-name.mjs
node scripts/check-text-encoding.mjs --commit HEAD

# 2. Frontend install, strict typecheck, and production build
pnpm.cmd --dir web install
pnpm.cmd --dir web run typecheck
pnpm.cmd --dir web run build

# 3. Backend unit tests and pure-Go build
$env:CGO_ENABLED='0'; go -C backend test -v ./...
$env:CGO_ENABLED='0'; go -C backend build ./cmd/billbox
```

After opening or updating a PR, verify PR text/font encoding with `node scripts/check-text-encoding.mjs --pr <number>`. Verify `git status` is clean of build artifacts (delete any temporary `backend/billbox.exe` after verifying the build) before committing.

---

## 6. Knowledge Graph (graphify)

`graphify-out/` (graph.html, GRAPH_REPORT.md, graph.json) is a local, git-ignored knowledge graph of the repo. Query it before broad codebase searches.

- **Auto-refresh:** git hooks rebuild the graph after commit/checkout/merge. Hooks are not committed, so install once per machine: Laptop Windows `.\scripts\install-graphify-hook.ps1`; HomeServer `sh scripts/install-graphify-hook.sh` (needs `python3 -m pip install --user graphifyy` first).
- **Code only:** the hook re-extracts changed *code* files for free. After changing docs or screenshots (`docs/`, `*.md`, `docs/screens/`), run `/graphify --update` (this uses the LLM and costs tokens).
- Never commit `graphify-out/`.
