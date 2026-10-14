#!/usr/bin/env bash
# Stand up a clean Ubuntu machine from nothing but a backup (tech.md §14 v11, T31 of
# docs/audit-v1.md without the move to Kazakhstan). The drill this proves: provision a throwaway
# instance, run this, time how long it takes to reach a healthy /healthz with the data back.
#
# Run as a user with sudo, from the repository checked out at the ref to deploy:
#   REF=main DEPLOY_PATH=/opt/shisha ./ops/bootstrap.sh
#
# Before running, by hand, because none of these are this script's to generate or copy
# (CLAUDE.md: credentials are the owner's to materialize, not an agent's):
#   mkdir -p "$DEPLOY_PATH" && cd "$DEPLOY_PATH"
#   write .env            (APP_ENV=prod and the rest, see README)
#   write .rclone.conf     (the rclone remote for Oracle Object Storage)
#   write .backup.env      (AGE_RECIPIENT, BACKUP_PREFIX, see ops/backup-db.sh)
#   write .age-identity    (the age private key, only when this box must restore, not just back up)
set -euo pipefail

REF="${REF:-main}"
DEPLOY_PATH="${DEPLOY_PATH:-/opt/shisha}"
REPO_URL="${REPO_URL:-$(git -C "$(dirname "$0")/.." remote get-url origin 2>/dev/null || true)}"

for f in .env .rclone.conf .backup.env; do
  test -f "$DEPLOY_PATH/$f" || { echo "bootstrap: missing $DEPLOY_PATH/$f, see the header of this script"; exit 1; }
done

if ! command -v docker >/dev/null; then
  echo "bootstrap: installing Docker"
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
  echo "bootstrap: Docker just installed, this shell has not picked up the new group yet."
  echo "bootstrap: log in again (or \`newgrp docker\`) and re-run this script to continue."
  exit 0
fi
if ! command -v age >/dev/null || ! command -v rclone >/dev/null || ! command -v git >/dev/null; then
  sudo apt-get update -y
  sudo apt-get install -y age rclone git
fi
command -v node >/dev/null || { curl -fsSL https://deb.nodesource.com/setup_24.x | sudo bash -; sudo apt-get install -y nodejs; }

BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT
git clone --depth 1 --branch "$REF" "$REPO_URL" "$BUILD_DIR"

echo "bootstrap: building the API image and the PWA from $REF"
docker build -t shisha-api:latest "$BUILD_DIR/server"
(cd "$BUILD_DIR/web" && npm ci && npm run build)

mkdir -p "$DEPLOY_PATH/web"
cp "$BUILD_DIR/docker-compose.yml" "$BUILD_DIR/Caddyfile" "$DEPLOY_PATH/"
rm -rf "$DEPLOY_PATH/web/dist"
cp -r "$BUILD_DIR/web/dist" "$DEPLOY_PATH/web/dist"
cp -r "$BUILD_DIR/ops" "$DEPLOY_PATH/ops"

cd "$DEPLOY_PATH"
docker compose up -d --wait postgres
echo "bootstrap: restoring the latest backup before this machine's first migrate"
DEPLOY_PATH="$DEPLOY_PATH" ./ops/restore-db.sh
docker compose run --rm --no-deps -T api migrate </dev/null
docker compose --profile vps up -d --no-build --remove-orphans

echo "bootstrap: install the backup timer once this box is meant to keep running:"
echo "  sudo cp ops/shisha-backup.service ops/shisha-backup.timer /etc/systemd/system/"
echo "  sudo systemctl enable --now shisha-backup.timer"
echo "bootstrap: waiting for /healthz"
# shellcheck disable=SC1091
PUBLIC_ORIGIN="$(source .env && echo "$PUBLIC_ORIGIN")"
test -n "$PUBLIC_ORIGIN" || { echo "bootstrap: PUBLIC_ORIGIN is not set in .env"; exit 1; }
curl -fsS --retry 30 --retry-delay 2 --retry-all-errors "$PUBLIC_ORIGIN/healthz"
echo "bootstrap: done"
