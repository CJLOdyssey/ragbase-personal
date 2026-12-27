-- 引入第三态 direct：本次回答没有任何检索依据（未选知识库、未挂附件，或
-- 只依赖附件内容），回答由模型通用能力给出，既不是“命中资料”（rag），
-- 也不是“该命中却没命中”（no_hit）。
-- 把“没有范围”继续记成 no_hit 会污染命中率统计，并让界面误报未命中。
ALTER TABLE "chat_runs" DROP CONSTRAINT IF EXISTS "chat_runs_answer_type_check";--> statement-breakpoint
ALTER TABLE "chat_runs" ADD CONSTRAINT "chat_runs_answer_type_check"
  CHECK ("answer_type" IN ('rag', 'direct', 'no_hit'));
