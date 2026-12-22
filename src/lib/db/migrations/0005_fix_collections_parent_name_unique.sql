-- Purpose: enforce case-insensitive collection name uniqueness per parent directory.
-- The baseline index omitted parent_id, so sibling folders under different parents
-- in one knowledge base could not share a name. This forward migration rebuilds
-- the partial unique index on (kb_id, parent_id, lower(name)) for active non-root rows.
-- Affected objects: collections_kb_parent_name_unique (expression partial index).
-- Lock risk: brief SHARE/ACCESS EXCLUSIVE lock on collections during DROP/CREATE INDEX;
-- acceptable for the personal-scale table, run in a maintenance window on large data.
-- Rollback/forward: prefer forward fix; only on a one-off environment, drop this index
-- and recreate the previous definition after confirming no data depends on it.
-- Verification: SELECT indexdef FROM pg_indexes WHERE indexname = 'collections_kb_parent_name_unique';
-- Expect UNIQUE INDEX on (kb_id, parent_id, lower(name)) WHERE parent_id IS NOT NULL AND deleted_at IS NULL.
-- Data dictionary update: docs/data_dictionary.md collections index and migration chain.
DROP INDEX "collections_kb_parent_name_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "collections_kb_parent_name_unique" ON "collections" USING btree ("kb_id","parent_id",lower("name")) WHERE "collections"."parent_id" IS NOT NULL AND "collections"."deleted_at" IS NULL;