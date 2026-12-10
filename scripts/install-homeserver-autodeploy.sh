#!/usr/bin/env bash
# Installs the HomeServer auto-deploy timer (systemd --user or cron fallback) and graphify hooks.
# Safe to re-run (idempotent). Never installs Android SDK, JDK, or Gradle.
set -euo pipefail

REPO_DIR="${BILLBOX_REPO_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
cd "$REPO_DIR"

chmod +x \
  "$REPO_DIR/scripts/homeserver-autodeploy.sh" \
  "$REPO_DIR/scripts/install-homeserver-autodeploy.sh" \
  "$REPO_DIR/scripts/install-graphify-hook.sh"

# Install graphify git hooks when graphifyy is available in user Python environment.
for py in python3 python; do
  if command -v "$py" >/dev/null 2>&1 && "$py" -c "import graphify" >/dev/null 2>&1; then
    sh "$REPO_DIR/scripts/install-graphify-hook.sh" || true
    break
  fi
done

if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  USER_SYSTEMD_DIR="${HOME}/.config/systemd/user"
  mkdir -p "$USER_SYSTEMD_DIR"

  cat >"$USER_SYSTEMD_DIR/billbox-autodeploy.service" <<EOF
[Unit]
Description=BillBox HomeServer Auto-Deploy from origin/main
After=network-online.target

[Service]
Type=oneshot
WorkingDirectory=$REPO_DIR
ExecStart=/usr/bin/env bash $REPO_DIR/scripts/homeserver-autodeploy.sh
EOF

  cat >"$USER_SYSTEMD_DIR/billbox-autodeploy.timer" <<EOF
[Unit]
Description=Run BillBox HomeServer Auto-Deploy every 5 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
Persistent=true
Unit=billbox-autodeploy.service

[Install]
WantedBy=timers.target
EOF

  systemctl --user daemon-reload
  systemctl --user enable --now billbox-autodeploy.timer
  if command -v loginctl >/dev/null 2>&1; then
    loginctl enable-linger "$USER" >/dev/null 2>&1 || true
  fi

  echo "Installed systemd --user timer: billbox-autodeploy.timer (every 5 minutes)."
  systemctl --user list-timers billbox-autodeploy.timer --no-pager || true
  exit 0
fi

# Fallback: idempotent user crontab entry
CRON_TAG="# billbox-autodeploy"
CRON_LINE="*/5 * * * * cd \"$REPO_DIR\" && /usr/bin/env bash \"$REPO_DIR/scripts/homeserver-autodeploy.sh\" >> /tmp/billbox-autodeploy.log 2>&1 $CRON_TAG"
EXISTING_CRON="$(crontab -l 2>/dev/null | grep -v "$CRON_TAG" || true)"
{
  if [ -n "$EXISTING_CRON" ]; then
    printf '%s\n' "$EXISTING_CRON"
  fi
  printf '%s\n' "$CRON_LINE"
} | crontab -

echo "Installed user crontab entry ($CRON_TAG) checking origin/main every 5 minutes."
