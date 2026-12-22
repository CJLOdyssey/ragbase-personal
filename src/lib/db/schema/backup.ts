import { sql } from 'drizzle-orm';
import {
  bigint,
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
import { createdAtColumn, nullableTimestampColumn } from './helpers';
import { users } from './users';

/** Asynchronous export/import job with at most one active job per user. */
export const backupJobs = pgTable(
  'backup_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: varchar('kind', { length: 20 }).notNull(),
    encryption: varchar('encryption', { length: 20 }).notNull().default('none'),
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    optionsJson: jsonb('options_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    ossKey: text('oss_key'),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }),
    errorCode: varchar('error_code', { length: 64 }),
    errorMessage: text('error_message'),
    createdAt: createdAtColumn(),
    finishedAt: nullableTimestampColumn('finished_at'),
  },
  (table) => [
    index('backup_jobs_user_created_idx').on(table.userId, table.createdAt.desc()),
    index('backup_jobs_user_status_idx').on(table.userId, table.status),
    uniqueIndex('backup_jobs_user_active_unique')
      .on(table.userId)
      .where(sql`${table.status} IN ('queued', 'running')`),
    check('backup_jobs_kind_check', sql`${table.kind} IN ('export', 'import')`),
    check('backup_jobs_encryption_check', sql`${table.encryption} IN ('none', 'aes256gcm')`),
    check(
      'backup_jobs_status_check',
      sql`${table.status} IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')`,
    ),
    check(
      'backup_jobs_file_size_bytes_check',
      sql`${table.fileSizeBytes} IS NULL OR ${table.fileSizeBytes} >= 0`,
    ),
  ],
);

/** Idempotency ledger for asynchronous create endpoints. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    endpoint: varchar('endpoint', { length: 160 }).notNull(),
    idempotencyKey: varchar('idempotency_key', { length: 128 }).notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    resourceType: varchar('resource_type', { length: 40 }).notNull(),
    resourceId: uuid('resource_id'),
    responseStatus: smallint('response_status'),
    responseJson: jsonb('response_json'),
    expiresAt: nullableTimestampColumn('expires_at').notNull(),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex('idempotency_keys_user_endpoint_key_unique').on(
      table.userId,
      table.endpoint,
      table.idempotencyKey,
    ),
    index('idempotency_keys_expires_at_idx').on(table.expiresAt),
    check(
      'idempotency_keys_resource_type_check',
      sql`${table.resourceType} IN ('import_job', 'chat_run', 'backup_job')`,
    ),
    check(
      'idempotency_keys_response_status_check',
      sql`${table.responseStatus} IS NULL OR (${table.responseStatus} >= 100 AND ${table.responseStatus} <= 599)`,
    ),
    check(
      'idempotency_keys_endpoint_not_blank_check',
      sql`char_length(btrim(${table.endpoint})) > 0`,
    ),
    check(
      'idempotency_keys_key_not_blank_check',
      sql`char_length(btrim(${table.idempotencyKey})) > 0`,
    ),
  ],
);
