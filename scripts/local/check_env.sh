#!/usr/bin/env bash
# Local environment preflight for RAGBase Personal migration.
# Read-only: never prints secret values and never starts services.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

fail=0
ok() { printf '[ OK ] %s\n' "$1"; }
warn() { printf '[WARN] %s\n' "$1"; }
bad() { printf '[FAIL] %s\n' "$1"; fail=1; }

echo "== RAGBase Personal local environment check =="

if command -v node >/dev/null 2>&1; then
  node_version="$(node -v)"
  node_major="$(printf '%s' "$node_version" | sed 's/^v//' | cut -d. -f1)"
  if [ "$node_major" -ge 20 ]; then ok "Node $node_version"; else bad "Node $node_version (need >= 20)"; fi
else
  bad "node not found"
fi

if command -v npm >/dev/null 2>&1; then ok "npm $(npm -v)"; else bad "npm not found"; fi

if [ -d node_modules ]; then ok "node_modules present"; else warn "node_modules missing: run npm ci"; fi

if [ -f config/.env.local ]; then ok "config/.env.local present"; else bad "config/.env.local missing: copy config/.env.local.example and fill local values"; fi

if command -v pg_isready >/dev/null 2>&1; then
  if pg_isready -h 127.0.0.1 -p 55432 >/dev/null 2>&1; then
    ok "PostgreSQL test service on 127.0.0.1:55432"
  else
    warn "PostgreSQL 127.0.0.1:55432 not ready: run scripts/start_local_test_services.sh start"
  fi
else
  warn "pg_isready not found (install postgresql-client or use Docker)"
fi

if command -v redis-cli >/dev/null 2>&1; then
  if [ "$(redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null || true)" = "PONG" ]; then
    ok "Redis test service on 127.0.0.1:6379"
  else
    warn "Redis 127.0.0.1:6379 not ready: run scripts/start_local_test_services.sh start"
  fi
else
  warn "redis-cli not found"
fi

if [ -r /proc/meminfo ]; then
  mem_mb="$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)"
  if [ "$mem_mb" -ge 3072 ]; then
    ok "Available memory ${mem_mb} MB"
  else
    warn "Available memory ${mem_mb} MB (< 3 GB): skip build/e2e/visual, run targeted tests only"
  fi
fi

if [ -d .next ]; then ok ".next build output present"; else warn ".next missing: run npm run dev for local use (avoid full build on small hosts)"; fi

if [ -f docs/prototype/ragbase_personal.html ]; then
  ok "locked prototype present: $(sha256sum docs/prototype/ragbase_personal.html | awk '{print $1}')"
else
  warn "locked prototype missing"
fi

echo "== Next steps =="
echo "  scripts/local/db.sh init"
echo "  scripts/local/db.sh migrate"
echo "  scripts/local/service.sh start"
echo "  scripts/local/test_unit.sh"
echo "  scripts/local/test_integration.sh models"

exit "$fail"
