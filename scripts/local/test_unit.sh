#!/usr/bin/env bash
# Targeted unit tests only (never defaults to the full unit suite).
# Usage: scripts/local/test_unit.sh [test-file ...]
# With no arguments runs the model-service focused unit subset.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [ "$#" -eq 0 ]; then
  set -- \
    tests/unit/embedding_client.test.ts \
    tests/unit/embedding_dimension.test.ts \
    tests/unit/model_validation.test.ts \
    tests/unit/model_provider_client.test.ts \
    tests/unit/ui_ai_services.test.ts \
    tests/unit/retrieval_rerank.test.ts \
    tests/unit/db_migration_order.test.ts
fi
for f in "$@"; do
  [ -f "$f" ] || { echo "Missing test file: $f" >&2; exit 1; }
done
exec npx vitest run --config vitest.config.ts "$@"
