import 'server-only';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { getServerConfig } from '@/lib/config/server';
import * as schema from './schema';

/** Drizzle database handle bound to the full schema map. */
export type Database = NodePgDatabase<typeof schema>;

let pool: Pool | undefined;
let database: Database | undefined;

/**
 * Returns the process-wide PostgreSQL pool, creating it lazily from validated configuration.
 *
 * Callers must never serialize the pool or configuration. Connection attempts
 * are bounded by `connectionTimeoutMillis` so a missing database fails quickly
 * instead of leaving requests hanging.
 */
export function getDbPool(): Pool {
  if (!pool) {
    const config = getServerConfig();
    pool = new Pool({
      connectionString: config.databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: 'ragbase-web',
    });
  }
  return pool;
}

/** Returns the lazily initialized Drizzle client for server-side data access. */
export function getDb(): Database {
  if (!database) {
    database = drizzle(getDbPool(), { schema });
  }
  return database;
}

/** Closes the shared pool and clears cached handles; safe to call more than once. */
export async function closeDb(): Promise<void> {
  const currentPool = pool;
  pool = undefined;
  database = undefined;
  if (currentPool) {
    await currentPool.end();
  }
}
