-- Record the reasoning effort a user picked for one question, so retries and the
-- run detail view replay the same setting instead of the provider default.
-- Affected objects: one nullable varchar column plus a value-domain check on chat_runs.
-- Lock risk: adding a nullable column without default is metadata-only on PostgreSQL.
-- Rollback / roll-forward: column can stay in place for an app rollback; forward-fix preferred.
-- Verification: SELECT reasoning_effort, count(*) FROM chat_runs GROUP BY 1;
ALTER TABLE "chat_runs" ADD COLUMN "reasoning_effort" varchar(12);--> statement-breakpoint
ALTER TABLE "chat_runs" ADD CONSTRAINT "chat_runs_reasoning_effort_check" CHECK ("chat_runs"."reasoning_effort" IS NULL OR "chat_runs"."reasoning_effort" IN ('low', 'medium', 'high', 'xhigh', 'max'));
