#!/usr/bin/env bash
# Dumps PostgreSQL (custom format) and MongoDB (gzipped archive) into /backups/<UTC timestamp>/,
# checks both dumps can be read back, uploads them to BACKUP_REMOTE (any rclone remote, e.g. an
# S3-compatible bucket) and deletes backups older than BACKUP_KEEP_DAYS, locally and remotely.
#
#   backup.sh            one backup now
#   backup.sh --loop     one backup a day at BACKUP_HOUR (UTC), forever (the compose service)
#
# Environment: PG_URI, MONGO_URI (required); BACKUP_REMOTE (e.g. "s3:my-bucket/apexmonitor",
# with RCLONE_CONFIG_S3_* variables; unset = keep local copies only); BACKUP_KEEP_DAYS (14);
# BACKUP_HOUR (2). Redis and RabbitMQ are not backed up: Redis holds caches, rate limits and
# counters that rebuild themselves, and queued messages are processed within seconds.
set -euo pipefail

: "${PG_URI:?PG_URI is required}"
: "${MONGO_URI:?MONGO_URI is required}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
ROOT="${BACKUP_DIR:-/backups}"

log() { echo "[backup] $(date -u +%FT%TZ) $*"; }

run_once() {
  local id dir started
  id="$(date -u +%Y%m%dT%H%M%SZ)"
  dir="$ROOT/$id"
  started=$(date +%s)
  mkdir -p "$dir"

  log "postgres → $dir/postgres.dump"
  pg_dump --format=custom --no-owner --dbname="$PG_URI" --file="$dir/postgres.dump"
  pg_restore --list "$dir/postgres.dump" > /dev/null # readable?

  log "mongodb → $dir/mongo.archive.gz"
  mongodump --uri="$MONGO_URI" --archive="$dir/mongo.archive.gz" --gzip --quiet
  gzip -t "$dir/mongo.archive.gz"
  mongorestore --uri="$MONGO_URI" --archive="$dir/mongo.archive.gz" --gzip --dryRun --quiet # readable? (writes nothing)

  (cd "$dir" && sha256sum postgres.dump mongo.archive.gz > SHA256SUMS)
  echo "{\"id\":\"$id\",\"seconds\":$(($(date +%s) - started))}" > "$dir/manifest.json"

  if [[ -n "${BACKUP_REMOTE:-}" ]]; then
    log "upload → $BACKUP_REMOTE/$id"
    rclone copy "$dir" "$BACKUP_REMOTE/$id" --quiet
    rclone check "$dir" "$BACKUP_REMOTE/$id" --one-way --quiet
    rclone delete "$BACKUP_REMOTE" --min-age "${KEEP_DAYS}d" --quiet || log "warning: remote retention cleanup failed"
    rclone rmdirs "$BACKUP_REMOTE" --leave-root --quiet || true
  else
    log "BACKUP_REMOTE unset: keeping a local copy only (lost with the server's disk)"
  fi

  find "$ROOT" -mindepth 1 -maxdepth 1 -type d -mtime "+$KEEP_DAYS" -exec rm -rf {} +
  log "done: $id ($(du -sh "$dir" | cut -f1), $(($(date +%s) - started)) s)"
  # Lets monitoring see when the last good backup finished.
  date -u +%FT%TZ > "$ROOT/LAST_SUCCESS"
}

if [[ "${1:-}" == "--loop" ]]; then
  hour="${BACKUP_HOUR:-2}"
  while true; do
    now=$(date -u +%s)
    next=$(date -u -d "$(date -u +%F) ${hour}:00:00" +%s 2>/dev/null || date -u -D '%Y-%m-%d %H:%M:%S' -d "$(date -u +%F) ${hour}:00:00" +%s)
    ((next <= now)) && next=$((next + 86400))
    log "next backup at $(date -u -d "@$next" +%FT%TZ 2>/dev/null || echo "+$((next - now)) s")"
    sleep $((next - now))
    run_once || log "FAILED (will retry at the next scheduled time)"
  done
else
  run_once
fi
