import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, smallint, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { createdAtColumn, nullableTimestampColumn, updatedAtColumn } from './helpers';
import { users } from './users';

/** User-managed long-term memory entry; deleted rows remain in the recycle bin. */
export const memories = pgTable(
  'memories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    content: varchar('content', { length: 500 }).notNull(),
    enabled: boolean('enabled').notNull().default(true),
    sourceRunId: uuid('source_run_id'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    index('memories_user_updated_idx')
      .on(table.userId, table.updatedAt.desc())
      .where(sql`${table.deletedAt} IS NULL`),
    check(
      'memories_content_length_check',
      sql`char_length(btrim(${table.content})) BETWEEN 1 AND 500`,
    ),
  ],
);

/** Per-user master switch for long-term memory injection. */
export const memorySettings = pgTable('memory_settings', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'restrict' }),
  enabled: boolean('enabled').notNull().default(true),
  updatedAt: updatedAtColumn(),
});

/** Per-user interface preferences. */
export const userSettings = pgTable(
  'user_settings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'restrict' }),
    theme: varchar('theme', { length: 10 }).notNull().default('light'),
    fontSize: smallint('font_size').notNull().default(14),
    sendMode: varchar('send_mode', { length: 10 }).notNull().default('enter'),
    accent: varchar('accent', { length: 20 }).notNull().default('blue'),
    reduceMotion: boolean('reduce_motion').notNull().default(false),
    language: varchar('language', { length: 10 }).notNull().default('zh-CN'),
    timezone: varchar('timezone', { length: 64 }).notNull().default('Asia/Shanghai'),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    check('user_settings_theme_check', sql`${table.theme} IN ('light', 'dark', 'system')`),
    check('user_settings_font_size_check', sql`${table.fontSize} BETWEEN 12 AND 20`),
    check('user_settings_send_mode_check', sql`${table.sendMode} IN ('enter', 'ctrl_enter')`),
    check(
      'user_settings_accent_check',
      sql`${table.accent} IN ('indigo', 'blue', 'teal', 'violet', 'rose')`,
    ),
    check('user_settings_language_check', sql`${table.language} IN ('zh-CN', 'zh-TW', 'en-US')`),
    check('user_settings_timezone_check', sql`char_length(btrim(${table.timezone})) > 0`),
  ],
);

/** User-submitted answer feedback; review status is controlled server-side. */
export const feedbacks = pgTable(
  'feedbacks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    runId: uuid('run_id'),
    query: text('query').notNull(),
    answer: text('answer'),
    rating: varchar('rating', { length: 10 }).notNull(),
    note: varchar('note', { length: 1000 }),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index('feedbacks_user_created_idx').on(table.userId, table.createdAt.desc()),
    check('feedbacks_rating_check', sql`${table.rating} IN ('up', 'down')`),
    check(
      'feedbacks_status_check',
      sql`${table.status} IN ('pending', 'reviewed', 'resolved', 'ignored')`,
    ),
  ],
);
