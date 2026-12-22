-- Purpose: maintain `updated_at` on every table that exposes the column so ORM
-- writes cannot accidentally leave stale modification timestamps.
-- Affected objects: function `set_updated_at()` and one BEFORE UPDATE trigger on:
--   users, site_config, knowledge_bases, collections, documents, chunks, import_jobs,
--   model_services, models, model_bindings, chat_sessions, chat_runs, memories,
--   memory_settings, user_settings, feedbacks.
-- Lock risk: negligible on empty/new tables; trigger creation takes a brief
-- SHARE ROW EXCLUSIVE lock per table and does not rewrite rows.
-- Rollback / roll-forward: preferred forward fix is replacing the function body or
-- adding a corrective migration. To roll back in a non-production environment,
-- drop each trigger below and then `DROP FUNCTION set_updated_at();` without
-- affecting existing data columns. In production, restore the pre-migration backup
-- if trigger behavior must be removed because rows already depend on it.
-- Verification:
--   SELECT event_object_table, trigger_name
--   FROM information_schema.triggers
--   WHERE trigger_name LIKE 'trg_%_updated_at' ORDER BY 1;
-- Expected: 16 trigger rows.

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_users_updated_at ON "users";
--> statement-breakpoint
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON "users"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_site_config_updated_at ON "site_config";
--> statement-breakpoint
CREATE TRIGGER trg_site_config_updated_at
  BEFORE UPDATE ON "site_config"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_knowledge_bases_updated_at ON "knowledge_bases";
--> statement-breakpoint
CREATE TRIGGER trg_knowledge_bases_updated_at
  BEFORE UPDATE ON "knowledge_bases"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_collections_updated_at ON "collections";
--> statement-breakpoint
CREATE TRIGGER trg_collections_updated_at
  BEFORE UPDATE ON "collections"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_documents_updated_at ON "documents";
--> statement-breakpoint
CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON "documents"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_chunks_updated_at ON "chunks";
--> statement-breakpoint
CREATE TRIGGER trg_chunks_updated_at
  BEFORE UPDATE ON "chunks"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_import_jobs_updated_at ON "import_jobs";
--> statement-breakpoint
CREATE TRIGGER trg_import_jobs_updated_at
  BEFORE UPDATE ON "import_jobs"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_model_services_updated_at ON "model_services";
--> statement-breakpoint
CREATE TRIGGER trg_model_services_updated_at
  BEFORE UPDATE ON "model_services"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_models_updated_at ON "models";
--> statement-breakpoint
CREATE TRIGGER trg_models_updated_at
  BEFORE UPDATE ON "models"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_model_bindings_updated_at ON "model_bindings";
--> statement-breakpoint
CREATE TRIGGER trg_model_bindings_updated_at
  BEFORE UPDATE ON "model_bindings"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_chat_sessions_updated_at ON "chat_sessions";
--> statement-breakpoint
CREATE TRIGGER trg_chat_sessions_updated_at
  BEFORE UPDATE ON "chat_sessions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_chat_runs_updated_at ON "chat_runs";
--> statement-breakpoint
CREATE TRIGGER trg_chat_runs_updated_at
  BEFORE UPDATE ON "chat_runs"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_memories_updated_at ON "memories";
--> statement-breakpoint
CREATE TRIGGER trg_memories_updated_at
  BEFORE UPDATE ON "memories"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_memory_settings_updated_at ON "memory_settings";
--> statement-breakpoint
CREATE TRIGGER trg_memory_settings_updated_at
  BEFORE UPDATE ON "memory_settings"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_user_settings_updated_at ON "user_settings";
--> statement-breakpoint
CREATE TRIGGER trg_user_settings_updated_at
  BEFORE UPDATE ON "user_settings"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_feedbacks_updated_at ON "feedbacks";
--> statement-breakpoint
CREATE TRIGGER trg_feedbacks_updated_at
  BEFORE UPDATE ON "feedbacks"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();