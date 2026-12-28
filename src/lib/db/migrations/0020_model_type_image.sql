-- 模型类型新增「图片模型」：图片理解模型在知识库内按库选择，不参与全局默认绑定。
ALTER TABLE "models" DROP CONSTRAINT IF EXISTS "models_model_type_check";--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_model_type_check" CHECK ("models"."model_type" IN ('chat', 'embedding', 'image'));
