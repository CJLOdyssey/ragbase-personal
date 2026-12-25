-- T43: per-model unit prices so usage cost is computed from operator-supplied rates.
-- Affected objects: two nullable-free numeric columns on models plus two check constraints.
-- Lock risk: adds columns with constant defaults on a small table; no rewrite, no backfill.
-- Rollback / roll-forward: roll back app and keep the columns (defaults are 0 = unknown price);
-- forward-fix preferred.
-- Verification: SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'models' AND column_name LIKE '%price_per_million';
ALTER TABLE "models" ADD COLUMN "input_price_per_million" numeric(12, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "models" ADD COLUMN "output_price_per_million" numeric(12, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_input_price_per_million_check" CHECK ("models"."input_price_per_million" >= 0 AND "models"."input_price_per_million" <= 1000000);--> statement-breakpoint
ALTER TABLE "models" ADD CONSTRAINT "models_output_price_per_million_check" CHECK ("models"."output_price_per_million" >= 0 AND "models"."output_price_per_million" <= 1000000);
