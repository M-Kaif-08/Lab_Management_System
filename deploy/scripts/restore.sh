#!/usr/bin/env bash
set -euo pipefail

# Keep container paths such as /app/storage intact when run from Git Bash.
export MSYS_NO_PATHCONV=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ORIGINAL_DIR="$(pwd)"
cd "$DEPLOY_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

DB_NAME="${DB_NAME:-lab_db}"
DB_USER="${DB_USER:-postgres}"

SOURCE="${1:-}"
CONFIRM="${2:-}"
if [ -z "$SOURCE" ]; then
  echo "Usage: $0 <backup-directory> --yes" >&2
  exit 1
fi

# Resolve a caller-relative path before using the deploy directory as CWD.
case "$SOURCE" in
  /*|[A-Za-z]:[/\\]*) ;;
  *) SOURCE="$ORIGINAL_DIR/$SOURCE" ;;
esac

if [ -d "$SOURCE" ]; then
  BACKUP_DIR="$(cd "$SOURCE" && pwd)"
else
  BACKUP_DIR="$(cd "$(dirname "$SOURCE")" && pwd)"
fi

for required in db.dump storage.tar.gz manifest.json SHA256SUMS; do
  if [ ! -f "$BACKUP_DIR/$required" ]; then
    echo "ERROR: missing $required in $BACKUP_DIR" >&2
    exit 1
  fi
done

echo "Verifying backup checksums..."
(cd "$BACKUP_DIR" && sha256sum -c SHA256SUMS)

if [ "$CONFIRM" != "--yes" ] && [ "${RESTORE_CONFIRM:-}" != "1" ]; then
  echo "ERROR: restore is destructive and replaces database '$DB_NAME' and stored files." >&2
  echo "Stop staff access, then re-run with --yes." >&2
  exit 1
fi

echo "Stopping application containers to prevent writes..."
docker compose stop api web >/dev/null

echo "Terminating existing database connections..."
docker compose exec -T db psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "
  SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity
  WHERE datname = '$DB_NAME' AND pid <> pg_backend_pid();
" >/dev/null

echo "Recreating database '$DB_NAME'..."
docker compose exec -T db psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$DB_NAME\";" >/dev/null
docker compose exec -T db psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$DB_NAME\";" >/dev/null

echo "Restoring database..."
docker compose exec -T db pg_restore -U "$DB_USER" -d "$DB_NAME" --no-owner --exit-on-error < "$BACKUP_DIR/db.dump"

echo "Restoring stored files..."
docker compose run --rm --no-deps -T api sh -c 'rm -rf /app/storage/* && tar -xzf - -C /app/storage' < "$BACKUP_DIR/storage.tar.gz"

echo "Invalidating restored sessions and account tokens..."
docker compose exec -T db psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -c "
  UPDATE staff_members SET token_version = token_version + 1;
" >/dev/null

echo "Starting application containers..."
docker compose start api web >/dev/null

echo "Restore complete from: $BACKUP_DIR"
echo "All restored sessions were invalidated; staff must sign in again."
