import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { updatedAtColumn } from './helpers';
import { users } from './users';

/**
 * Global single-row site configuration.
 *
 * The primary key is pinned to 1 by a check constraint because the public site
 * exposes exactly one active brand and announcement configuration.
 */
export const siteConfig = pgTable(
  'site_config',
  {
    id: smallint('id').primaryKey().default(1),
    siteName: varchar('site_name', { length: 80 }).notNull(),
    logoUrl: text('logo_url').notNull(),
    faviconUrl: text('favicon_url'),
    icpNumber: varchar('icp_number', { length: 80 }),
    privacyPolicyUrl: text('privacy_policy_url'),
    termsUrl: text('terms_url'),
    announcement: varchar('announcement', { length: 500 }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: updatedAtColumn(),
  },
  (table) => [check('site_config_single_row_check', sql`${table.id} = 1`)],
);
