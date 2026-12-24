import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, updatedAtColumn } from './helpers';
import { users } from './users';

/**
 * Better Auth account records.
 *
 * The emailOTP flow does not need an account row today, but Better Auth's core
 * schema includes this table and future authentication methods must reuse it.
 */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      withTimezone: true,
      mode: 'date',
    }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', {
      withTimezone: true,
      mode: 'date',
    }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex('accounts_provider_account_unique').on(table.providerId, table.accountId),
    index('accounts_user_id_idx').on(table.userId),
  ],
);

/**
 * Server-side Better Auth sessions.
 *
 * Logout deletes the row immediately; `expires_at` is the single source of
 * truth shared with the signed session cookie max age.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex('sessions_token_unique').on(table.token),
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

/**
 * Better Auth emailOTP storage for login verification codes.
 *
 * `identifier` binds the code to the sign-in purpose (`sign-in-otp-<email>`);
 * `value` stores `<hmac-sha256>:<failedAttempts>` and never the plain code.
 */
export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index('verifications_identifier_idx').on(table.identifier),
    index('verifications_expires_at_idx').on(table.expiresAt),
  ],
);

/**
 * Purpose-isolated confirmation codes for account deletion.
 *
 * Kept separate from Better Auth login OTP records so a login code can never
 * satisfy account deletion and vice versa. The row is bound to the current
 * user id and stores only a keyed hash of the six-digit code.
 */
export const accountDeletionCodes = pgTable(
  'account_deletion_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    email: varchar('email', { length: 320 }).notNull(),
    codeHash: varchar('code_hash', { length: 128 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    attempts: smallint('attempts').notNull().default(0),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    ipHash: varchar('ip_hash', { length: 64 }),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index('account_deletion_codes_user_status_idx').on(table.userId, table.status, table.expiresAt),
    index('account_deletion_codes_email_created_idx').on(table.email, table.createdAt.desc()),
    index('account_deletion_codes_status_expires_idx').on(table.status, table.expiresAt),
    check(
      'account_deletion_codes_status_check',
      sql`${table.status} IN ('pending', 'used', 'expired', 'revoked')`,
    ),
    check('account_deletion_codes_attempts_check', sql`${table.attempts} BETWEEN 0 AND 5`),
    check(
      'account_deletion_codes_email_lowercase_check',
      sql`${table.email} = lower(${table.email})`,
    ),
    check(
      'account_deletion_codes_code_hash_not_blank_check',
      sql`char_length(btrim(${table.codeHash})) > 0`,
    ),
  ],
);

/**
 * Purpose-isolated email verification codes for registration and password reset.
 *
 * Stores only keyed code hashes and SHA-256 reset ticket hashes. A reset code
 * becomes a `verified` row bound to `user_id` with its own ticket expiry; the
 * partial unique indexes guarantee one active code and one live ticket per
 * scope/purpose.
 */
export const authEmailCodes = pgTable(
  'auth_email_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 320 }).notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    purpose: varchar('purpose', { length: 24 }).notNull(),
    codeHash: varchar('code_hash', { length: 128 }).notNull(),
    attempts: smallint('attempts').notNull().default(0),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    ticketHash: varchar('ticket_hash', { length: 64 }),
    verifiedAt: timestamp('verified_at', { withTimezone: true, mode: 'date' }),
    ticketExpiresAt: timestamp('ticket_expires_at', { withTimezone: true, mode: 'date' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true, mode: 'date' }),
    ipHash: varchar('ip_hash', { length: 64 }),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index('auth_email_codes_email_purpose_created_idx').on(
      table.email,
      table.purpose,
      table.createdAt.desc(),
    ),
    uniqueIndex('auth_email_codes_email_purpose_active_unique')
      .on(table.email, table.purpose)
      .where(sql`${table.status} IN ('pending', 'verified')`),
    uniqueIndex('auth_email_codes_ticket_hash_unique')
      .on(table.ticketHash)
      .where(sql`${table.ticketHash} IS NOT NULL`),
    index('auth_email_codes_status_expires_idx').on(table.status, table.expiresAt),
    check(
      'auth_email_codes_purpose_check',
      sql`${table.purpose} IN ('register', 'reset_password')`,
    ),
    check(
      'auth_email_codes_status_check',
      sql`${table.status} IN ('pending', 'verified', 'used', 'expired', 'revoked')`,
    ),
    check('auth_email_codes_attempts_check', sql`${table.attempts} BETWEEN 0 AND 5`),
    check('auth_email_codes_email_lowercase_check', sql`${table.email} = lower(${table.email})`),
    check(
      'auth_email_codes_code_hash_not_blank_check',
      sql`char_length(btrim(${table.codeHash})) > 0`,
    ),
    check(
      'auth_email_codes_ticket_hash_not_blank_check',
      sql`${table.ticketHash} IS NULL OR char_length(btrim(${table.ticketHash})) > 0`,
    ),
  ],
);
