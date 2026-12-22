#!/usr/bin/env bash
set -euo pipefail

# Off-site encrypted backup helper.
#
# Commands:
#   run                     Create a local backup, encrypt it and upload it off-site.
#   upload <backup-dir>     Encrypt an existing local backup directory and upload it.
#   flush                   Retry uploads waiting in the local queue.
#   status                  Report the latest off-site copy age and pending queue.
#   restore <archive> <dir> Decrypt, extract and verify an off-site archive.
#
# Configuration comes from deploy/.env unless the variable is already exported.
# Required:
#   BACKUP_ENCRYPTION_KEY_FILE  Passphrase file kept outside repo and backups.
# Plus one destination:
#   OFFSITE_BACKUP_DIR          Mounted off-site/USB/network directory.
#   OFFSITE_RCLONE_REMOTE       Optional rclone remote path, e.g. b2:lab-backups/site1.
# Optional:
#   OFFSITE_MAX_AGE_HOURS       Status fails when the latest upload is older (default 24).
#   BACKUP_MIN_FREE_MB          Minimum free space required before backup/encrypt (default 500).

# Keep container paths and off-site paths intact when run from Git Bash.
export MSYS_NO_PATHCONV=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
cd "$DEPLOY_DIR"

# Load .env values only when the caller has not already provided them.
if [ -f .env ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      ''|'#'*) continue ;;
    esac
    case "$line" in
      *=*)
        key="${line%%=*}"
        value="${line#*=}"
        case "$key" in
          ''|*[!A-Za-z0-9_]*) continue ;;
        esac
        if [ -z "${!key+x}" ]; then
          export "$key=$value"
        fi
        ;;
    esac
  done < .env
fi

BACKUP_ROOT="${BACKUP_DIR:-$DEPLOY_DIR/backups}"
QUEUE_DIR="$BACKUP_ROOT/offsite-queue"
STATE_FILE="$BACKUP_ROOT/offsite-state.env"
MAX_AGE_HOURS="${OFFSITE_MAX_AGE_HOURS:-24}"
MIN_FREE_MB="${BACKUP_MIN_FREE_MB:-500}"

TMP_RESTORE=""
cleanup() {
  if [ -n "$TMP_RESTORE" ] && [ -d "$TMP_RESTORE" ]; then
    rm -rf "$TMP_RESTORE"
  fi
}
trap cleanup EXIT

die() {
  echo "ERROR: $*" >&2
  exit 1
}

require_gpg() {
  if ! command -v gpg >/dev/null 2>&1; then
    die "gpg is required to encrypt/decrypt off-site backups"
  fi
}

require_key() {
  local key="${BACKUP_ENCRYPTION_KEY_FILE:-}"
  if [ -z "$key" ]; then
    die "BACKUP_ENCRYPTION_KEY_FILE is not set; point it to the encryption key file"
  fi
  if [ ! -f "$key" ] || [ ! -s "$key" ]; then
    die "encryption key file not found or empty: $key"
  fi
  local key_abs backup_abs
  key_abs="$(cd "$(dirname "$key")" && pwd)/$(basename "$key")"
  mkdir -p "$BACKUP_ROOT"
  backup_abs="$(cd "$BACKUP_ROOT" && pwd)"
  case "$key_abs" in
    "$backup_abs"/*) die "encryption key file must not live inside the backup directory: $key" ;;
  esac
  if [ -n "${OFFSITE_BACKUP_DIR:-}" ] && [ -d "$OFFSITE_BACKUP_DIR" ]; then
    local target_abs
    target_abs="$(cd "$OFFSITE_BACKUP_DIR" && pwd)"
    case "$key_abs" in
      "$target_abs"/*) die "encryption key file must not live inside the off-site destination: $key" ;;
    esac
  fi
}

require_destination() {
  if [ -z "${OFFSITE_BACKUP_DIR:-}" ] && [ -z "${OFFSITE_RCLONE_REMOTE:-}" ]; then
    die "configure OFFSITE_BACKUP_DIR or OFFSITE_RCLONE_REMOTE for off-site storage"
  fi
  if [ -n "${OFFSITE_RCLONE_REMOTE:-}" ] && ! command -v rclone >/dev/null 2>&1; then
    die "OFFSITE_RCLONE_REMOTE is set but rclone is not installed"
  fi
}

check_disk() {
  local dir="$1"
  mkdir -p "$dir"
  local available
  available="$(df -Pm "$dir" | awk 'NR==2 { print $4 }')"
  case "$available" in
    ''|*[!0-9]*) die "could not determine free disk space for $dir" ;;
  esac
  if [ "$available" -lt "$MIN_FREE_MB" ]; then
    die "insufficient free disk space in $dir: ${available} MB available, ${MIN_FREE_MB} MB required"
  fi
}

verify_backup_dir() {
  local dir="$1"
  [ -d "$dir" ] || die "backup directory not found: $dir"
  local required
  for required in db.dump storage.tar.gz manifest.json SHA256SUMS; do
    [ -f "$dir/$required" ] || die "missing $required in $dir"
  done
  if ! (cd "$dir" && sha256sum -c SHA256SUMS >/dev/null); then
    die "backup checksum verification failed in $dir"
  fi
}

update_state() {
  local archive_name="$1"
  local target="$2"
  local tmp="$STATE_FILE.tmp"
  mkdir -p "$BACKUP_ROOT"
  cat > "$tmp" <<EOF
LAST_UPLOAD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)
LAST_UPLOAD_FILE=$archive_name
LAST_UPLOAD_TARGET=$target
EOF
  mv "$tmp" "$STATE_FILE"
}

upload_one() {
  local file="$1"
  local base
  base="$(basename "$file")"
  if [ -n "${OFFSITE_RCLONE_REMOTE:-}" ]; then
    rclone copyto "$file" "${OFFSITE_RCLONE_REMOTE%/}/$base" || return 1
    update_state "$base" "$OFFSITE_RCLONE_REMOTE"
    return 0
  fi

  local target="$OFFSITE_BACKUP_DIR"
  if [ ! -d "$target" ]; then
    echo "ERROR: off-site destination directory does not exist (is it mounted?): $target" >&2
    return 1
  fi
  if [ ! -w "$target" ]; then
    echo "ERROR: off-site destination is not writable: $target" >&2
    return 1
  fi
  local target_file="$target/$base"
  local tmp_file="$target/.$base.tmp"
  if ! cp "$file" "$tmp_file"; then
    rm -f "$tmp_file"
    echo "ERROR: failed to copy encrypted backup to $target" >&2
    return 1
  fi
  local src_sha dst_sha
  src_sha="$(sha256sum "$file" | awk '{print $1}')"
  dst_sha="$(sha256sum "$tmp_file" | awk '{print $1}')"
  if [ "$src_sha" != "$dst_sha" ]; then
    rm -f "$tmp_file"
    echo "ERROR: checksum mismatch after copying encrypted backup to $target" >&2
    return 1
  fi
  mv -f "$tmp_file" "$target_file" || return 1
  update_state "$base" "$target"
  return 0
}

flush_queue() {
  require_destination
  mkdir -p "$QUEUE_DIR"
  local failed=0 count=0
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    count=$((count + 1))
    if upload_one "$file"; then
      rm -f "$file"
      echo "Uploaded off-site backup: $(basename "$file")"
    else
      failed=1
      break
    fi
  done < <(find "$QUEUE_DIR" -maxdepth 1 -type f -name 'lab-backup-*.tar.gz.gpg' | sort)
  if [ "$failed" -ne 0 ]; then
    echo "ERROR: off-site upload failed; encrypted backup remains queued in $QUEUE_DIR" >&2
    return 1
  fi
  if [ "$count" -eq 0 ]; then
    echo "Off-site queue is empty; nothing to upload."
  fi
  return 0
}

encrypt_backup() {
  local src_dir="$1"
  local stamp archive_name tmp_archive
  stamp="$(basename "$src_dir")"
  case "$stamp" in
    ''|*[!A-Za-z0-9._-]*) die "invalid backup directory name: $stamp" ;;
  esac
  archive_name="lab-backup-$stamp.tar.gz.gpg"
  mkdir -p "$QUEUE_DIR"
  tmp_archive="$QUEUE_DIR/.$archive_name.tmp"
  rm -f "$tmp_archive"

  if ! tar -czf - -C "$src_dir" db.dump storage.tar.gz manifest.json SHA256SUMS \
    | gpg --batch --yes --quiet --no-tty --pinentry-mode loopback \
      --passphrase-file "$BACKUP_ENCRYPTION_KEY_FILE" \
      --symmetric --cipher-algo AES256 --s2k-mode 3 \
      --s2k-digest-algo SHA512 --s2k-count 65011712 \
      --output "$tmp_archive"; then
    rm -f "$tmp_archive"
    die "failed to encrypt backup $src_dir"
  fi
  mv -f "$tmp_archive" "$QUEUE_DIR/$archive_name"
  echo "Encrypted backup queued: $QUEUE_DIR/$archive_name"
  echo "$QUEUE_DIR/$archive_name"
}

cmd_upload() {
  local src="${1:-}"
  if [ -z "$src" ]; then
    die "usage: $0 upload <backup-directory>"
  fi
  case "$src" in
    /*|[A-Za-z]:[/\\]*) ;;
    *) src="$PWD/$src" ;;
  esac
  src="$(cd "$src" && pwd)"
  require_key
  require_destination
  verify_backup_dir "$src"
  check_disk "$QUEUE_DIR"
  local archive_path
  archive_path="$(encrypt_backup "$src" | tail -n 1)"
  local archive_name
  archive_name="$(basename "$archive_path")"
  if ! upload_one "$archive_path"; then
    echo "Local backup was kept and encrypted archive is queued for retry: $archive_path" >&2
    exit 1
  fi
  rm -f "$archive_path"
  echo "Uploaded off-site backup: $archive_name"
}

cmd_run() {
  require_key
  require_destination
  mkdir -p "$BACKUP_ROOT"
  check_disk "$BACKUP_ROOT"
  local output latest
  output="$(bash "$SCRIPT_DIR/backup.sh")"
  printf '%s\n' "$output"
  latest="$(printf '%s\n' "$output" | sed -n 's/^Backup complete: //p' | tail -n 1)"
  if [ -z "$latest" ] || [ ! -d "$latest" ]; then
    die "could not determine the new local backup directory from backup.sh output"
  fi
  require_key
  verify_backup_dir "$latest"
  check_disk "$QUEUE_DIR"
  local archive_path archive_name
  archive_path="$(encrypt_backup "$latest" | tail -n 1)"
  archive_name="$(basename "$archive_path")"
  if ! upload_one "$archive_path"; then
    echo "Local backup was kept and encrypted archive is queued for retry: $archive_path" >&2
    exit 1
  fi
  rm -f "$archive_path"
  echo "Uploaded off-site backup: $archive_name"
}

cmd_flush() {
  require_destination
  flush_queue
}

cmd_status() {
  local pending=0
  if [ -d "$QUEUE_DIR" ]; then
    pending="$(find "$QUEUE_DIR" -maxdepth 1 -type f -name 'lab-backup-*.tar.gz.gpg' | wc -l | tr -d ' ')"
  fi
  if [ ! -f "$STATE_FILE" ]; then
    echo "No off-site backup has been uploaded yet. Pending off-site uploads: $pending"
    exit 1
  fi
  local last_time="" last_file="" last_target=""
  while IFS='=' read -r key value || [ -n "$key" ]; do
    case "$key" in
      LAST_UPLOAD_TIME) last_time="$value" ;;
      LAST_UPLOAD_FILE) last_file="$value" ;;
      LAST_UPLOAD_TARGET) last_target="$value" ;;
    esac
  done < "$STATE_FILE"

  echo "Latest off-site backup: ${last_time:-unknown} (${last_file:-unknown})"
  echo "Off-site target: ${last_target:-unknown}"
  echo "Pending off-site uploads: $pending"

  local failed=0
  if [ "$pending" -gt 0 ]; then
    echo "ERROR: $pending off-site backup upload(s) pending in $QUEUE_DIR" >&2
    failed=1
  fi
  local last_epoch now_epoch age_hours
  last_epoch="$(date -u -d "$last_time" +%s 2>/dev/null || true)"
  if [ -z "$last_epoch" ]; then
    echo "ERROR: latest off-site backup timestamp is invalid or missing" >&2
    failed=1
  else
    now_epoch="$(date -u +%s)"
    age_hours="$(awk -v now="$now_epoch" -v last="$last_epoch" 'BEGIN { diff = now - last; if (diff < 0) diff = 0; printf "%.2f", diff / 3600 }')"
    echo "Off-site backup age: ${age_hours} hours (limit ${MAX_AGE_HOURS} hours)"
    if awk -v age="$age_hours" -v max="$MAX_AGE_HOURS" 'BEGIN { exit !(age > max) }'; then
      echo "ERROR: off-site backup is stale (${age_hours} hours old, limit ${MAX_AGE_HOURS} hours)" >&2
      failed=1
    fi
  fi
  return "$failed"
}

cmd_restore() {
  local archive="${1:-}" dest="${2:-}"
  if [ -z "$archive" ] || [ -z "$dest" ]; then
    die "usage: $0 restore <encrypted-archive> <destination-directory>"
  fi
  require_key
  require_gpg
  [ -f "$archive" ] || die "archive not found: $archive"
  case "$dest" in
    /*|[A-Za-z]:[/\\]*) ;;
    *) dest="$PWD/$dest" ;;
  esac
  if [ -d "$dest" ] && [ -n "$(ls -A "$dest" 2>/dev/null)" ]; then
    die "restore destination must be empty or absent: $dest"
  fi

  TMP_RESTORE="$(mktemp -d "${TMPDIR:-/tmp}/lab-offsite-restore.XXXXXX")"
  local tar_file="$TMP_RESTORE/archive.tar.gz"
  local extract_dir="$TMP_RESTORE/extracted"
  mkdir -p "$extract_dir"

  if ! gpg --batch --yes --quiet --no-tty --pinentry-mode loopback \
    --passphrase-file "$BACKUP_ENCRYPTION_KEY_FILE" \
    --output "$tar_file" --decrypt "$archive"; then
    die "failed to decrypt archive (wrong key or corrupted file): $archive"
  fi
  if ! tar -xzf "$tar_file" -C "$extract_dir"; then
    die "failed to extract archive: $archive"
  fi
  local required
  for required in db.dump storage.tar.gz manifest.json SHA256SUMS; do
    [ -f "$extract_dir/$required" ] || die "restored archive is missing $required"
  done
  if ! (cd "$extract_dir" && sha256sum -c SHA256SUMS >/dev/null); then
    die "restored files failed checksum verification"
  fi
  mkdir -p "$dest"
  cp -a "$extract_dir"/. "$dest"/
  echo "Restored and verified backup in: $dest"
  echo "Next step: bash deploy/scripts/restore.sh \"$dest\" --yes"
}

COMMAND="${1:-}"
shift || true
case "$COMMAND" in
  run) cmd_run "$@" ;;
  upload) cmd_upload "$@" ;;
  flush) cmd_flush "$@" ;;
  status) cmd_status "$@" ;;
  restore) cmd_restore "$@" ;;
  *)
    echo "Usage: $0 {run|upload <backup-dir>|flush|status|restore <archive> <dest>}" >&2
    exit 1
    ;;
esac
