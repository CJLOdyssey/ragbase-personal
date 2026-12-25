-- Distinguish "operator never set a price" from "operator set the price to zero"
-- (a free tier). Cost stays a plain number either way; only the "未配置单价" nudge
-- depends on this flag.
-- Affected objects: one boolean column on models plus a one-shot backfill.
-- Lock risk: adding a non-null column with a constant default on a small table; the
-- backfill only touches rows that already carry a positive price.
-- Rollback / roll-forward: roll back app and keep the column; forward-fix preferred.
-- Verification: SELECT price_configured, count(*) FROM models GROUP BY 1;
ALTER TABLE "models" ADD COLUMN "price_configured" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "models" SET "price_configured" = true
 WHERE "input_price_per_million" > 0 OR "output_price_per_million" > 0;
