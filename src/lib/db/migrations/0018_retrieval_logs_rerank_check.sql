-- schema 里定义了 retrieval_logs_rerank_disabled_check，但生产库从未创建该约束，
-- 导致 drizzle 快照与真实库漂移：任何 re-generate 都会产出错误的差异。
-- 这里把不变量补回库中：在重排能力真正落地前，日志里的 rerank_enabled 只能为 false，
-- 防止“以为开了重排其实没生效”的静默错误。
ALTER TABLE "retrieval_logs" DROP CONSTRAINT IF EXISTS "retrieval_logs_rerank_disabled_check";--> statement-breakpoint
ALTER TABLE "retrieval_logs" ADD CONSTRAINT "retrieval_logs_rerank_disabled_check"
  CHECK ("rerank_enabled" = false);
