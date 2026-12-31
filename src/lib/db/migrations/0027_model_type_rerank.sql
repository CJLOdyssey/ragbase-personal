-- 模型类型新增「重排模型」：检索配置未指定 rerankModelId 时按服务启用顺序取首个重排模型。
ALTER TABLE "models" DROP CONSTRAINT IF EXISTS "models_model_type_check";--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_model_type_check" CHECK ("models"."model_type" IN ('chat', 'embedding', 'image', 'rerank'));
