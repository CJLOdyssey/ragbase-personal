#!/usr/bin/env bash
# Database helper for local RAGBase Personal development.
# Usage: scripts/local/db.sh init|migrate|reset|status [--test] [--yes]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

CMD="${1:-}"; shift || true
USE_TEST_DB=0
CONFIRM=0
for arg in "$@"; do
  case "$arg" in
    --test) USE_TEST_DB=1 ;;
    --yes) CONFIRM=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -f config/.env.local ]; then
  echo "config/.env.local is missing. Copy config/.env.local.example first." >&2
  exit 1
fi
# shellcheck disable=SC1091
set -a; . config/.env.local; set +a

if [ "$USE_TEST_DB" = "1" ]; then
  DB_URL="${TEST_DATABASE_URL:-}"
else
  DB_URL="${DATABASE_URL:-}"
fi
if [ -z "$DB_URL" ]; then
  echo "Database URL is not configured (set DATABASE_URL or TEST_DATABASE_URL)." >&2
  exit 1
fi

require_local_db() {
  local host
  host="$(printf '%s' "$DB_URL" | sed -E 's#^[a-z]+://([^@/]+@)?([^:/?]+).*#\2#')"
  case "$host" in
    localhost|127.0.0.1|::1|postgres|db) ;;
    *) echo "Refusing: target host '$host' is not local." >&2; exit 1 ;;
  esac
}

run_migrate() {
  if [ "$USE_TEST_DB" = "1" ]; then
    DATABASE_URL="$DB_URL" npx tsx scripts/db_migrate.ts
  else
    npm run db:migrate
  fi
}

case "$CMD" in
  init)
    if [ "$USE_TEST_DB" = "1" ]; then
      bash scripts/start_local_test_services.sh start
    else
      bash scripts/start_local_test_services.sh start
    fi
    run_migrate
    echo "Database initialized and migrations applied."
    ;;
  migrate)
    run_migrate
    ;;
  status)
    if command -v psql >/dev/null 2>&1; then
      psql "$DB_URL" -Atc "select count(*) || ' migrations applied' from drizzle.__drizzle_migrations;" 2>/dev/null || echo "Migration table not found; run db.sh migrate."
    else
      echo "psql not installed; cannot query migration status."
    fi
    ;;
  reset)
    require_local_db
    if [ "$CONFIRM" != "1" ]; then
      echo "Refusing to reset without --yes. Target (redacted): $DB_URL" >&2
      exit 1
    fi
    psql "$DB_URL" -v ON_ERROR_STOP=1 -c 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS drizzle CASCADE;' >/dev/null
    run_migrate
    echo "Local database schema reset and migrated (no seed data)."
    ;;
  *)
    echo "Usage: scripts/local/db.sh init|migrate|reset|status [--test] [--yes]" >&2
    exit 2
    ;;
esac
