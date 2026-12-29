-- 批次 10 索引结构与观测：
-- 1) 入库索引增强写入的分块附带 auto_index_source_chunk 元数据，补函数索引加速按源分块回链；
-- 2) 文档级索引版本快照表，支持按版本号回溯（回滚后检索结果可复现）；
-- 3) 对话回答置信度快照列，低置信度提示随 run 持久化。
ALTER TABLE "chat_runs" ADD COLUMN IF NOT EXISTS "confidence_json" jsonb;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "index_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE restrict,
  "document_id" uuid NOT NULL REFERENCES "documents"("id") ON DELETE cascade,
  "kb_id" uuid NOT NULL,
  "version_no" integer NOT NULL,
  "restored_from_version" integer,
  "chunk_count" integer NOT NULL DEFAULT 0,
  "parse_config_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "chunks_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "index_versions_version_no_check" CHECK ("version_no" >= 1),
  CONSTRAINT "index_versions_restored_from_version_check"
    CHECK ("restored_from_version" IS NULL OR "restored_from_version" >= 1),
  CONSTRAINT "index_versions_chunk_count_check" CHECK ("chunk_count" >= 0),
  CONSTRAINT "index_versions_document_version_unique" UNIQUE ("document_id", "version_no")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "index_versions_user_document_idx"
  ON "index_versions" ("user_id", "document_id", "version_no" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_auto_index_source_idx"
  ON "chunks" ("document_id", ("metadata_json"->>'auto_index_source_chunk'))
  WHERE "metadata_json" ? 'auto_index_source_chunk';