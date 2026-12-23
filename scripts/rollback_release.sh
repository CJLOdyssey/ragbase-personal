#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scripts/deployment_common.sh
source "$SCRIPT_DIR/deployment_common.sh"

DRY_RUN=false
ROOT="/opt/ragbase"
CONFIG=""
TARGET=""
PREVIOUS_OF=""

usage() {
  cat <<'EOF'
Usage: rollback_release.sh [--dry-run] [--root DIR] [--config FILE] [--to RELEASE|--previous-of RELEASE]
Switches /opt/ragbase/current to a previous release directory, restarts web/worker units and verifies health.
Database migrations are not reverted; they must remain backward compatible for one release.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --root) ROOT="${2:?missing value for --root}"; shift 2 ;;
    --config) CONFIG="${2:?missing value for --config}"; shift 2 ;;
    --to) TARGET="${2:?missing value for --to}"; shift 2 ;;
    --previous-of) PREVIOUS_OF="${2:?missing value for --previous-of}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

ROOT="$(absolute_path "$ROOT")"
CONFIG="${CONFIG:-$ROOT/shared/config.env}"
CURRENT_LINK="$ROOT/current"
RELEASES_DIR="$ROOT/releases"
CURRENT_TARGET=""
if [[ -L "$CURRENT_LINK" ]]; then
  CURRENT_TARGET="$(readlink -f "$CURRENT_LINK" 2>/dev/null || readlink "$CURRENT_LINK")"
fi

resolve_target() {
  local candidate="$1"
  if [[ -d "$candidate" ]]; then
    printf '%s\n' "$candidate"
  elif [[ -d "$RELEASES_DIR/$candidate" ]]; then
    printf '%s\n' "$RELEASES_DIR/$candidate"
  else
    die "release directory not found: $candidate"
  fi
}

if [[ -n "$TARGET" ]]; then
  TARGET="$(resolve_target "$TARGET")"
elif [[ -n "$PREVIOUS_OF" ]]; then
  PREVIOUS_OF="$(resolve_target "$PREVIOUS_OF")"
  TARGET=""
  while IFS= read -r release; do
    if [[ "$release" != "$PREVIOUS_OF" && "$release" != "$CURRENT_TARGET" ]]; then
      TARGET="$release"
      break
    fi
  done < <(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null | sort -nr | cut -d' ' -f2-)
  [[ -n "$TARGET" ]] || die "no previous release found for $PREVIOUS_OF"
else
  [[ -d "$RELEASES_DIR" ]] || die "missing releases directory: $RELEASES_DIR"
  while IFS= read -r release; do
    if [[ "$release" != "$CURRENT_TARGET" ]]; then
      TARGET="$release"
      break
    fi
  done < <(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null | sort -nr | cut -d' ' -f2-)
  [[ -n "$TARGET" ]] || die "no previous release available under $RELEASES_DIR"
fi

case "$TARGET" in
  "$RELEASES_DIR"/*) ;;
  *) die "rollback target must be under $RELEASES_DIR: $TARGET" ;;
esac

info "rollback target: $TARGET"
if [[ -f "$CONFIG" ]]; then
  load_env_file "$CONFIG"
fi

if [[ "$DRY_RUN" == "true" ]]; then
  print_command ln -sfn "$TARGET" "$CURRENT_LINK.next"
  print_command mv -Tf "$CURRENT_LINK.next" "$CURRENT_LINK"
  print_command systemctl restart ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
  print_command curl -fsS --retry 10 --retry-delay 3 "<PUBLIC_BASE_URL>/api/v1/health"
  info "dry-run complete; symlink and services unchanged"
  exit 0
fi

require_command systemctl
require_command curl
check_config_file_permissions "$CONFIG"
ln -sfn "$TARGET" "$CURRENT_LINK.next"
mv -Tf "$CURRENT_LINK.next" "$CURRENT_LINK"
systemctl restart ragbase-web ragbase-import-worker ragbase-cleanup-worker ragbase-backup-worker
HEALTH_URL="$(healthcheck_url)"
curl -fsS --retry 10 --retry-delay 3 "$HEALTH_URL" >/dev/null
info "rollback complete and health check passed: $TARGET"