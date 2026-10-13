#!/usr/bin/env bash
# Restore the latest backup onto a running, empty postgres (tech.md §14 v11, T27 and T31 of
# docs/audit-v1.md). Used by ops/bootstrap.sh on a clean machine, and stands alone for a manual
# restore drill: provision a throwaway instance, point BACKUP_PREFIX at prod, run this, time it.
#
# Expects, in DEPLOY_PATH (default /opt/shisha), beyond what backup-db.sh already needs:
#   .age-identity   the age private key. Never generated or copied by this script: the owner
#                   places it by hand, the one time a key exists.
#
# Picks the newest object under BACKUP_PREFIX in either hourly/ or daily/, not just one or the
# other: right after a restore the two can disagree on which is freshest.
set -euo pipefail

DEPLOY_PATH="${DEPLOY_PATH:-/opt/shisha}"
cd "$DEPLOY_PATH"

test -f .backup.env || { echo "restore-db: missing $DEPLOY_PATH/.backup.env"; exit 1; }
# shellcheck disable=SC1091
source .backup.env
: "${BACKUP_PREFIX:?set in .backup.env, e.g. prod or staging}"
RCLONE_REMOTE="${RCLONE_REMOTE:-shisha-backup-oss}"
RCLONE_BUCKET="${RCLONE_BUCKET:-shisha-backups}"
export RCLONE_CONFIG="$DEPLOY_PATH/.rclone.conf"
test -f .age-identity || { echo "restore-db: missing $DEPLOY_PATH/.age-identity"; exit 1; }

latest_under() {
  rclone lsf --files-only "${RCLONE_REMOTE}:${RCLONE_BUCKET}/${BACKUP_PREFIX}/$1/" 2>/dev/null | sort | tail -n1
}
HOURLY="$(latest_under hourly)"
DAILY="$(latest_under daily)"
# Names are UTC timestamps (backup-db.sh's $STAMP), so the lexically greater one is the newer file.
if [ -n "$DAILY" ] && { [ -z "$HOURLY" ] || [ "$DAILY" \> "$HOURLY" ]; }; then
  KIND=daily; NAME="$DAILY"
else
  KIND=hourly; NAME="$HOURLY"
fi
test -n "$NAME" || { echo "restore-db: no backup found under ${BACKUP_PREFIX}/"; exit 1; }

echo "restore-db: restoring ${BACKUP_PREFIX}/${KIND}/${NAME}"
mkdir -p local-backups
LOCAL="local-backups/restore-${NAME}"
rclone copyto "${RCLONE_REMOTE}:${RCLONE_BUCKET}/${BACKUP_PREFIX}/${KIND}/${NAME}" "$LOCAL"

docker compose up -d --wait postgres
age -d -i .age-identity "$LOCAL" | docker compose exec -T postgres pg_restore -U hookah -d hookah --clean --if-exists --no-owner
rm -f "$LOCAL"
echo "restore-db: done, run \`docker compose run --rm --no-deps api migrate\` next to reach the current schema"
