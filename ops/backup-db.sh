#!/usr/bin/env bash
# Hourly database backup (tech.md §14 v11, T27 of docs/audit-v1.md): pg_dump, encrypt with age,
# upload to Oracle Object Storage, prune what is older than the retention window. Runs on every
# instance that holds real data (prod, staging, a restore drill's clean machine): BACKUP_PREFIX is
# what tells them apart inside one shared bucket.
#
# Installed by ops/bootstrap.sh and by the shisha-backup.timer unit in this directory. Expects, in
# DEPLOY_PATH (default /opt/shisha):
#   .rclone.conf    rclone remote RCLONE_REMOTE, provider = Other, force_path_style = true,
#                   list_version = 1 (Oracle's S3-compatible endpoint mis-signs ListObjectsV2
#                   without it: PutObject works, ls and delete fail with SignatureDoesNotMatch)
#   .backup.env     AGE_RECIPIENT=age1...        (public key; the matching identity never lives here)
#                   BACKUP_PREFIX=prod|staging    (required, no default: a wrong guess mixes instances)
#                   RCLONE_REMOTE=shisha-backup-oss  (optional, this is the default)
#                   RCLONE_BUCKET=shisha-backups     (optional, this is the default)
#
# Manual run: DEPLOY_PATH=/opt/shisha ops/backup-db.sh
set -euo pipefail

DEPLOY_PATH="${DEPLOY_PATH:-/opt/shisha}"
cd "$DEPLOY_PATH"

# One run at a time: an overlapping second run would race the same local and remote prune.
exec 9>"$DEPLOY_PATH/.backup.lock"
flock -n 9 || { echo "backup-db: already running"; exit 0; }

test -f .backup.env || { echo "backup-db: missing $DEPLOY_PATH/.backup.env"; exit 1; }
# shellcheck disable=SC1091
source .backup.env
: "${AGE_RECIPIENT:?set in .backup.env}"
: "${BACKUP_PREFIX:?set in .backup.env, e.g. prod or staging}"
RCLONE_REMOTE="${RCLONE_REMOTE:-shisha-backup-oss}"
RCLONE_BUCKET="${RCLONE_BUCKET:-shisha-backups}"
export RCLONE_CONFIG="$DEPLOY_PATH/.rclone.conf"

HOUR_UTC="$(date -u +%H)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p local-backups/hourly local-backups/daily
FILE="local-backups/hourly/${STAMP}.dump.age"

docker compose exec -T postgres pg_dump -U hookah -Fc hookah | age -r "$AGE_RECIPIENT" > "$FILE"

rclone copyto "$FILE" "${RCLONE_REMOTE}:${RCLONE_BUCKET}/${BACKUP_PREFIX}/hourly/${STAMP}.dump.age"
if [ "$HOUR_UTC" = "00" ]; then
  DAILY="local-backups/daily/${STAMP}.dump.age"
  cp "$FILE" "$DAILY"
  rclone copyto "$DAILY" "${RCLONE_REMOTE}:${RCLONE_BUCKET}/${BACKUP_PREFIX}/daily/${STAMP}.dump.age"
fi

# Retention: 48 hourly, 30 daily, both locally and in the bucket (tech.md §14 v11, T27). rclone's
# own --min-age compares modification time server-side; no hand-rolled date arithmetic needed.
find local-backups/hourly -name '*.dump.age' -mtime +2 -delete
find local-backups/daily -name '*.dump.age' -mtime +30 -delete
rclone delete "${RCLONE_REMOTE}:${RCLONE_BUCKET}/${BACKUP_PREFIX}/hourly/" --min-age 48h
rclone delete "${RCLONE_REMOTE}:${RCLONE_BUCKET}/${BACKUP_PREFIX}/daily/" --min-age 720h

echo "backup-db: ${FILE} uploaded to ${BACKUP_PREFIX}/hourly/${STAMP}.dump.age"
