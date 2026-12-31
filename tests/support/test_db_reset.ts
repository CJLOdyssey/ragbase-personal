import type { Pool } from 'pg';

let cachedDeleteOrder: Promise<string[]> | undefined;

/**
 * Computes a child-before-parent order of public tables so FK constraints stay
 * valid while deleting every row.
 */
async function resolveDeleteOrder(pool: Pool): Promise<string[]> {
  const [tablesResult, edgesResult] = await Promise.all([
    pool.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    ),
    pool.query<{ child: string; parent: string }>(
      `SELECT child.relname AS child, parent.relname AS parent
       FROM pg_constraint c
       JOIN pg_class child ON child.oid = c.conrelid
       JOIN pg_class parent ON parent.oid = c.confrelid
       JOIN pg_namespace n ON n.oid = child.relnamespace
       WHERE c.contype = 'f' AND n.nspname = 'public'`,
    ),
  ]);

  const tables = tablesResult.rows.map((row) => row.tablename);
  const childrenByParent = new Map<string, string[]>();
  for (const table of tables) childrenByParent.set(table, []);
  for (const edge of edgesResult.rows) {
    if (edge.child === edge.parent) continue;
    childrenByParent.get(edge.parent)?.push(edge.child);
  }

  const order: string[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (table: string): void => {
    const current = state.get(table);
    if (current === 2) return;
    if (current === 1) {
      throw new Error(`Cycle detected in test database foreign keys at table ${table}`);
    }
    state.set(table, 1);
    for (const child of childrenByParent.get(table) ?? []) visit(child);
    state.set(table, 2);
    order.push(table);
  };
  for (const table of tables) visit(table);
  return order;
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

/**
 * Resets all public test tables in one transaction using FK-safe deletes.
 *
 * Replacing `TRUNCATE ... CASCADE` here avoids truncating ~29 relation files on
 * the local filesystem on every test (about 5s per reset); row deletes in one
 * transaction keep the same isolation semantics without that per-table cost.
 * The schema currently uses UUID/default-random keys with no serial sequences,
 * so tests do not rely on RESTART IDENTITY. If a serial column is added later,
 * reset its sequence explicitly here.
 */
export async function resetTestDatabase(pool: Pool): Promise<void> {
  cachedDeleteOrder ??= resolveDeleteOrder(pool);
  const order = await cachedDeleteOrder;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const table of order) {
      await client.query(`DELETE FROM ${quoteIdentifier(table)}`);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
