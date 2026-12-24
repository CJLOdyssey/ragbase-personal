-- T42: add purpose-isolated email verification codes for registration and password reset.
-- Affected objects: new table auth_email_codes and four indexes (including two partial unique indexes).
-- Lock risk: creates a new empty table only; no existing table is altered or backfilled.
-- Rollback / roll-forward: roll back app and keep the compatible empty table; forward-fix preferred.
-- Verification: SELECT to_regclass('public.auth_email_codes');
CREATE TABLE "auth_email_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(320) NOT NULL,
	"user_id" uuid,
	"purpose" varchar(24) NOT NULL,
	"code_hash" varchar(128) NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"ticket_hash" varchar(64),
	"verified_at" timestamp with time zone,
	"ticket_expires_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"ip_hash" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD CONSTRAINT "auth_email_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_email_codes_email_purpose_created_idx" ON "auth_email_codes" USING btree ("email","purpose","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "auth_email_codes_email_purpose_active_unique" ON "auth_email_codes" USING btree ("email","purpose") WHERE "status" IN ('pending', 'verified');--> statement-breakpoint
CREATE UNIQUE INDEX "auth_email_codes_ticket_hash_unique" ON "auth_email_codes" USING btree ("ticket_hash") WHERE "ticket_hash" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "auth_email_codes_status_expires_idx" ON "auth_email_codes" USING btree ("status","expires_at");--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD CONSTRAINT "auth_email_codes_purpose_check" CHECK ("auth_email_codes"."purpose" IN ('register', 'reset_password'));--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD CONSTRAINT "auth_email_codes_status_check" CHECK ("auth_email_codes"."status" IN ('pending', 'verified', 'used', 'expired', 'revoked'));--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD CONSTRAINT "auth_email_codes_attempts_check" CHECK ("auth_email_codes"."attempts" BETWEEN 0 AND 5);--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD CONSTRAINT "auth_email_codes_email_lowercase_check" CHECK ("auth_email_codes"."email" = lower("auth_email_codes"."email"));--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD CONSTRAINT "auth_email_codes_code_hash_not_blank_check" CHECK (char_length(btrim("auth_email_codes"."code_hash")) > 0);--> statement-breakpoint
ALTER TABLE "auth_email_codes" ADD CONSTRAINT "auth_email_codes_ticket_hash_not_blank_check" CHECK ("auth_email_codes"."ticket_hash" IS NULL OR char_length(btrim("auth_email_codes"."ticket_hash")) > 0);
