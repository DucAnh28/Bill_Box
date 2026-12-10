# BillBox HomeServer Deployment Guide (`docs/DEPLOYMENT_HOMESERVER.md`)

> **Machine Boundary:** HomeServer (`/home/ducanh/.openclaw/workspace/projects-github/Bill_Box`) runs the production pure-Go Docker container only. Never install Android SDK, JDK, or Gradle on HomeServer.

---

## 1. Runtime Architecture on HomeServer

- **Container:** Single `alpine:3.21` non-root container running the statically linked `CGO_ENABLED=0` Go binary (`/bin/billbox`) with embedded React SPA assets (~25 MB RAM idle).
- **Port Binding:** Bound strictly to loopback `127.0.0.1:8095:8095` (never `0.0.0.0:8095`). External ingress passes exclusively through Cloudflare Zero Trust Tunnel.
- **Public Hostname:** `https://billbox.ducanhdev2k.dpdns.org` → Cloudflare Tunnel → `http://127.0.0.1:8095`.
- **Database:** Self-hosted `postgres:19-alpine` container (`billbox-postgres`) persisted in Docker volume `billbox_pgdata` mounted at `/var/lib/postgresql` (PostgreSQL 18+/19 official layout). The PostgreSQL port stays internal to Docker Compose (not published to host) and uses `POSTGRES_DB=billbox`, `POSTGRES_USER=billbox`, `DB_SCHEMA=billbox_prod`, and `DB_SIMPLE_PROTOCOL=false`. (If pointing HomeServer at an external Supabase pooler instead, set `DATABASE_URL=...:6543/...` and `DB_SIMPLE_PROTOCOL=true`.)
- **AI Gateway (`9router`):** Local OpenAI-compatible proxy on port `20128` (`AI_BASE_URL=http://host.docker.internal:20128/v1` or host networking, `AI_MODEL=gemini/gemini-3.5-flash-lite`).
- **Email & Cold Storage (`gog`):** Uses host `gog` CLI (`gog gmail` for invite emails, `gog drive` for background cold receipt sync and on-demand reload under `GDRIVE_ROOT_FOLDER=BillBox`).

---

## 2. Environment Setup

On HomeServer:

```bash
cd /home/ducanh/.openclaw/workspace/projects-github/Bill_Box
cp .env.example .env
chmod 600 .env
```

Edit `.env` with production values (keep `POSTGRES_PASSWORD` URL-safe, e.g., generated via `openssl rand -hex 24`, and `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` for the initial admin account on first boot):

```env
PORT=8095
APP_BASE_URL=https://billbox.ducanhdev2k.dpdns.org

# Self-hosted Docker Postgres (billbox-postgres)
POSTGRES_IMAGE=postgres:19-alpine
POSTGRES_DB=billbox
POSTGRES_USER=billbox
POSTGRES_PASSWORD=<openssl-rand-hex-24>
DATABASE_URL=
DB_SCHEMA=billbox_prod
DB_SIMPLE_PROTOCOL=false

JWT_SECRET=<openssl-rand-hex-32>
JWT_TTL_HOURS=168
SEED_ADMIN_EMAIL=<your-admin-email>
SEED_ADMIN_PASSWORD=<strong-password-for-first-boot>
SEED_ADMIN_NAME=Duc Anh

AI_BASE_URL=http://host.docker.internal:20128/v1
AI_MODEL=gemini/gemini-3.5-flash-lite
AI_API_KEY=<9router-key-if-required>

UPLOAD_DIR=/app/data/uploads
HOT_RETENTION_DAYS=90
GOG_BIN=gog
GDRIVE_ROOT_FOLDER=BillBox
```

> **Note on `9router` and `gog` connectivity from Docker:**
> - `docker-compose.yml` includes `extra_hosts: ["host.docker.internal:host-gateway"]` so the container can reach `9router` on `http://host.docker.internal:20128/v1` (ensure `9router` listens on the Docker bridge IP or use `network_mode: host` if `9router` binds strictly to `127.0.0.1`).
> - When Phase 1/3 `gog` integration is enabled in production, mount the host `gog` binary and authenticated config directory read-only/read-write as required into the container, or run a companion host wrapper.

---

## 3. Build, Deploy & Verify

```bash
# Pull latest main branch & latest Postgres patch image
git pull --ff-only origin main
docker compose pull postgres

# Build BillBox image (Node builds web/dist -> Go CGO_ENABLED=0 embeds it -> Alpine runtime)
docker compose build

# Start postgres (initializes billbox user/DB & waits healthy) then billbox in detached mode
docker compose up -d

# Check container health and memory usage
docker compose ps
docker stats --no-stream billbox billbox-postgres

# Smoke check local health endpoint
curl -s http://127.0.0.1:8095/api/v1/health
```

Expected health response once PostgreSQL is healthy and `billbox_prod` migrations have run:
```json
{"status":"ok","app":"BillBox","dbSchema":"billbox_prod","dbConnected":true}
```

### Backup & Minor Image Updates

- **Backup logical SQL dump:** `docker compose exec -T postgres pg_dump -U billbox -d billbox > "billbox-backup-$(date +%F).sql"`
- **Apply minor Postgres security patches cleanly:** `docker compose pull postgres && docker compose up -d postgres` (never jump major PostgreSQL versions blindly without `pg_dumpall` / `pg_upgrade` migration).

---

## 4. Cloudflare Zero Trust Tunnel Routing

Add a Public Hostname ingress rule in Cloudflare Zero Trust pointing to HomeServer's local loopback listener:

- **Hostname:** `billbox.ducanhdev2k.dpdns.org`
- **Service Type:** `HTTP`
- **URL:** `http://127.0.0.1:8095`

After saving the tunnel rule, verify external reachability:

```bash
curl -fsS https://billbox.ducanhdev2k.dpdns.org/api/v1/health
```

---

## 5. Auto-Deploy on Merge to `main` & Graphify Auto-Refresh

HomeServer can poll `origin/main` every 5 minutes, rebuild the single binary Docker container when new commits land, verify `/api/v1/health` (`status: ok` and `dbConnected: true`), automatically roll back to the previous commit if build or health verification fails, and keep the local knowledge graph updated.

Install once on HomeServer (after merging or pulling `scripts/install-homeserver-autodeploy.sh`):

```bash
cd /home/ducanh/.openclaw/workspace/projects-github/Bill_Box && git pull --ff-only origin main && bash scripts/install-homeserver-autodeploy.sh
```

What `scripts/install-homeserver-autodeploy.sh` does:
1. Installs Graphify git hooks via `scripts/install-graphify-hook.sh` if `graphify` is installed (`python3 -m pip install --user graphifyy`).
2. Installs a `systemd --user` timer (`billbox-autodeploy.timer`, running every 5 minutes) or an idempotent user `crontab` fallback executing `scripts/homeserver-autodeploy.sh`.
3. Never installs Android SDK, JDK, or Gradle on HomeServer.

To trigger an immediate deploy check manually on HomeServer:

```bash
bash /home/ducanh/.openclaw/workspace/projects-github/Bill_Box/scripts/homeserver-autodeploy.sh
```

