import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn } from './helpers';

/** Append-only administrative audit trail; never stores secrets or full private content. */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorUserId: uuid('actor_user_id'),
    targetUserId: uuid('target_user_id'),
    action: varchar('action', { length: 80 }).notNull(),
    resourceType: varchar('resource_type', { length: 40 }),
    resourceId: text('resource_id'),
    metadataJson: jsonb('metadata_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    ipHash: varchar('ip_hash', { length: 64 }),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index('audit_logs_actor_created_idx').on(table.actorUserId, table.createdAt.desc()),
    index('audit_logs_action_created_idx').on(table.action, table.createdAt.desc()),
  ],
);
