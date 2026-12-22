-- Purpose: enable pgvector 1.0.0 before creating halfvec(2048) columns and HNSW indexes.
-- Affected objects: PostgreSQL extension `vector` only.
-- Lock risk: negligible; extension creation takes a brief catalog lock on an empty or
-- already-enabled database.
-- Rollback / roll-forward: keep the extension installed; dropping it would destroy
-- vector columns and indexes. If extension creation fails because the database role
-- lacks privileges, an administrator must run `CREATE EXTENSION vector` once using
-- the database owner/superuser role, then rerun `npm run db:migrate`.
-- Verification:
--   SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';
-- Expected: vector | 1.0.0

CREATE EXTENSION IF NOT EXISTS vector;