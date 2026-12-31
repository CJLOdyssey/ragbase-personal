-- 设置中心 v7 偏好字段：主题支持跟随系统，新增界面语言与时区。
ALTER TABLE "user_settings" DROP CONSTRAINT "user_settings_theme_check";--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_theme_check" CHECK ("user_settings"."theme" IN ('light', 'dark', 'system'));--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "language" varchar(10) DEFAULT 'zh-CN' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "timezone" varchar(64) DEFAULT 'Asia/Shanghai' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_language_check" CHECK ("user_settings"."language" IN ('zh-CN', 'zh-TW', 'en-US'));--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_timezone_check" CHECK (char_length(btrim("user_settings"."timezone")) > 0);
