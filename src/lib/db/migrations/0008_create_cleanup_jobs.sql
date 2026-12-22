-- T12: 回收站异步清理任务表。
-- 目的：为知识库/资料的彻底删除持久化 OSS 等外部清理任务、重试计数与失败状态，支持队列补投和 30 天到期清理幂等重跑。
-- 影响对象：新增 cleanup_jobs 表（1 个外键、2 个普通索引、1 个活动任务部分唯一索引、3 个 CHECK 约束）与 trg_cleanup_jobs_updated_at 触发器。
-- 锁表风险：新表无既有数据，仅新增空表与索引，不锁定既有业务表；后续写入按 user_id/resource 查询走索引。
-- 回滚/前滚：优先回滚应用并保留空表；确认无活动清理任务后可在备份环境 DROP TABLE cleanup_jobs CASCADE。前滚使用新序号迁移。
-- 验证查询：SELECT count(*) FROM cleanup_jobs; / 检查 cleanup_jobs_active_resource_unique 的部分唯一索引与 3 个 CHECK 约束。
-- 数据字典：docs/data_dictionary.md 第 4 节 cleanup_jobs 与第 9 节目录。
CREATE TABLE "cleanup_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"resource_type" varchar(20) NOT NULL,
	"resource_id" uuid NOT NULL,
	"status" varchar(20) DEFAULT 'queued' NOT NULL,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"retry_count" smallint DEFAULT 0 NOT NULL,
	"error_code" varchar(64),
	"error_message" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cleanup_jobs_resource_type_check" CHECK ("cleanup_jobs"."resource_type" IN ('knowledge_base', 'document')),
	CONSTRAINT "cleanup_jobs_status_check" CHECK ("cleanup_jobs"."status" IN ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "cleanup_jobs_retry_count_check" CHECK ("cleanup_jobs"."retry_count" BETWEEN 0 AND 2)
);
--> statement-breakpoint
ALTER TABLE "cleanup_jobs" ADD CONSTRAINT "cleanup_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cleanup_jobs_user_status_idx" ON "cleanup_jobs" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "cleanup_jobs_status_updated_idx" ON "cleanup_jobs" USING btree ("status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cleanup_jobs_active_resource_unique" ON "cleanup_jobs" USING btree ("resource_type","resource_id") WHERE "cleanup_jobs"."status" IN ('queued', 'running', 'failed');--> statement-breakpoint
CREATE TRIGGER "trg_cleanup_jobs_updated_at" BEFORE UPDATE ON "cleanup_jobs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();