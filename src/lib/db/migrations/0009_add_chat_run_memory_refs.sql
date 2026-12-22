-- T21: persist the exact long-term memory snapshots injected into each chat run.
-- Purpose: expose truthful per-run memory provenance for the chat page without re-deriving past state.
-- Impact: adds chat_runs.memory_refs_json jsonb NOT NULL DEFAULT '[]' (expand-only, nullable-free default avoids backfill).
-- Lock risk: brief ACCESS EXCLUSIVE lock when adding a column with constant default on existing chat_runs rows; no table rewrite in PostgreSQL 11+.
-- Rollback/forward: roll back app and keep the compatible column; use a later migration to contract after an observation period.
-- Verification: SELECT count(*) FROM chat_runs WHERE memory_refs_json IS NULL; SELECT column_default FROM information_schema.columns WHERE table_name='chat_runs' AND column_name='memory_refs_json';
ALTER TABLE "chat_runs" ADD COLUMN "memory_refs_json" jsonb DEFAULT '[]'::jsonb NOT NULL;
