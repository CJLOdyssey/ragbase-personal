-- 多密钥标签：model_service_keys 增加可选 label（trim 后 1–64 字符，空串/未填归一为 NULL）。
-- 影响对象：仅 model_service_keys 新增可空列与命名 CHECK，不新增索引/触发器，不改写既有行。
-- 锁风险：ADD COLUMN 为元数据级短锁；ADD CONSTRAINT 校验现有密钥行（每服务商最多 10 条），不阻塞长业务查询。
-- 回滚/前滚：优先回滚应用代码并保留可空列；仅一次性开发/测试环境在备份后 DROP COLUMN 与 CHECK 约束。
-- 验证：SELECT count(*) FROM model_service_keys WHERE label IS NOT NULL AND (char_length(btrim(label)) < 1 OR char_length(btrim(label)) > 64) 应为 0；数据字典见 docs/data/data.md。
ALTER TABLE "model_service_keys" ADD COLUMN "label" varchar(64);--> statement-breakpoint
ALTER TABLE "model_service_keys" ADD CONSTRAINT "model_service_keys_label_length_check" CHECK ("model_service_keys"."label" IS NULL OR char_length(btrim("model_service_keys"."label")) BETWEEN 1 AND 64);--> statement-breakpoint
COMMENT ON COLUMN "model_service_keys"."label" IS '可选密钥标签（≤64 字符，未填为 NULL）'
