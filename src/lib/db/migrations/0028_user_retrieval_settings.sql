-- 应用级检索配置（11 项字段，缺省行回落 config.rag；不设默认重排模型绑定）。
CREATE TABLE IF NOT EXISTS "user_retrieval_settings" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "search_mode" varchar(20) DEFAULT 'mixed' NOT NULL,
  "embedding_weight" double precision DEFAULT 0.65 NOT NULL,
  "using_rerank" boolean DEFAULT false NOT NULL,
  "rerank_model_id" uuid REFERENCES "models"("id") ON DELETE SET NULL,
  "rerank_weight" double precision DEFAULT 1 NOT NULL,
  "rerank_candidate_num" integer DEFAULT 20 NOT NULL,
  "similarity" double precision DEFAULT 0.35 NOT NULL,
  "limit_tokens" integer DEFAULT 5000 NOT NULL,
  "using_extension_query" boolean DEFAULT true NOT NULL,
  "extension_model_id" uuid REFERENCES "models"("id") ON DELETE SET NULL,
  "extension_bg" text DEFAULT '' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "user_retrieval_settings" ADD CONSTRAINT "user_retrieval_settings_search_mode_check" CHECK ("user_retrieval_settings"."search_mode" IN ('local', 'embedding', 'mixed'));--> statement-breakpoint
ALTER TABLE "user_retrieval_settings" ADD CONSTRAINT "user_retrieval_settings_embedding_weight_check" CHECK ("user_retrieval_settings"."embedding_weight" BETWEEN 0.1 AND 0.9);--> statement-breakpoint
ALTER TABLE "user_retrieval_settings" ADD CONSTRAINT "user_retrieval_settings_rerank_weight_check" CHECK ("user_retrieval_settings"."rerank_weight" BETWEEN 0.1 AND 1);--> statement-breakpoint
ALTER TABLE "user_retrieval_settings" ADD CONSTRAINT "user_retrieval_settings_rerank_candidate_num_check" CHECK ("user_retrieval_settings"."rerank_candidate_num" BETWEEN 10 AND 100);--> statement-breakpoint
ALTER TABLE "user_retrieval_settings" ADD CONSTRAINT "user_retrieval_settings_similarity_check" CHECK ("user_retrieval_settings"."similarity" BETWEEN 0 AND 1);--> statement-breakpoint
ALTER TABLE "user_retrieval_settings" ADD CONSTRAINT "user_retrieval_settings_limit_tokens_check" CHECK ("user_retrieval_settings"."limit_tokens" BETWEEN 100 AND 20000);--> statement-breakpoint
ALTER TABLE "user_retrieval_settings" ADD CONSTRAINT "user_retrieval_settings_extension_bg_length_check" CHECK (char_length("user_retrieval_settings"."extension_bg") <= 2000);
