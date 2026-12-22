#!/usr/bin/env bash
# Acceptance checks for deploy/scripts/offsite-backup.sh.
#
# Run from Git Bash on Windows or bash on Linux:
#   bash scripts/verify-offsite-backup.sh
#
# The checks use a disposable fake backup directory and a local directory that
# stands in for off-site storage. No Docker stack or network destination is
# required.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OFFSITE_SCRIPT="$REPO_DIR/deploy/scripts/offsite-backup.sh"
TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/lab-offsite-test.XXXXXX")"
trap 'rm -rf "$TMP_ROOT"' EXIT

PASSED=0
FAILED=0

pass() { PASSED=$((PASSED + 1)); echo "PASS  $1"; }
fail() { FAILED=$((FAILED + 1)); echo "FAIL  $1${2:+ - $2}"; }
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

if [ ! -f "$OFFSITE_SCRIPT" ]; then
  echo "FAIL  offsite-backup.sh exists"
  echo "Off-site backup script is not implemented yet: $OFFSITE_SCRIPT"
  exit 1
fi

KEY_FILE="$TMP_ROOT/keys/lab-backup.key"
mkdir -p "$TMP_ROOT/keys"
openssl rand -base64 48 > "$KEY_FILE"

LOCAL_ROOT="$TMP_ROOT/local-backups"
TARGET_DIR="$TMP_ROOT/offsite-target"
STAMP="20261219T120000Z"
BACKUP_SRC="$LOCAL_ROOT/$STAMP"

make_fake_backup() {
  local dir="$1"
  rm -rf "$dir"
  mkdir -p "$dir"
  printf 'SECRET-PATIENT-DATA-%s\n' "$STAMP" > "$dir/db.dump"
  mkdir -p "$TMP_ROOT/storage-src/evidence"
  printf 'synthetic storage file\n' > "$TMP_ROOT/storage-src/evidence/restore-check.txt"
  tar -czf "$dir/storage.tar.gz" -C "$TMP_ROOT/storage-src" .
  cat > "$dir/manifest.json" <<EOF
{
  "installationId": "test-installation",
  "applicationVersion": "0.1.0",
  "schemaVersion": "v0.5",
  "backupTime": "2026-12-19T12:00:00Z"
}
EOF
  (cd "$dir" && sha256sum db.dump storage.tar.gz > SHA256SUMS)
}

run_offsite() {
  env \
    BACKUP_DIR="$LOCAL_ROOT" \
    BACKUP_ENCRYPTION_KEY_FILE="${TEST_KEY_FILE:-$KEY_FILE}" \
    OFFSITE_BACKUP_DIR="${TEST_TARGET_DIR:-$TARGET_DIR}" \
    OFFSITE_RCLONE_REMOTE="" \
    OFFSITE_MAX_AGE_HOURS="${TEST_MAX_AGE:-24}" \
    BACKUP_MIN_FREE_MB="${TEST_MIN_FREE_MB:-1}" \
    bash "$OFFSITE_SCRIPT" "$@"
}

make_fake_backup "$BACKUP_SRC"
QUEUE_DIR="$LOCAL_ROOT/offsite-queue"
STATE_FILE="$LOCAL_ROOT/offsite-state.env"

# 1. Missing key is rejected before any upload.
TEST_KEY_FILE="$TMP_ROOT/keys/missing.key" run_offsite upload "$BACKUP_SRC" > "$TMP_ROOT/out" 2>&1
rc=$?
check "missing encryption key fails" '[ "$rc" -ne 0 ] && grep -qi "key" "$TMP_ROOT/out"'
check "missing encryption key leaves queue empty" '[ ! -d "$QUEUE_DIR" ] || [ -z "$(ls -A "$QUEUE_DIR" 2>/dev/null)" ]'

# 2. Unreachable destination queues an encrypted archive and keeps the local backup.
TEST_KEY_FILE="$KEY_FILE" run_offsite upload "$BACKUP_SRC" > "$TMP_ROOT/out" 2>&1
rc=$?
check "unreachable destination exits non-zero" '[ "$rc" -ne 0 ]'
check "unreachable destination keeps local backup" '[ -f "$BACKUP_SRC/db.dump" ] && [ -f "$BACKUP_SRC/manifest.json" ]'
check "one encrypted archive is queued" '[ "$(find "$QUEUE_DIR" -maxdepth 1 -type f -name "*.gpg" | wc -l | tr -d " ")" = "1" ]'
check "queued archive is encrypted (no plaintext sentinel)" '! grep -aq "SECRET-PATIENT-DATA" "$QUEUE_DIR"/*.gpg'

# 3. Status reports pending upload and fails.
run_offsite status > "$TMP_ROOT/out" 2>&1
rc=$?
check "status fails while upload is pending" '[ "$rc" -ne 0 ] && grep -qi "pending" "$TMP_ROOT/out"'

# 4. Flushing after the destination becomes available uploads the queue.
mkdir -p "$TARGET_DIR"
run_offsite flush > "$TMP_ROOT/out" 2>&1
rc=$?
check "flush succeeds when destination exists" '[ "$rc" -eq 0 ]'
check "queue is empty after flush" '[ -z "$(find "$QUEUE_DIR" -maxdepth 1 -type f -name "*.gpg" 2>/dev/null)" ]'
check "off-site target contains encrypted archive" '[ "$(find "$TARGET_DIR" -maxdepth 1 -type f -name "*.gpg" | wc -l | tr -d " ")" = "1" ]'
check "off-site archive is not plaintext" '! grep -aq "SECRET-PATIENT-DATA" "$TARGET_DIR"/*.gpg'

# 5. Status succeeds with age and target information.
run_offsite status > "$TMP_ROOT/out" 2>&1
rc=$?
check "status succeeds after upload" '[ "$rc" -eq 0 ] && grep -q "Latest off-site backup" "$TMP_ROOT/out" && grep -q "$TARGET_DIR" "$TMP_ROOT/out"'

# 6. Restore helper decrypts, extracts and verifies checksums.
RESTORE_DIR="$TMP_ROOT/restored"
run_offsite restore "$TARGET_DIR"/lab-backup-*.tar.gz.gpg "$RESTORE_DIR" > "$TMP_ROOT/out" 2>&1
rc=$?
check "restore decrypts and verifies archive" '[ "$rc" -eq 0 ] && cmp -s "$BACKUP_SRC/db.dump" "$RESTORE_DIR/db.dump" && cmp -s "$BACKUP_SRC/storage.tar.gz" "$RESTORE_DIR/storage.tar.gz" && [ -f "$RESTORE_DIR/manifest.json" ]'

# 7. A tampered archive is rejected and leaves the destination untouched.
TAMPERED="$TMP_ROOT/tampered.tar.gz.gpg"
cp "$TARGET_DIR"/lab-backup-*.tar.gz.gpg "$TAMPERED"
printf 'X' | dd of="$TAMPERED" bs=1 seek=120 conv=notrunc >/dev/null 2>&1
BAD_RESTORE="$TMP_ROOT/bad-restore"
run_offsite restore "$TAMPERED" "$BAD_RESTORE" > "$TMP_ROOT/out" 2>&1
rc=$?
check "tampered archive fails restore" '[ "$rc" -ne 0 ]'
check "failed restore leaves no recovered files" '[ ! -d "$BAD_RESTORE" ] || [ -z "$(ls -A "$BAD_RESTORE" 2>/dev/null)" ]'

# 8. Stale off-site copy fails the status check.
awk -F= '{ if ($1 == "LAST_UPLOAD_TIME") print $1 "=2020-01-01T00:00:00Z"; else print }' "$STATE_FILE" > "$STATE_FILE.tmp" && mv "$STATE_FILE.tmp" "$STATE_FILE"
TEST_MAX_AGE=24 run_offsite status > "$TMP_ROOT/out" 2>&1
rc=$?
check "stale off-site copy fails status" '[ "$rc" -ne 0 ] && grep -qi "stale\\|old\\|age" "$TMP_ROOT/out"'

# 9. Low disk space is rejected before creating a new encrypted archive.
STAMP2="20261219T130000Z"
make_fake_backup "$LOCAL_ROOT/$STAMP2"
TEST_MIN_FREE_MB=999999999 run_offsite upload "$LOCAL_ROOT/$STAMP2" > "$TMP_ROOT/out" 2>&1
rc=$?
check "low disk space fails upload" '[ "$rc" -ne 0 ] && grep -qi "disk\\|space" "$TMP_ROOT/out"'
check "low disk space queues nothing new" '[ "$(find "$QUEUE_DIR" -maxdepth 1 -type f -name "*.gpg" | wc -l | tr -d " ")" = "0" ]'

# 10. A backup with mismatched checksums is rejected.
STAMP3="20261219T140000Z"
make_fake_backup "$LOCAL_ROOT/$STAMP3"
printf 'CORRUPTED\n' >> "$LOCAL_ROOT/$STAMP3/db.dump"
run_offsite upload "$LOCAL_ROOT/$STAMP3" > "$TMP_ROOT/out" 2>&1
rc=$?
check "corrupt local backup fails upload" '[ "$rc" -ne 0 ] && grep -qi "checksum\\|sha" "$TMP_ROOT/out"'
check "corrupt local backup queues nothing" '[ "$(find "$QUEUE_DIR" -maxdepth 1 -type f -name "*.gpg" | wc -l | tr -d " ")" = "0" ]'

echo
echo "$PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
