import { sql } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, nullableTimestampColumn, updatedAtColumn } from './helpers';
import { users } from './users';

/**
 * Durable asynchronous trash cleanup task.
 *
 * Database rows are the source of truth: the API commits a queued row before
 * enqueueing BullMQ, and recovery/retry scans re-publish rows that were not
 * handed off or exhausted their bounded retries. The payload only carries
 * cleanup metadata such as a private object key, never file contents or user
 * supplied text.
 */
export const cleanupJobs = pgTable(
  'cleanup_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    resourceType: varchar('resource_type', { length: 20 }).notNull(),
    resourceId: uuid('resource_id').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    payloadJson: jsonb('payload_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    retryCount: smallint('retry_count').notNull().default(0),
    errorCode: varchar('error_code', { length: 64 }),
    errorMessage: text('error_message'),
    startedAt: nullableTimestampColumn('started_at'),
    finishedAt: nullableTimestampColumn('finished_at'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index('cleanup_jobs_user_status_idx').on(table.userId, table.status),
    index('cleanup_jobs_status_updated_idx').on(table.status, table.updatedAt),
    uniqueIndex('cleanup_jobs_active_resource_unique')
      .on(table.resourceType, table.resourceId)
      .where(sql`${table.status} IN ('queued', 'running', 'failed')`),
    check(
      'cleanup_jobs_resource_type_check',
      sql`${table.resourceType} IN ('knowledge_base', 'document')`,
    ),
    check(
      'cleanup_jobs_status_check',
      sql`${table.status} IN ('queued', 'running', 'succeeded', 'failed')`,
    ),
    check('cleanup_jobs_retry_count_check', sql`${table.retryCount} BETWEEN 0 AND 2`),
  ],
);
