-- Purpose: maintain `updated_at` on Better Auth tables that expose the column
-- so ORM writes cannot leave stale modification timestamps.
-- Affected objects: BEFORE UPDATE triggers on accounts, sessions, verifications;
-- reuses `set_updated_at()` created by the earlier trigger migration.
-- Lock risk: negligible on empty/new tables; trigger creation takes a brief
-- SHARE ROW EXCLUSIVE lock per table and does not rewrite rows.
-- Rollback / roll-forward: forward-fix is preferred. For non-production
-- rollback, drop the three triggers below without dropping columns or
-- `set_updated_at()` because existing business tables still depend on it.
-- Verification:
--   SELECT event_object_table, trigger_name
--   FROM information_schema.triggers
--   WHERE trigger_name LIKE 'trg_%_updated_at' ORDER BY 1;
-- Expected: 19 trigger rows (16 business tables + 3 authentication tables).

DROP TRIGGER IF EXISTS trg_accounts_updated_at ON "accounts";
--> statement-breakpoint
CREATE TRIGGER trg_accounts_updated_at
  BEFORE UPDATE ON "accounts"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_sessions_updated_at ON "sessions";
--> statement-breakpoint
CREATE TRIGGER trg_sessions_updated_at
  BEFORE UPDATE ON "sessions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_verifications_updated_at ON "verifications";
--> statement-breakpoint
CREATE TRIGGER trg_verifications_updated_at
  BEFORE UPDATE ON "verifications"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();