#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=scripts/deployment_common.sh
source "$SCRIPT_DIR/deployment_common.sh"

DRY_RUN=false
ROOT="/opt/ragbase"
CONFIG=""
BACKUP=""
CONFIRMED=false

usage() {
  cat <<'EOF'
Usage: restore_database.sh --backup FILE [--confirm] [--dry-run] [--root DIR] [--config FILE]
Restores a pg_dump custom-format backup into the configured DATABASE_URL, then runs forward migrations.
Actual execution requires --confirm. This is destructive: stop web/worker processes first and keep the pre-restore backup.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --confirm) CONFIRMED=true; shift ;;
    --root) ROOT="${2:?missing value for --root}"; shift 2 ;;
    --config) CONFIG="${2:?missing value for --config}"; shift 2 ;;
    --backup) BACKUP="${2:?missing value for --backup}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

[[ -n "$BACKUP" ]] || die "--backup FILE is required"
ROOT="$(absolute_path "$ROOT")"
CONFIG="${CONFIG:-$ROOT/shared/config.env}"

if [[ "$DRY_RUN" == "true" ]]; then
  info "dry-run: would restore $BACKUP into configured DATABASE_URL"
else
  [[ "$CONFIRMED" == "true" ]] || die "restore is destructive; pass --confirm after stopping web/worker services"
  check_config_file_permissions "$CONFIG"
  [[ -f "$BACKUP" ]] || die "backup file not found: $BACKUP"
  require_command pg_restore
fi
load_env_file "$CONFIG"
[[ -n "${DATABASE_URL:-}" ]] || die "DATABASE_URL is required"

info "backup file: $BACKUP"
if [[ "$DRY_RUN" == "true" ]]; then
  print_command systemctl stop ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
  print_command "$SCRIPT_DIR/backup_database.sh" --config "$CONFIG" --root "$ROOT"
  print_command pg_restore --clean --if-exists --no-owner --dbname "<redacted DATABASE_URL>" "$BACKUP"
  print_command env CONFIG_ENV_FILE="$CONFIG" npm --prefix "$REPO_ROOT" run db:migrate
  print_command systemctl start ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
  print_command curl -fsS "<PUBLIC_BASE_URL>/api/v1/health"
  info "dry-run complete; no database changes"
  exit 0
fi

umask 077
info "stopping application services before restore"
systemctl stop ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
info "creating a safety backup of the current database"
"$SCRIPT_DIR/backup_database.sh" --config "$CONFIG" --root "$ROOT"
pg_restore --clean --if-exists --no-owner --dbname "$DATABASE_URL" "$BACKUP"
info "running forward migrations after restore"
(cd "$REPO_ROOT" && CONFIG_ENV_FILE="$CONFIG" npm run db:migrate)
systemctl start ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
health_url="$(healthcheck_url)"
curl -fsS --retry 10 --retry-delay 3 "$health_url" >/dev/null
info "restore complete and health check passed: $health_url"