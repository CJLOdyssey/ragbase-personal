import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

/** Lock key used to serialize concurrent migration processes on the same database. */
const MIGRATION_ADVISORY_LOCK_KEY = 842736251;

const BASELINE_POSTGRES_MAJOR = 19;
const BASELINE_PGVECTOR_VERSION = '1.0.0';

/** Safe error surfaced when database prerequisites or migration execution fail. */
export class DatabaseMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseMigrationError';
  }
}

/** Result returned after a successful idempotent migration run. */
export type MigrationRunResult = {
  appliedMigrations: number;
  totalMigrations: number;
};

type JournalShape = {
  entries?: { tag?: string }[];
};

function countJournalEntries(migrationsFolder: string): number {
  const journalPath = join(migrationsFolder, 'meta', '_journal.json');
  const parsed = JSON.parse(readFileSync(journalPath, 'utf8')) as JournalShape;
  return Array.isArray(parsed.entries) ? parsed.entries.length : 0;
}

/**
 * Applies committed Drizzle SQL migrations to a PostgreSQL 19 + pgvector 1.0.0 database.
 *
 * The runner takes a session advisory lock so overlapping deployments wait
 * instead of racing, validates the server major version before changing DDL,
 * and verifies the locked pgvector version afterward. Drizzle's migration table
 * makes repeated calls no-ops after all migrations have been applied.
 *
 * @param databaseUrl - PostgreSQL connection string from validated configuration.
 * @param options - Optional migration directory override for tests.
 * @returns Counts of applied records and committed migration files.
 * @throws {DatabaseMigrationError} When prerequisites are wrong or migration fails.
 */
export async function runMigrations(
  databaseUrl: string,
  options: { migrationsFolder?: string } = {},
): Promise<MigrationRunResult> {
  const migrationsFolder =
    options.migrationsFolder ?? fileURLToPath(new URL('./migrations', import.meta.url));
  const totalMigrations = countJournalEntries(migrationsFolder);
  const client = new Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5_000,
    application_name: 'ragbase-migrate',
  });

  try {
    await client.connect();
    const versionResult = await client.query<{ version_num: number }>(
      "SELECT current_setting('server_version_num')::int AS version_num",
    );
    const versionNum = versionResult.rows[0]?.version_num;
    if (versionNum === undefined || Math.floor(versionNum / 10_000) !== BASELINE_POSTGRES_MAJOR) {
      throw new DatabaseMigrationError(
        `PostgreSQL ${BASELINE_POSTGRES_MAJOR}.x is required for migrations`,
      );
    }

    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_KEY]);
    try {
      await migrate(drizzle(client), { migrationsFolder });
    } finally {
      await client
        .query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_KEY])
        .catch(() => undefined);
    }

    const vectorResult = await client.query<{ extversion: string | null }>(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector'",
    );
    const vectorVersion = vectorResult.rows[0]?.extversion;
    if (vectorVersion !== BASELINE_PGVECTOR_VERSION) {
      throw new DatabaseMigrationError(
        `pgvector ${BASELINE_PGVECTOR_VERSION} is required; ensure CREATE EXTENSION vector is installed by a database owner`,
      );
    }

    const appliedResult = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations',
    );
    return {
      appliedMigrations: appliedResult.rows[0]?.count ?? 0,
      totalMigrations,
    };
  } catch (error) {
    if (error instanceof DatabaseMigrationError) {
      throw error;
    }
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : 'unknown';
    const message = error instanceof Error ? error.message : 'unexpected error';
    throw new DatabaseMigrationError(`migration execution failed (${code}): ${message}`);
  } finally {
    await client.end().catch(() => undefined);
  }
}
