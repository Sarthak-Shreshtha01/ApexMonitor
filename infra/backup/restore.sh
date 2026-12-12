#!/usr/bin/env bash
# Restores one backup made by backup.sh into the databases in PG_URI and MONGO_URI, replacing
# what is there. Stop the API first (docker compose stop api), then start it after.
#
#   restore.sh <backup id>                 e.g. 20261212T020000Z, from BACKUP_REMOTE or /backups
#   restore.sh --list                      backups available
#
# It checks the SHA256SUMS before touching anything. After restoring: flush Redis (caches and
# counters refer to the old data), start the API, check /ready and a dashboard. Grants (including
# the row-level-security role apexmonitor_tenant) are restored too: run the migrate job on a new
# server first so that role exists.
set -euo pipefail
: "${PG_URI:?PG_URI is required}"
: "${MONGO_URI:?MONGO_URI is required}"
ROOT="${BACKUP_DIR:-/backups}"

if [[ "${1:-}" == "--list" ]]; then
  if [[ -n "${BACKUP_REMOTE:-}" ]]; then rclone lsf "$BACKUP_REMOTE" --dirs-only; else ls -1 "$ROOT" | grep -E '^[0-9]{8}T'; fi
  exit 0
fi
id="${1:?usage: restore.sh <backup id> | --list}"
dir="$ROOT/$id"

if [[ ! -f "$dir/SHA256SUMS" && -n "${BACKUP_REMOTE:-}" ]]; then
  echo "[restore] downloading $BACKUP_REMOTE/$id"
  rclone copy "$BACKUP_REMOTE/$id" "$dir" --quiet
fi
[[ -f "$dir/SHA256SUMS" ]] || { echo "[restore] backup $id not found"; exit 1; }
(cd "$dir" && sha256sum -c SHA256SUMS)

echo "[restore] postgres ← $dir/postgres.dump"
# Default privileges name the source server's database user, which a new server may not have;
# the migrate job already set them up for this server's user, so they are skipped.
pg_restore --list "$dir/postgres.dump" | grep -v ' DEFAULT ACL ' > "$dir/restore.list"
pg_restore --clean --if-exists --no-owner --exit-on-error --single-transaction --use-list="$dir/restore.list" \
  --dbname="$PG_URI" "$dir/postgres.dump"

echo "[restore] mongodb ← $dir/mongo.archive.gz"
mongorestore --uri="$MONGO_URI" --archive="$dir/mongo.archive.gz" --gzip --drop --quiet

echo "[restore] done. Now: flush Redis (redis-cli FLUSHALL), start the API, check /ready."
