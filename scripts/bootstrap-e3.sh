#!/usr/bin/env bash
# Bootstrap the LunarShield auto-patch + release job on e3.
#
# Run this ON e3 as the `home` user (it uses sudo for package/unit install).
# It is idempotent.
#
# Required env:
#   GITHUB_REPO=owner/name
#   GH_TOKEN=ghp_... / gho_...        (repo scope; used by `gh release create`)
# Optional env:
#   REPO_URL=...                      (git clone source; default below)
#   INSTALL_DIR=/home/home/lunarshield
#   SCHEDULE="06:00 18:00"            (two runs/day; the box is off 03:00–05:00)
#   SUDO_PASSWORD=...                 (required if sudo prompts on e3)
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/Coder-soft/lunarshield.git}"
INSTALL_DIR="${INSTALL_DIR:-$HOME/lunarshield}"
GITHUB_REPO="${GITHUB_REPO:?set GITHUB_REPO=owner/name}"
GH_TOKEN="${GH_TOKEN:?set GH_TOKEN to a token with repo scope}"

say() { printf '\n== %s\n' "$*"; }

say "installing system packages (squashfs-tools, gh, git)"
echo "$SUDO_PASSWORD" | sudo -S -p "" apt-get update -qq
echo "$SUDO_PASSWORD" | sudo -S -p "" apt-get install -y -qq squashfs-tools gh git curl ca-certificates

say "fetching repository"
if [ -d "$INSTALL_DIR/.git" ]; then
  git -C "$INSTALL_DIR" fetch --depth=1 origin
  git -C "$INSTALL_DIR" reset --hard origin/HEAD
else
  rm -rf "$INSTALL_DIR"
  git clone --depth=1 "$REPO_URL" "$INSTALL_DIR"
fi

say "sanity checks"
command -v mksquashfs
command -v gh
node -v
cd "$INSTALL_DIR"
node scripts/lunar-release.mjs --check >/dev/null
echo "update feed reachable"

say "writing /etc/lunarshield.env"
sudo tee /etc/lunarshield.env >/dev/null <<EOF
GH_TOKEN=${GH_TOKEN}
GITHUB_REPO=${GITHUB_REPO}
LUNARSHIELD_DIR=${INSTALL_DIR}
EOF
sudo chmod 600 /etc/lunarshield.env
sudo chown root:root /etc/lunarshield.env

say "installing systemd units"
sudo tee /etc/systemd/system/lunarshield-update.service >/dev/null <<EOF
[Unit]
Description=LunarShield: patch new Lunar Client builds and publish a GitHub release
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=home
Group=home
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=/etc/lunarshield.env
ExecStartPre=-/usr/bin/git -C ${INSTALL_DIR} pull --ff-only
ExecStart=/usr/bin/node ${INSTALL_DIR}/scripts/lunar-release.mjs --publish --repo \${GITHUB_REPO}
TimeoutStartSec=5400
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
EOF

sudo tee /etc/systemd/system/lunarshield-update.timer >/dev/null <<EOF
[Unit]
Description=Daily LunarShield update check

[Timer]
OnCalendar=*-*-* 06:00:00
OnCalendar=*-*-* 18:00:00
Persistent=true
RandomizedDelaySec=900
Unit=lunarshield-update.service

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now lunarshield-update.timer

say "done"
systemctl list-timers lunarshield-update.timer --no-pager || true
echo
echo "Run a first check now with:"
echo "  sudo systemctl start lunarshield-update.service && journalctl -u lunarshield-update -n 50 --no-pager"
