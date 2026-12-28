-- 精准重排落地：检索日志的 rerank_enabled 记录本次是否实际应用了重排，
-- 不再是只能为 false 的占位约束。
ALTER TABLE "retrieval_logs" DROP CONSTRAINT IF EXISTS "retrieval_logs_rerank_disabled_check";--> statement-breakpoint
-- 多轮改写观测：query 列保留用户原句，rewritten_query 记录实际检索用的改写句（未改写为 NULL）。
ALTER TABLE "retrieval_logs" ADD COLUMN IF NOT EXISTS "rewritten_query" text;--> statement-breakpoint
ALTER TABLE "retrieval_logs" DROP CONSTRAINT IF EXISTS "retrieval_logs_rewritten_query_check";--> statement-breakpoint
ALTER TABLE "retrieval_logs" ADD CONSTRAINT "retrieval_logs_rewritten_query_check"
  CHECK ("rewritten_query" IS NULL OR (char_length(btrim("rewritten_query")) > 0 AND char_length("rewritten_query") <= 500));
