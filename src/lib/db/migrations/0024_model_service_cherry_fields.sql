-- 模型服务页结构回流（T49）：服务商接口类型/API 选项、多 API 密钥、模型分组/多类型/上下文窗口/最大输出。
ALTER TABLE "model_services" ADD COLUMN "interface_type" varchar(20) NOT NULL DEFAULT 'openai';--> statement-breakpoint
ALTER TABLE "model_services" ADD COLUMN "request_timeout_seconds" integer;--> statement-breakpoint
ALTER TABLE "model_services" ADD COLUMN "stream_enabled" boolean NOT NULL DEFAULT true;--> statement-breakpoint
ALTER TABLE "model_services" ADD COLUMN "custom_headers" jsonb NOT NULL DEFAULT '{}'::jsonb;--> statement-breakpoint
ALTER TABLE "model_services" ADD CONSTRAINT "model_services_interface_type_check" CHECK ("model_services"."interface_type" IN ('openai', 'anthropic', 'custom'));--> statement-breakpoint
ALTER TABLE "model_services" ADD CONSTRAINT "model_services_request_timeout_check" CHECK ("model_services"."request_timeout_seconds" IS NULL OR ("model_services"."request_timeout_seconds" BETWEEN 1 AND 600));--> statement-breakpoint
CREATE TABLE "model_service_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "service_id" uuid NOT NULL REFERENCES "model_services"("id") ON DELETE CASCADE,
  "api_key_ciphertext" text NOT NULL,
  "api_key_last4" varchar(4) NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "model_service_keys_service_idx" ON "model_service_keys" ("service_id", "created_at", "id");--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "model_group" varchar(60) NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "display_name" varchar(160) NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "model_kinds" jsonb NOT NULL DEFAULT '[]'::jsonb;--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "context_window" integer;--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "max_output_tokens" integer;--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_context_window_check" CHECK ("models"."context_window" IS NULL OR ("models"."context_window" BETWEEN 1 AND 100000000));--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_max_output_tokens_check" CHECK ("models"."max_output_tokens" IS NULL OR ("models"."max_output_tokens" BETWEEN 1 AND 100000000));--> statement-breakpoint
CREATE TRIGGER trg_model_service_keys_updated_at
  BEFORE UPDATE ON "model_service_keys"
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
INSERT INTO "model_service_keys" ("user_id", "service_id", "api_key_ciphertext", "api_key_last4", "enabled")
SELECT "user_id", "id", "api_key_ciphertext", "api_key_last4", true FROM "model_services" WHERE "api_key_ciphertext" <> '';
