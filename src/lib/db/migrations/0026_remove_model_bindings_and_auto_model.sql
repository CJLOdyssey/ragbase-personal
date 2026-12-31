-- 0026: 回填知识库索引模型，清理默认模型绑定表并引入确定性自动选模来源。
-- 前滚前请先执行 docs/data/model_bindings_drop_backup.md 中的备份 SQL。
-- 1) 用旧 embedding 绑定回填尚未设置索引模型的知识库；已有值保持不变，无旧绑定保持 NULL。
UPDATE "knowledge_bases" AS kb
SET "embedding_model_id" = mb."model_id"
FROM "model_bindings" AS mb
INNER JOIN "models" AS m
  ON m."id" = mb."model_id"
  AND m."user_id" = mb."user_id"
WHERE kb."user_id" = mb."user_id"
  AND mb."binding_key" = 'embedding'
  AND kb."embedding_model_id" IS NULL
  AND m."model_type" = 'embedding';

-- 2) 运行来源只保留 request / session / auto；历史 binding/fallback 归一为 auto。
UPDATE "chat_runs"
SET "model_source" = 'auto'
WHERE "model_source" IN ('binding', 'fallback');

ALTER TABLE "chat_runs"
  DROP CONSTRAINT IF EXISTS "chat_runs_model_source_check";
ALTER TABLE "chat_runs"
  ADD CONSTRAINT "chat_runs_model_source_check"
  CHECK ("model_source" IS NULL OR "model_source" IN ('request', 'session', 'auto'));

-- 3) 删除默认模型绑定表（含唯一索引与 updated_at 触发器）。
DROP TABLE IF EXISTS "model_bindings";
