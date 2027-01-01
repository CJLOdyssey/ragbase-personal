-- 多端点数据模型（T88）：新增 model_service_endpoints（service_id / type / base_url / 是否默认对话端点），
-- 回填既有 model_services.base_url 为 OpenAI Chat 默认对话端点；旧 base_url 与 interface_type 列暂保留为兼容镜像（expand 阶段，后续 contract 迁移再清理）。
CREATE TABLE "model_service_endpoints" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "service_id" uuid NOT NULL REFERENCES "model_services"("id") ON DELETE CASCADE,
  "type" varchar(20) NOT NULL,
  "base_url" text NOT NULL,
  "is_default_chat" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "model_service_endpoints" ADD CONSTRAINT "model_service_endpoints_type_check" CHECK ("model_service_endpoints"."type" IN ('openai-chat', 'openai-responses', 'anthropic', 'gemini', 'image-gen', 'image-edit'));--> statement-breakpoint
ALTER TABLE "model_service_endpoints" ADD CONSTRAINT "model_service_endpoints_base_url_not_blank_check" CHECK (char_length(btrim("model_service_endpoints"."base_url")) > 0);--> statement-breakpoint
ALTER TABLE "model_service_endpoints" ADD CONSTRAINT "model_service_endpoints_default_chat_type_check" CHECK ("model_service_endpoints"."is_default_chat" = false OR "model_service_endpoints"."type" IN ('openai-chat', 'openai-responses', 'anthropic', 'gemini'));--> statement-breakpoint
CREATE UNIQUE INDEX "model_service_endpoints_service_type_unique" ON "model_service_endpoints" ("service_id", "type");--> statement-breakpoint
CREATE UNIQUE INDEX "model_service_endpoints_default_chat_unique" ON "model_service_endpoints" ("service_id") WHERE "is_default_chat" = true;--> statement-breakpoint
CREATE INDEX "model_service_endpoints_service_created_idx" ON "model_service_endpoints" ("service_id", "created_at", "id");--> statement-breakpoint
CREATE TRIGGER trg_model_service_endpoints_updated_at
  BEFORE UPDATE ON "model_service_endpoints"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
INSERT INTO "model_service_endpoints" ("user_id", "service_id", "type", "base_url", "is_default_chat")
SELECT "user_id", "id", 'openai-chat', "base_url", true FROM "model_services" WHERE char_length(btrim("base_url")) > 0;--> statement-breakpoint
COMMENT ON COLUMN "model_services"."base_url" IS '已废弃（迁移 0030）：端点迁至 model_service_endpoints，本列仅作默认对话端点兼容镜像';--> statement-breakpoint
COMMENT ON COLUMN "model_services"."interface_type" IS '已废弃（迁移 0030）：端点类型改由 model_service_endpoints.type 表达，不再对外暴露'
