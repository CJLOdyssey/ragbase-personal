-- 中文关键词路原先靠 strpos() 子串匹配兜底，无法走任何索引，只能整表扫描；
-- chunks 一旦上万行，每次提问都会退化成全表 LIKE。
-- pg_trgm 的 GIN 索引能直接加速 ILIKE '%词%'（trigram 覆盖中文汉字的连续三字组合），
-- 因此改为 ILIKE + trgm 索引，同时保留既有 tsvector 索引用于拉丁文整词检索。
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chunks_text_trgm_idx" ON "chunks" USING gin ("text" gin_trgm_ops);
