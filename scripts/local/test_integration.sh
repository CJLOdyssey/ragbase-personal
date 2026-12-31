#!/usr/bin/env bash
# Module-sharded integration tests (requires local PostgreSQL + Redis).
# Usage: scripts/local/test_integration.sh <shard> [shard ...]
# Shards: models | embedding | retrieval | import | auth | migration
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [ "$#" -eq 0 ]; then
  echo "Choose one or more shards (full integration run is intentionally not the default):" >&2
  echo "  models | embedding | retrieval | import | auth | migration" >&2
  exit 2
fi

files=()
for shard in "$@"; do
  case "$shard" in
    models) files+=(tests/integration/models.integration.test.ts) ;;
    embedding) files+=(tests/integration/embedding_dimension.integration.test.ts) ;;
    retrieval) files+=(tests/integration/retrieval.integration.test.ts tests/integration/retrieval_settings.integration.test.ts) ;;
    import) files+=(tests/integration/import_worker.integration.test.ts tests/integration/url_import.integration.test.ts tests/integration/chunks_reindex.integration.test.ts) ;;
    auth) files+=(tests/integration/auth.integration.test.ts) ;;
    migration) files+=(tests/integration/database_migration.integration.test.ts) ;;
    *) echo "Unknown shard: $shard" >&2; exit 2 ;;
  esac
done

if [ ! -f config/.env.local ]; then
  echo "config/.env.local missing." >&2; exit 1
fi

echo "Ensuring local test services (PostgreSQL/Redis)..."
bash scripts/start_local_test_services.sh status >/dev/null 2>&1 || bash scripts/start_local_test_services.sh start

exec node --env-file-if-exists=config/.env.local node_modules/vitest/vitest.mjs \
  run --config vitest.config.ts "${files[@]}"
