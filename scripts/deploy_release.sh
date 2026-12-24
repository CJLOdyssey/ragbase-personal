#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source=scripts/deployment_common.sh
source "$SCRIPT_DIR/deployment_common.sh"

DRY_RUN=false
ROOT="/opt/ragbase"
CONFIG=""
SOURCE=""
RELEASE_ID=""
SKIP_BUILD=false
RELOAD_NGINX=false

usage() {
  cat <<'EOF'
Usage: deploy_release.sh --dry-run [--root DIR] [--config FILE] [--source DIR] [--release-id ID] [--skip-build] [--reload-nginx]
Deploys a clean committed tree into /opt/ragbase/releases/<timestamp>, runs config check, build, migrations,
switches the current symlink atomically, restarts systemd units and verifies /api/v1/health.
This script is prepared for human-approved production execution; AI must only run --dry-run locally.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --root) ROOT="${2:?missing value for --root}"; shift 2 ;;
    --config) CONFIG="${2:?missing value for --config}"; shift 2 ;;
    --source) SOURCE="${2:?missing value for --source}"; shift 2 ;;
    --release-id) RELEASE_ID="${2:?missing value for --release-id}"; shift 2 ;;
    --skip-build) SKIP_BUILD=true; shift ;;
    --reload-nginx) RELOAD_NGINX=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

ROOT="$(absolute_path "$ROOT")"
CONFIG="${CONFIG:-$ROOT/shared/config.env}"
SOURCE="$(absolute_path "${SOURCE:-$SOURCE_DIR}")"
RELEASE_ID="${RELEASE_ID:-$(date -u +%Y%m%dT%H%M%SZ)}"
RELEASE_DIR="$ROOT/releases/$RELEASE_ID"
CURRENT_LINK="$ROOT/current"

[[ "$RELEASE_ID" =~ ^[A-Za-z0-9._-]+$ ]] || die "invalid release id: $RELEASE_ID"

if [[ "$DRY_RUN" == "true" ]]; then
  info "dry-run: source=$SOURCE root=$ROOT release=$RELEASE_ID config=$CONFIG"
  [[ -d "$SOURCE" ]] || die "source directory not found: $SOURCE"
  if [[ -f "$CONFIG" ]]; then
    load_env_file "$CONFIG"
  fi
else
  check_config_file_permissions "$CONFIG"
  [[ -d "$ROOT/releases" ]] || die "missing releases directory: $ROOT/releases"
  [[ ! -e "$RELEASE_DIR" ]] || die "release directory already exists (refusing reuse): $RELEASE_DIR"
  [[ -d "$SOURCE/.git" ]] || die "source must be a Git worktree: $SOURCE"
  [[ -z "$(git -C "$SOURCE" status --porcelain)" ]] || die "source worktree has uncommitted changes; commit before deploying"
  require_command git
  require_command npm
  require_command systemctl
  require_command curl
  id ragbase >/dev/null 2>&1 || die "system user ragbase is required"
  [[ -f "$ROOT/shared/config.env" ]] || die "missing $ROOT/shared/config.env"
  load_env_file "$CONFIG"
  [[ -n "${PUBLIC_BASE_URL:-}" ]] || die "PUBLIC_BASE_URL is required"
fi

if [[ "$DRY_RUN" == "true" ]]; then
  info "step 1/8: preflight production config check (CONFIG_ENV_FILE=$CONFIG)"
  print_command env CONFIG_ENV_FILE="$CONFIG" NODE_ENV=production npm --prefix "$SOURCE" run config:check
  info "step 2/8: backup PostgreSQL and config"
  run_cmd "$SCRIPT_DIR/backup_database.sh" --dry-run --root "$ROOT" --config "$CONFIG"
  info "step 3/8: export clean Git tree into $RELEASE_DIR"
  print_command mkdir -p "$RELEASE_DIR"
  print_command git -C "$SOURCE" archive HEAD
  print_command tar -x -C "$RELEASE_DIR"
  print_command install -d -m 750 -o ragbase -g ragbase "$RELEASE_DIR/tmp"
  if [[ "$SKIP_BUILD" == "true" ]]; then
    info "step 4/8: build skipped by --skip-build"
  else
    info "step 4/8: install locked dependencies and build"
    print_command npm --prefix "$RELEASE_DIR" ci --include=dev
    print_command env CONFIG_ENV_FILE="$CONFIG" NODE_ENV=production npm --prefix "$RELEASE_DIR" run build
  fi
  info "step 5/8: run database migrations"
  print_command env CONFIG_ENV_FILE="$CONFIG" NODE_ENV=production npm --prefix "$RELEASE_DIR" run db:migrate
  info "step 6/8: atomically switch $CURRENT_LINK to $RELEASE_DIR"
  print_command ln -sfn "$RELEASE_DIR" "$CURRENT_LINK.next"
  print_command mv -Tf "$CURRENT_LINK.next" "$CURRENT_LINK"
  if [[ "$RELOAD_NGINX" == "true" ]]; then
    print_command nginx -t
    print_command systemctl reload nginx
  fi
  info "step 7/8: restart web and worker services"
  print_command systemctl restart ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
  info "step 8/8: health check and automatic rollback on failure"
  print_command curl -fsS --retry 10 --retry-delay 3 "<PUBLIC_BASE_URL>/api/v1/health"
  print_command "$SCRIPT_DIR/rollback_release.sh" --root "$ROOT" --config "$CONFIG" --previous-of "$RELEASE_DIR"
  info "dry-run complete; no files, database or services changed"
  exit 0
fi

info "step 1/8: preflight production config check"
(cd "$SOURCE" && CONFIG_ENV_FILE="$CONFIG" NODE_ENV=production npm run config:check)

info "step 2/8: backup PostgreSQL and config"
"$SCRIPT_DIR/backup_database.sh" --root "$ROOT" --config "$CONFIG"

info "step 3/8: export clean Git tree into $RELEASE_DIR"
mkdir -p "$RELEASE_DIR"
git -C "$SOURCE" archive HEAD | tar -x -C "$RELEASE_DIR"
install -d -m 750 -o ragbase -g ragbase "$RELEASE_DIR/tmp"

if [[ "$SKIP_BUILD" != "true" ]]; then
  info "step 4/8: install locked dependencies and build"
  (cd "$RELEASE_DIR" && npm ci --include=dev)
  (cd "$RELEASE_DIR" && CONFIG_ENV_FILE="$CONFIG" NODE_ENV=production npm run build)
else
  info "step 4/8: build skipped by --skip-build"
fi
chown -R ragbase:ragbase "$RELEASE_DIR/tmp"
if [[ -d "$RELEASE_DIR/.next" ]]; then
  chown -R ragbase:ragbase "$RELEASE_DIR/.next"
fi

info "step 5/8: run database migrations"
(cd "$RELEASE_DIR" && CONFIG_ENV_FILE="$CONFIG" NODE_ENV=production npm run db:migrate)

PREVIOUS_TARGET=""
if [[ -L "$CURRENT_LINK" ]]; then
  PREVIOUS_TARGET="$(readlink "$CURRENT_LINK")"
fi

info "step 6/8: atomically switch $CURRENT_LINK to $RELEASE_DIR"
ln -sfn "$RELEASE_DIR" "$CURRENT_LINK.next"
mv -Tf "$CURRENT_LINK.next" "$CURRENT_LINK"

if [[ "$RELOAD_NGINX" == "true" ]]; then
  info "validating and reloading Nginx"
  nginx -t
  systemctl reload nginx
fi

info "step 7/8: restart web and worker services"
systemctl restart ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker

info "step 8/8: health check"
HEALTH_URL="$(healthcheck_url)"
if curl -fsS --retry 10 --retry-delay 3 "$HEALTH_URL" >/dev/null; then
  info "deploy complete: release $RELEASE_ID is active"
  exit 0
fi

warn "health check failed: $HEALTH_URL"
if [[ -n "$PREVIOUS_TARGET" && -d "$PREVIOUS_TARGET" ]]; then
  warn "rolling back to previous release: $PREVIOUS_TARGET"
  "$SCRIPT_DIR/rollback_release.sh" --root "$ROOT" --config "$CONFIG" --to "$PREVIOUS_TARGET"
else
  warn "no previous release found; manual intervention required"
fi
exit 1