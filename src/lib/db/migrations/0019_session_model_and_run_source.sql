-- 会话级模型偏好 + 运行级模型来源，支撑「按次 > 按会话 > 按绑定」的选择链。
ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "model_id" uuid;
ALTER TABLE "chat_runs" ADD COLUMN IF NOT EXISTS "model_source" varchar(16);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chat_runs_model_source_check'
  ) THEN
    ALTER TABLE "chat_runs"
      ADD CONSTRAINT "chat_runs_model_source_check"
      CHECK ("model_source" IS NULL OR "model_source" IN ('request', 'session', 'binding', 'fallback'));
  END IF;
END
$$;
