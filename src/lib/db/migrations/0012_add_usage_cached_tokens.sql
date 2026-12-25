-- T44: record prompt-cache telemetry per model call so the usage page can show a real hit rate.
-- Affected objects: one nullable integer column on usage_events plus one range check.
-- Lock risk: adds a nullable column with no default on a small table; no rewrite or backfill.
-- Nullable on purpose: NULL means "provider returned no cache telemetry", which must stay
-- distinguishable from a measured zero hit rate.
-- Rollback / roll-forward: roll back app and keep the column; forward-fix preferred.
-- Verification: SELECT column_name, is_nullable FROM information_schema.columns
--   WHERE table_name = 'usage_events' AND column_name = 'cached_tokens';
ALTER TABLE "usage_events" ADD COLUMN "cached_tokens" integer;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_cached_tokens_check" CHECK ("usage_events"."cached_tokens" IS NULL OR "usage_events"."cached_tokens" >= 0);
