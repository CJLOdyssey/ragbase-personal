#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deployment_common.sh
source "$SCRIPT_DIR/deployment_common.sh"

DRY_RUN=false
ROOT="/opt/ragbase"
CONFIG=""
OUTPUT_DIR=""
KEEP_DAYS=30

usage() {
  cat <<'EOF'
Usage: backup_database.sh [--dry-run] [--root DIR] [--config FILE] [--output-dir DIR] [--keep-days N]
Creates a PostgreSQL custom-format backup and a private copy of the environment file.
Never prints config values. Set --dry-run to print actions without writing files or contacting PostgreSQL.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --root) ROOT="${2:?missing value for --root}"; shift 2 ;;
    --config) CONFIG="${2:?missing value for --config}"; shift 2 ;;
    --output-dir) OUTPUT_DIR="${2:?missing value for --output-dir}"; shift 2 ;;
    --keep-days) KEEP_DAYS="${2:?missing value for --keep-days}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

ROOT="$(absolute_path "$ROOT")"
CONFIG="${CONFIG:-$ROOT/shared/config.env}"
OUTPUT_DIR="${OUTPUT_DIR:-$ROOT/shared/backups}"
[[ "$KEEP_DAYS" =~ ^[0-9]+$ ]] || die "--keep-days must be a non-negative integer"

if [[ "$DRY_RUN" == "true" ]]; then
  info "dry-run: would validate config $CONFIG (must be chmod 600)"
else
  check_config_file_permissions "$CONFIG"
  require_command pg_dump
  require_command pg_restore
fi
load_env_file "$CONFIG"
[[ -n "${DATABASE_URL:-}" ]] || die "DATABASE_URL is required"
[[ "$DATABASE_URL" != *replace_with* ]] || die "DATABASE_URL still contains a placeholder"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE="$OUTPUT_DIR/database_${STAMP}.dump"
CONFIG_BACKUP="$OUTPUT_DIR/config_${STAMP}.env"
TMP_FILE="${BACKUP_FILE}.partial"

info "destination: $BACKUP_FILE"
info "config backup: $CONFIG_BACKUP (contents not logged)"
if [[ "$DRY_RUN" == "true" ]]; then
  print_command mkdir -p "$OUTPUT_DIR"
  print_command chmod 700 "$OUTPUT_DIR"
  print_command pg_dump --dbname "<redacted DATABASE_URL>" --format=custom --no-owner --file "$TMP_FILE"
  print_command pg_restore --list "$TMP_FILE"
  print_command chmod 600 "$TMP_FILE" "$CONFIG_BACKUP"
  print_command mv "$TMP_FILE" "$BACKUP_FILE"
  print_command cp "$CONFIG" "$CONFIG_BACKUP"
  print_command find "$OUTPUT_DIR" -maxdepth 1 -type f -name "database_*.dump" -mtime "+$KEEP_DAYS" -delete
  print_command find "$OUTPUT_DIR" -maxdepth 1 -type f -name "config_*.env" -mtime "+$KEEP_DAYS" -delete
  info "dry-run complete; no backup written"
  exit 0
fi

umask 077
mkdir -p "$OUTPUT_DIR"
chmod 700 "$OUTPUT_DIR"
pg_dump --dbname "$DATABASE_URL" --format=custom --no-owner --file "$TMP_FILE"
pg_restore --list "$TMP_FILE" >/dev/null
cp "$CONFIG" "$CONFIG_BACKUP"
chmod 600 "$TMP_FILE" "$CONFIG_BACKUP"
mv "$TMP_FILE" "$BACKUP_FILE"
find "$OUTPUT_DIR" -maxdepth 1 -type f -name "database_*.dump" -mtime "+$KEEP_DAYS" -delete
find "$OUTPUT_DIR" -maxdepth 1 -type f -name "config_*.env" -mtime "+$KEEP_DAYS" -delete
info "backup complete: $BACKUP_FILE (verified with pg_restore --list)"