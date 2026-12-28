-- 下线 knowledge_bases.avatar：该列无任何读取方（前端图标是 CSS 类名而非字段），属装饰字段（P05）。
ALTER TABLE "knowledge_bases" DROP COLUMN IF EXISTS "avatar";
