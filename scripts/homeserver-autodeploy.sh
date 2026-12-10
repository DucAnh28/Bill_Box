#!/usr/bin/env bash
# Auto-deploys new commits pushed/merged to main on the HomeServer host.
# Intended to run periodically via systemd --user timer or cron; never installs Android/JDK tooling.
set -euo pipefail

export PATH="${HOME}/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH:-}"

REPO_DIR="${BILLBOX_REPO_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
REMOTE="${BILLBOX_REMOTE:-origin}"
BRANCH="${BILLBOX_BRANCH:-main}"
HEALTH_URL="${BILLBOX_HEALTH_URL:-http://127.0.0.1:8095/api/v1/health}"
LOCK_FILE="${BILLBOX_LOCK_FILE:-/tmp/billbox-autodeploy.lock}"

expected_sha="${1:-}"
exec 9>"$LOCK_FILE"
if ! flock -w 600 9; then
  echo "[billbox-autodeploy] another deployment is already in progress; exiting."
  exit 1
fi

cd "$REPO_DIR"

if [ ! -d ".git" ]; then
  echo "[billbox-autodeploy] error: $REPO_DIR is not a git repository." >&2
  exit 1
fi

current_branch="$(git rev-parse --abbrev-ref HEAD)"
if [ "$current_branch" != "$BRANCH" ]; then
  echo "[billbox-autodeploy] refusing to deploy: current branch is '$current_branch', expected '$BRANCH'." >&2
  exit 1
fi

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "[billbox-autodeploy] refusing to deploy: tracked files have uncommitted local changes." >&2
  exit 1
fi

git fetch --prune "$REMOTE" "$BRANCH"
old_sha="$(git rev-parse HEAD)"
remote_sha="$(git rev-parse "${REMOTE}/${BRANCH}")"

if [ -n "$expected_sha" ] && [ "$expected_sha" != "$remote_sha" ]; then
  echo "[billbox-autodeploy] main moved past the verified commit; skipping superseded deployment."
  exit 0
fi

if [ "$old_sha" = "$remote_sha" ]; then
  exit 0
fi

echo "[billbox-autodeploy] updating $BRANCH: ${old_sha:0:7} -> ${remote_sha:0:7}"

rollback_deploy() {
  echo "[billbox-autodeploy] failure detected! rolling back to ${old_sha:0:7}..." >&2
  git reset --hard "$old_sha"
  docker compose up -d --build --remove-orphans || true
}

if ! git merge --ff-only "$remote_sha"; then
  echo "[billbox-autodeploy] fast-forward failed." >&2
  exit 1
fi

if ! docker compose build; then
  rollback_deploy
  exit 1
fi

if ! docker compose up -d --remove-orphans; then
  rollback_deploy
  exit 1
fi

healthy=0
for _ in $(seq 1 20); do
  if resp="$(curl -fsS --max-time 4 "$HEALTH_URL" 2>/dev/null || true)"; then
    if echo "$resp" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' &&
      echo "$resp" | grep -Eq '"dbConnected"[[:space:]]*:[[:space:]]*true'; then
      healthy=1
      break
    fi
  fi
  sleep 3
done

if [ "$healthy" -ne 1 ]; then
  echo "[billbox-autodeploy] health check failed at $HEALTH_URL after 60s." >&2
  docker compose logs --tail=60 >&2 || true
  rollback_deploy
  exit 1
fi

echo "[billbox-autodeploy] deploy succeeded at $(git rev-parse --short HEAD)."

for py in python3 python; do
  if command -v "$py" >/dev/null 2>&1 && "$py" -c "import graphify" >/dev/null 2>&1; then
    "$py" -m graphify update . >/dev/null 2>&1 || true
    break
  fi
done
