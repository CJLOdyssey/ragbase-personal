-- Widen the reasoning_effort value domain from the initial three tiers to the five
-- tiers the composer now offers (低 / 中 / 高 / 极高 / 最高 -> low / medium / high / xhigh / max).
-- Environments that already applied the three-tier check constraint are converged here,
-- because Drizzle will not re-run 0014 once its timestamp is recorded.
-- Lock risk: constraint swap takes a brief ACCESS EXCLUSIVE lock; table is small (chat runs).
-- Verification: SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--               WHERE conname = 'chat_runs_reasoning_effort_check';
ALTER TABLE "chat_runs" DROP CONSTRAINT IF EXISTS "chat_runs_reasoning_effort_check";--> statement-breakpoint
ALTER TABLE "chat_runs" ADD CONSTRAINT "chat_runs_reasoning_effort_check"
  CHECK ("chat_runs"."reasoning_effort" IS NULL OR "chat_runs"."reasoning_effort" IN ('low', 'medium', 'high', 'xhigh', 'max'));
