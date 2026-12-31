#!/usr/bin/env bash
# Run one test file or directory with the appropriate env.
# Usage: scripts/local/test_single.sh <path>
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

TARGET="${1:-}"
if [ -z "$TARGET" ] || [ ! -e "$TARGET" ]; then
  echo "Usage: scripts/local/test_single.sh <existing test file or directory>" >&2
  exit 2
fi

if printf '%s' "$TARGET" | grep -q '^tests/integration'; then
  exec node --env-file-if-exists=config/.env.local node_modules/vitest/vitest.mjs \
    run --config vitest.config.ts "$TARGET"
fi
exec npx vitest run --config vitest.config.ts "$TARGET"
