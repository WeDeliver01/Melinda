#!/usr/bin/env bash
# Back up the database and the photos. Run from the store folder on the server:
#   ./scripts/backup.sh            (nightly from cron, see docs/RUNBOOK.md)
# Keeps the last BACKUP_KEEP_DAYS days (default 14) in BACKUP_DIR (default /opt/backups/melindas-kitchen).
# Copy that folder off the server too: a backup on the same disk does not survive losing the disk.
set -euo pipefail
cd "$(dirname "$0")/.."

DIR="${BACKUP_DIR:-/opt/backups/melindas-kitchen}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
umask 077
mkdir -p "$DIR"
compose() { docker compose -f compose.prod.yml "$@"; }

echo "==> Database"
compose exec -T db pg_dump -U melindas melindas --format=custom --no-owner --no-privileges > "$DIR/db.part"
test -s "$DIR/db.part"
mv "$DIR/db.part" "$DIR/db-$STAMP.dump"

echo "==> Photos"
compose exec -T web tar -czf - -C /app/storage/media . > "$DIR/media.part"
test -s "$DIR/media.part"
mv "$DIR/media.part" "$DIR/media-$STAMP.tar.gz"

find "$DIR" -maxdepth 1 -type f \( -name 'db-*.dump' -o -name 'media-*.tar.gz' \) -mtime +"$KEEP" -delete
echo "Backed up to $DIR: db-$STAMP.dump, media-$STAMP.tar.gz"
