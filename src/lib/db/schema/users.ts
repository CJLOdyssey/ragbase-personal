import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, nullableTimestampColumn, updatedAtColumn } from './helpers';

/**
 * Application user account.
 *
 * Email is stored lowercased and uniqueness is enforced with an expression
 * index so account release during deletion cannot leave duplicate keys.
 * `email_verified` and `image` back Better Auth's core user fields; application
 * specific timestamps remain in `email_verified_at` and `last_active_at`.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 320 }).notNull(),
    displayName: varchar('display_name', { length: 80 }),
    role: varchar('role', { length: 20 }).notNull().default('user'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    emailVerifiedAt: nullableTimestampColumn('email_verified_at'),
    lastActiveAt: nullableTimestampColumn('last_active_at'),
    deletedAt: nullableTimestampColumn('deleted_at'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex('users_email_lower_unique').on(sql`lower(${table.email})`),
    index('users_status_idx').on(table.status),
    check('users_role_check', sql`${table.role} IN ('user', 'admin')`),
    check('users_status_check', sql`${table.status} IN ('active', 'suspended', 'deleted')`),
    check('users_email_lowercase_check', sql`${table.email} = lower(${table.email})`),
    check('users_email_not_blank_check', sql`char_length(btrim(${table.email})) > 0`),
  ],
);
