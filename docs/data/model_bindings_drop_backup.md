# 0026 删除 model_bindings 前的备份与回滚说明

迁移文件：`src/lib/db/migrations/0026_remove_model_bindings_and_auto_model.sql`

## 适用范围

本迁移只应先在本地/测试库验证。共享或生产数据库必须由人类确认备份完成后，再在维护窗口执行；禁止对真实库直接执行不可逆 DROP。

## 备份 SQL（前滚前执行）

```sql
-- 1) 完整备份默认模型绑定表（结构 + 数据）
CREATE TABLE IF NOT EXISTS "model_bindings_backup_0026" AS
TABLE "model_bindings";

-- 2) 备份知识库当前索引模型配置（用于核对回填结果与回滚）
CREATE TABLE IF NOT EXISTS "knowledge_bases_embedding_backup_0026" AS
SELECT "id", "user_id", "embedding_model_id"
FROM "knowledge_bases";

-- 3) 备份 chat_runs 的运行来源取值分布（可选审计）
CREATE TABLE IF NOT EXISTS "chat_runs_model_source_backup_0026" AS
SELECT "id", "model_source", "provider_fallback"
FROM "chat_runs"
WHERE "model_source" IS NOT NULL;
```

导出文件备份（可选，便于离线留存）：

```bash
pg_dump "$DATABASE_URL" -t model_bindings -t knowledge_bases > backup_before_0026.sql
```

## 前滚前核对

```sql
-- 每个用户最多一条 embedding 绑定（预期 0 行）
SELECT user_id, count(*) FROM model_bindings WHERE binding_key = 'embedding' GROUP BY user_id HAVING count(*) > 1;

-- 预计会被回填的知识库（embedding_model_id 为空且存在有效 embedding 绑定）
SELECT count(*) AS to_backfill
FROM knowledge_bases kb
JOIN model_bindings mb ON mb.user_id = kb.user_id AND mb.binding_key = 'embedding'
JOIN models m ON m.id = mb.model_id AND m.user_id = mb.user_id AND m.model_type = 'embedding'
WHERE kb.embedding_model_id IS NULL;
```

## 前滚

1. 停止写入流量或进入维护窗口。
2. 执行上面的备份 SQL，并确认备份表行数与原表一致。
3. 执行 `0026_remove_model_bindings_and_auto_model.sql`（或运行应用既有迁移入口）。
4. 核对：

```sql
-- 有旧绑定的知识库均已回填，已有值未被覆盖
SELECT count(*) AS still_null
FROM knowledge_bases kb
WHERE kb.embedding_model_id IS NULL;

-- 表已删除（预期 0 行）
SELECT to_regclass('public.model_bindings');
```

`still_null` 中的知识库即「无旧绑定」的历史数据，保持 NULL；应用会在列表/详情/导入前提示用户选择已启用的嵌入模型。

## 回滚（仅备份保留期内可执行）

```sql
BEGIN;
CREATE TABLE "model_bindings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "binding_key" varchar(30) NOT NULL,
  "model_id" uuid NOT NULL REFERENCES "models"("id") ON DELETE RESTRICT,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
INSERT INTO "model_bindings" SELECT * FROM "model_bindings_backup_0026";
CREATE UNIQUE INDEX "model_bindings_user_binding_unique" ON "model_bindings" ("user_id", "binding_key");
ALTER TABLE "model_bindings" ADD CONSTRAINT "model_bindings_binding_key_check"
  CHECK ("binding_key" IN ('chat', 'embedding', 'fallback_chat'));

UPDATE "knowledge_bases" kb
SET "embedding_model_id" = b."embedding_model_id"
FROM "knowledge_bases_embedding_backup_0026" b
WHERE kb."id" = b."id";

UPDATE "chat_runs" r
SET "model_source" = b."model_source"
FROM "chat_runs_model_source_backup_0026" b
WHERE r."id" = b."id";

ALTER TABLE "chat_runs" DROP CONSTRAINT IF EXISTS "chat_runs_model_source_check";
ALTER TABLE "chat_runs" ADD CONSTRAINT "chat_runs_model_source_check"
  CHECK ("model_source" IS NULL OR "model_source" IN ('request', 'session', 'binding', 'fallback'));
COMMIT;
```

回滚后需同时回滚应用代码到 0026 之前的版本；旧代码依赖 `model_bindings` 与 `fallback_chat`。
