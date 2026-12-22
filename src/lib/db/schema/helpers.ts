import { timestamp } from 'drizzle-orm/pg-core';

/**
 * Shared PostgreSQL timestamp columns for schema modules.
 *
 * All timestamps use `timestamptz` so UTC storage remains unambiguous across
 * application servers and database sessions.
 */
export function createdAtColumn() {
  return timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
}

/** Returns the standard `updated_at` column maintained by database triggers. */
export function updatedAtColumn() {
  return timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
}

/** Returns a nullable timestamp column without a default. */
export function nullableTimestampColumn(name: string) {
  return timestamp(name, { withTimezone: true, mode: 'date' });
}
