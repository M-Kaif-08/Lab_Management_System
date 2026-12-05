#!/usr/bin/env bash
set -euo pipefail

# Keep container paths such as /app/storage intact when run from Git Bash.
export MSYS_NO_PATHCONV=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
cd "$DEPLOY_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

DB_NAME="${DB_NAME:-lab_db}"
DB_USER="${DB_USER:-postgres}"
BACKUP_ROOT="${BACKUP_DIR:-$DEPLOY_DIR/backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="$BACKUP_ROOT/$STAMP"

if ! docker compose ps --status running --services | grep -qx db; then
  echo "ERROR: the db service is not running" >&2
  exit 1
fi
if ! docker compose ps --status running --services | grep -qx api; then
  echo "ERROR: the api service is not running" >&2
  exit 1
fi

mkdir -p "$DEST"

APP_VERSION="$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$REPO_DIR/package.json" | head -n1)"
if [ -z "$APP_VERSION" ]; then
  APP_VERSION="unknown"
fi

SCHEMA_VERSION="$(docker compose exec -T db psql -U "$DB_USER" -d "$DB_NAME" -tAc "
  SELECT CASE
    WHEN to_regclass('public.lab_settings') IS NOT NULL THEN 'v0.5'
    WHEN to_regclass('public.invoices') IS NOT NULL THEN 'v0.4'
    WHEN to_regclass('public.report_versions') IS NOT NULL THEN 'v0.3'
    WHEN to_regclass('public.orders') IS NOT NULL THEN 'v0.2'
    WHEN to_regclass('public.staff_members') IS NOT NULL THEN 'v0.1'
    ELSE 'unknown'
  END
")"
INSTALLATION_ID="$(docker compose exec -T db psql -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT system_identifier FROM pg_control_system()")"

# Record every source migration/schema file so a restore can be matched to code.
MIGRATIONS_JSON=""
MIGRATION_SHA256=""
while IFS= read -r file; do
  sha="$(sha256sum "$REPO_DIR/packages/db/src/$file" | awk '{print $1}')"
  if [ -n "$MIGRATIONS_JSON" ]; then
    MIGRATIONS_JSON="$MIGRATIONS_JSON,"
  fi
  MIGRATIONS_JSON="$MIGRATIONS_JSON
    { \"file\": \"$file\", \"sha256\": \"$sha\" }"
  MIGRATION_SHA256="$(printf '%s%s' "$MIGRATION_SHA256" "$sha" | sha256sum | awk '{print $1}')"
done < <(cd "$REPO_DIR/packages/db/src" && ls migrate.ts schema/*.ts | sort)

echo "Creating database backup..."
docker compose exec -T db pg_dump -U "$DB_USER" -d "$DB_NAME" --format=custom --no-owner > "$DEST/db.dump"

echo "Creating storage backup..."
docker compose exec -T api sh -c 'tar -czf - -C /app/storage .' > "$DEST/storage.tar.gz"

DB_SHA256="$(sha256sum "$DEST/db.dump" | awk '{print $1}')"
STORAGE_SHA256="$(sha256sum "$DEST/storage.tar.gz" | awk '{print $1}')"
DB_BYTES="$(wc -c < "$DEST/db.dump" | tr -d ' ')"
STORAGE_BYTES="$(wc -c < "$DEST/storage.tar.gz" | tr -d ' ')"

(cd "$DEST" && sha256sum db.dump storage.tar.gz > SHA256SUMS)

cat > "$DEST/manifest.json" <<EOF
{
  "installationId": "$INSTALLATION_ID",
  "applicationVersion": "$APP_VERSION",
  "schemaVersion": "$SCHEMA_VERSION",
  "migrationChecksum": "$MIGRATION_SHA256",
  "migrations": [$MIGRATIONS_JSON
  ],
  "backupTime": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "database": "PostgreSQL custom-format dump",
  "files": [
    { "name": "db.dump", "sha256": "$DB_SHA256", "bytes": $DB_BYTES },
    { "name": "storage.tar.gz", "sha256": "$STORAGE_SHA256", "bytes": $STORAGE_BYTES }
  ]
}
EOF

echo "Backup complete: $DEST"
echo "Manifest: $DEST/manifest.json"
