-- Record the reasoning effort a user picked for one question, so retries and the
-- run detail view replay the same setting instead of the provider default.
-- Affected objects: one nullable varchar column plus a value-domain check on chat_runs.
-- Lock risk: adding a nullable column without default is metadata-only on PostgreSQL.
-- Idempotent on purpose: this file's journal timestamp had to be corrected (it was
-- smaller than 0013, so Drizzle would treat it as already applied and skip it), and a
-- database that ran the earlier revision must be able to re-run it without failing.
-- Rollback / roll-forward: column can stay in place for an app rollback; forward-fix preferred.
-- Verification: SELECT reasoning_effort, count(*) FROM chat_runs GROUP BY 1;
ALTER TABLE "chat_runs" ADD COLUMN IF NOT EXISTS "reasoning_effort" varchar(12);--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chat_runs_reasoning_effort_check'
  ) THEN
    ALTER TABLE "chat_runs" ADD CONSTRAINT "chat_runs_reasoning_effort_check"
      CHECK ("chat_runs"."reasoning_effort" IS NULL OR "chat_runs"."reasoning_effort" IN ('low', 'medium', 'high', 'xhigh', 'max'));
  END IF;
END $$;
