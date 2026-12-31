import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL is required for integration tests');
}

const MIGRATION_SQL = readFileSync(
  join(process.cwd(), 'src/lib/db/migrations/0026_remove_model_bindings_and_auto_model.sql'),
  'utf8',
);

const client = new Client({
  connectionString: testDatabaseUrl,
  connectionTimeoutMillis: 5_000,
  application_name: 'ragbase-0026-backfill-test',
});

describe('0026 model_bindings backfill migration', () => {
  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it('backfills only missing KB embedding bindings, preserves existing values and narrows chat model_source', async () => {
    await client.query('BEGIN');
    try {
      await client.query(`
        CREATE TEMP TABLE knowledge_bases (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          embedding_model_id text NULL
        ) ON COMMIT DROP;
        CREATE TEMP TABLE models (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          model_type text NOT NULL
        ) ON COMMIT DROP;
        CREATE TEMP TABLE model_bindings (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          binding_key text NOT NULL,
          model_id text NOT NULL
        ) ON COMMIT DROP;
        CREATE TEMP TABLE chat_runs (
          id text PRIMARY KEY,
          model_source text NULL,
          provider_fallback boolean NOT NULL DEFAULT false,
          CONSTRAINT chat_runs_model_source_check
            CHECK (model_source IS NULL OR model_source IN ('request', 'session', 'auto', 'binding', 'fallback'))
        ) ON COMMIT DROP;
      `);
      await client.query(`
        INSERT INTO models (id, user_id, model_type) VALUES
          ('m-emb', 'u1', 'embedding'),
          ('m-own', 'u1', 'embedding'),
          ('m-chat', 'u2', 'chat');
        INSERT INTO model_bindings (id, user_id, binding_key, model_id) VALUES
          ('b1', 'u1', 'embedding', 'm-emb'),
          ('b2', 'u2', 'embedding', 'm-chat');
        INSERT INTO knowledge_bases (id, user_id, embedding_model_id) VALUES
          ('kb-empty', 'u1', NULL),
          ('kb-existing', 'u1', 'm-own'),
          ('kb-no-binding', 'u2', NULL);
        INSERT INTO chat_runs (id, model_source) VALUES
          ('r-binding', 'binding'),
          ('r-fallback', 'fallback'),
          ('r-request', 'request'),
          ('r-session', 'session'),
          ('r-null', NULL);
      `);

      await client.query(MIGRATION_SQL);

      const kbRows = await client.query<{ id: string; embedding_model_id: string | null }>(
        'SELECT id, embedding_model_id FROM knowledge_bases ORDER BY id',
      );
      expect(kbRows.rows).toEqual([
        { id: 'kb-empty', embedding_model_id: 'm-emb' },
        { id: 'kb-existing', embedding_model_id: 'm-own' },
        { id: 'kb-no-binding', embedding_model_id: null },
      ]);
      const runRows = await client.query<{ id: string; model_source: string | null }>(
        'SELECT id, model_source FROM chat_runs ORDER BY id',
      );
      expect(runRows.rows).toEqual([
        { id: 'r-binding', model_source: 'auto' },
        { id: 'r-fallback', model_source: 'auto' },
        { id: 'r-null', model_source: null },
        { id: 'r-request', model_source: 'request' },
        { id: 'r-session', model_source: 'session' },
      ]);
      const table = await client.query<{ reg: string | null }>(
        "SELECT to_regclass('model_bindings') AS reg",
      );
      expect(table.rows[0]?.reg).toBeNull();
      await expect(
        client.query("INSERT INTO chat_runs (id, model_source) VALUES ('r-invalid', 'binding')"),
      ).rejects.toThrow(/chat_runs_model_source_check/);
    } finally {
      await client.query('ROLLBACK');
    }
  });
});
