ALTER TABLE "models" ADD COLUMN "embedding_dimension" integer;--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "embedding_dimensions_supported" boolean;--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_embedding_dimension_check" CHECK ("embedding_dimension" IS NULL OR ("embedding_dimension" BETWEEN 1 AND 16000));--> statement-breakpoint
ALTER TABLE "models" DROP CONSTRAINT "models_model_type_check";--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_model_type_check" CHECK ("model_type" IN ('chat', 'embedding', 'image', 'rerank', 'audio', 'video', 'speech', 'transcription'));--> statement-breakpoint
UPDATE "models" SET "model_kinds" = CASE "model_type"
  WHEN 'image' THEN '["text","image"]'::jsonb
  WHEN 'embedding' THEN '["embedding"]'::jsonb
  WHEN 'rerank' THEN '["rerank"]'::jsonb
  WHEN 'audio' THEN '["audio"]'::jsonb
  WHEN 'video' THEN '["video"]'::jsonb
  WHEN 'speech' THEN '["speech"]'::jsonb
  WHEN 'transcription' THEN '["transcription"]'::jsonb
  ELSE '["text"]'::jsonb END
WHERE jsonb_typeof("model_kinds") <> 'array' OR jsonb_array_length("model_kinds") = 0;--> statement-breakpoint
UPDATE "models" SET "model_type" = CASE
  WHEN "model_kinds" ? 'image' THEN 'image'
  WHEN "model_kinds" ? 'embedding' THEN 'embedding'
  WHEN "model_kinds" ? 'rerank' AND NOT ("model_kinds" ? 'text') THEN 'rerank'
  WHEN "model_kinds" ? 'text' THEN 'chat'
  WHEN "model_kinds" ? 'audio' THEN 'audio'
  WHEN "model_kinds" ? 'video' THEN 'video'
  WHEN "model_kinds" ? 'speech' THEN 'speech'
  WHEN "model_kinds" ? 'transcription' THEN 'transcription'
  ELSE "model_type" END;--> statement-breakpoint
DROP INDEX IF EXISTS "models_service_name_type_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "models_service_name_unique" ON "models" USING btree ("service_id","name") WHERE "models"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "embedding_dimension" integer;--> statement-breakpoint
ALTER TABLE "chunks" ADD COLUMN "embedding_flex" vector;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_embedding_dimension_check" CHECK ("embedding_dimension" IS NULL OR ("embedding_dimension" BETWEEN 1 AND 16000));--> statement-breakpoint
UPDATE "chunks" SET "embedding_dimension" = 2048 WHERE "embedding" IS NOT NULL AND "embedding_dimension" IS NULL;--> statement-breakpoint
CREATE INDEX "chunks_flex_dimension_idx" ON "chunks" USING btree ("kb_id","embedding_dimension") WHERE "embedding_flex" IS NOT NULL;
