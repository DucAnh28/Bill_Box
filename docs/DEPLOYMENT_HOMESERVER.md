# BillBox HomeServer Deployment Guide (`docs/DEPLOYMENT_HOMESERVER.md`)

> **Machine Boundary:** HomeServer (`/home/ducanh/.openclaw/workspace/projects-github/Bill_Box`) runs the production pure-Go Docker container only. Never install Android SDK, JDK, or Gradle on HomeServer.

---

## 1. Runtime Architecture on HomeServer

- **Container:** Single `alpine:3.21` non-root container running the statically linked `CGO_ENABLED=0` Go binary (`/bin/billbox`) with embedded React SPA assets (~25 MB RAM idle).
- **Port Binding:** Bound strictly to loopback `127.0.0.1:8095:8095` (never `0.0.0.0:8095`). External ingress passes exclusively through Cloudflare Zero Trust Tunnel.
- **Public Hostname:** `https://billbox.ducanhdev2k.dpdns.org` → Cloudflare Tunnel → `http://127.0.0.1:8095`.
- **Database:** Supabase PostgreSQL using `DB_SCHEMA=billbox_prod` (with `DB_SIMPLE_PROTOCOL=true` auto-enabled on Transaction Pooler port `:6543`).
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

Edit `.env` with production values:

```env
PORT=8095
APP_BASE_URL=https://billbox.ducanhdev2k.dpdns.org

DATABASE_URL=postgresql://<user>:<pass>@<supabase-pooler-host>:6543/postgres?sslmode=require
DB_SCHEMA=billbox_prod
DB_SIMPLE_PROTOCOL=true

JWT_SECRET=<generate-64-byte-hex-secret>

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
# Pull latest main branch
git pull origin main

# Build multi-stage image (Node builds web/dist -> Go CGO_ENABLED=0 embeds it -> Alpine runtime)
docker compose build

# Start or recreate the service in detached mode
docker compose up -d

# Check container health and memory usage
docker compose ps
docker stats --no-stream billbox

# Smoke check local health endpoint
curl -s http://127.0.0.1:8095/api/v1/health
```

Expected health response when connected to Supabase `billbox_prod`:
```json
{"status":"ok","app":"BillBox","dbSchema":"billbox_prod","dbConnected":true}
```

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

