import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations, type MigrationRunResult } from '@/lib/db/migrate';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    'TEST_DATABASE_URL is required for integration tests; point it at a dedicated PostgreSQL 19 database whose name contains "test"',
  );
}

const databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\//, ''));
if (!/test/i.test(databaseName)) {
  throw new Error(
    'TEST_DATABASE_URL must target a dedicated test database (database name must contain "test")',
  );
}

const EXPECTED_TABLES = [
  'account_deletion_codes',
  'accounts',
  'audit_logs',
  'auth_email_codes',
  'backup_jobs',
  'chat_runs',
  'chat_sessions',
  'chunks',
  'cleanup_jobs',
  'collections',
  'documents',
  'feedbacks',
  'idempotency_keys',
  'import_jobs',
  'index_versions',
  'knowledge_bases',
  'memories',
  'memory_settings',
  'model_service_endpoints',
  'model_service_keys',
  'model_services',
  'models',
  'retrieval_logs',
  'sessions',
  'site_config',
  'usage_events',
  'user_retrieval_settings',
  'user_settings',
  'users',
  'verifications',
];

const EXPECTED_EXPLICIT_INDEXES = [
  'account_deletion_codes_email_created_idx',
  'account_deletion_codes_status_expires_idx',
  'account_deletion_codes_user_status_idx',
  'accounts_provider_account_unique',
  'accounts_user_id_idx',
  'audit_logs_action_created_idx',
  'audit_logs_actor_created_idx',
  'auth_email_codes_email_purpose_active_unique',
  'auth_email_codes_email_purpose_created_idx',
  'auth_email_codes_status_expires_idx',
  'auth_email_codes_ticket_hash_unique',
  'backup_jobs_user_active_unique',
  'backup_jobs_user_created_idx',
  'backup_jobs_user_status_idx',
  'chat_runs_session_created_idx',
  'chat_runs_user_created_idx',
  'chat_sessions_user_updated_idx',
  'chunks_auto_index_source_idx',
  'chunks_document_chunk_unique',
  'chunks_embedding_hnsw_idx',
  'chunks_flex_dimension_idx',
  'chunks_kb_enabled_idx',
  'chunks_text_fts_idx',
  'chunks_user_kb_idx',
  'cleanup_jobs_active_resource_unique',
  'cleanup_jobs_status_updated_idx',
  'cleanup_jobs_user_status_idx',
  'collections_kb_parent_name_unique',
  'collections_kb_root_name_unique',
  'collections_user_kb_idx',
  'documents_kb_content_hash_idx',
  'documents_kb_lower_name_idx',
  'documents_kb_status_idx',
  'documents_user_updated_at_idx',
  'feedbacks_user_created_idx',
  'idempotency_keys_expires_at_idx',
  'idempotency_keys_user_endpoint_key_unique',
  'import_jobs_user_kb_created_idx',
  'import_jobs_user_status_idx',
  'index_versions_document_version_unique',
  'index_versions_user_document_idx',
  'knowledge_bases_user_name_unique',
  'knowledge_bases_user_updated_at_idx',
  'memories_user_updated_idx',
  'model_service_endpoints_default_chat_unique',
  'model_service_endpoints_service_created_idx',
  'model_service_endpoints_service_type_unique',
  'model_service_keys_service_idx',
  'model_services_user_created_idx',
  'model_services_user_provider_url_unique',
  'models_service_name_unique',
  'models_user_service_idx',
  'retrieval_logs_user_created_idx',
  'retrieval_logs_user_hit_count_idx',
  'sessions_expires_at_idx',
  'sessions_token_unique',
  'sessions_user_id_idx',
  'usage_events_user_created_idx',
  'usage_events_user_model_idx',
  'users_email_lower_unique',
  'users_status_idx',
  'verifications_expires_at_idx',
  'verifications_identifier_idx',
];

const client = new Client({
  connectionString: testDatabaseUrl,
  connectionTimeoutMillis: 5_000,
  application_name: 'ragbase-integration-test',
});

let firstRun: MigrationRunResult;

async function resetDatabase(): Promise<void> {
  await client.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
  await client.query(`
    DO $$
    DECLARE
      item record;
    BEGIN
      FOR item IN
        SELECT tablename FROM pg_tables WHERE schemaname = 'public'
      LOOP
        EXECUTE format('DROP TABLE IF EXISTS public.%I CASCADE', item.tablename);
      END LOOP;
    END $$;
  `);
  await client.query('DROP FUNCTION IF EXISTS public.set_updated_at() CASCADE');
}

async function expectPgError(
  operation: () => Promise<unknown>,
  expected: { code?: string; messageIncludes?: string },
): Promise<void> {
  let caught: unknown;
  try {
    await operation();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  if (expected.code) {
    expect(caught).toMatchObject({ code: expected.code });
  }
  if (expected.messageIncludes) {
    expect((caught as Error).message).toContain(expected.messageIncludes);
  }
}

function halfVector(direction: 'a' | 'b'): string {
  const values = Array.from({ length: 2048 }, (_, index) => {
    const firstHalf = index < 1024;
    return (direction === 'a' ? firstHalf : !firstHalf) ? '1' : '0';
  });
  return `[${values.join(',')}]`;
}

describe('database migrations on fresh PostgreSQL 19 + pgvector 1.0.0', () => {
  beforeAll(async () => {
    await client.connect();
    await resetDatabase();
    firstRun = await runMigrations(testDatabaseUrl);
  });

  afterAll(async () => {
    await client.end();
  });

  it('creates the full P0 table, index, and trigger catalog', async () => {
    expect(firstRun).toEqual({ appliedMigrations: 32, totalMigrations: 32 });

    const tables = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    expect(tables.rows.map((row) => row.tablename)).toEqual(EXPECTED_TABLES);

    const indexes = await client.query<{ indexname: string }>(
      "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname",
    );
    const indexNames = indexes.rows.map((row) => row.indexname);
    expect(indexNames).toHaveLength(94);
    expect(indexNames).toEqual(expect.arrayContaining(EXPECTED_EXPLICIT_INDEXES));

    const triggers = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND NOT t.tgisinternal
         AND t.tgname LIKE 'trg_%_updated_at'`,
    );
    expect(triggers.rows[0]?.count).toBe(21);

    const embeddingColumn = await client.query<{ column_type: string }>(
      `SELECT format_type(a.atttypid, a.atttypmod) AS column_type
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       WHERE c.relname = 'chunks' AND a.attname = 'embedding'`,
    );
    expect(embeddingColumn.rows[0]?.column_type).toBe('halfvec(2048)');

    const idempotencyResponseColumn = await client.query<{
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'idempotency_keys'
         AND column_name = 'response_json'`,
    );
    expect(idempotencyResponseColumn.rows[0]).toEqual({
      data_type: 'jsonb',
      is_nullable: 'YES',
    });

    const reindexSnapshotColumn = await client.query<{
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'import_jobs'
         AND column_name = 'reindex_snapshot_json'`,
    );
    expect(reindexSnapshotColumn.rows[0]).toEqual({
      data_type: 'jsonb',
      is_nullable: 'YES',
    });

    const specialIndexes = await client.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname IN (
           'chunks_embedding_hnsw_idx',
           'chunks_text_fts_idx',
           'users_email_lower_unique',
           'backup_jobs_user_active_unique',
           'collections_kb_parent_name_unique',
           'cleanup_jobs_active_resource_unique',
           'model_service_endpoints_default_chat_unique',
           'model_service_endpoints_service_type_unique'
         )`,
    );
    const definitions = new Map(specialIndexes.rows.map((row) => [row.indexname, row.indexdef]));
    expect(definitions.get('chunks_embedding_hnsw_idx')).toContain('USING hnsw');
    expect(definitions.get('chunks_embedding_hnsw_idx')).toContain('halfvec_cosine_ops');
    expect(definitions.get('chunks_text_fts_idx')).toContain('USING gin');
    expect(definitions.get('chunks_text_fts_idx')).toContain("to_tsvector('simple'");
    expect(definitions.get('users_email_lower_unique')).toContain('UNIQUE INDEX');
    expect(definitions.get('users_email_lower_unique')).toContain('lower(');
    expect(definitions.get('backup_jobs_user_active_unique')).toContain('UNIQUE INDEX');
    expect(definitions.get('backup_jobs_user_active_unique')).toContain('WHERE');
    expect(definitions.get('collections_kb_parent_name_unique')).toContain('UNIQUE INDEX');
    expect(definitions.get('collections_kb_parent_name_unique')).toContain('parent_id');
    expect(definitions.get('collections_kb_parent_name_unique')).toContain('lower(');
    expect(definitions.get('cleanup_jobs_active_resource_unique')).toContain('UNIQUE INDEX');
    expect(definitions.get('cleanup_jobs_active_resource_unique')).toContain('WHERE');
    expect(definitions.get('model_service_endpoints_default_chat_unique')).toContain(
      'UNIQUE INDEX',
    );
    expect(definitions.get('model_service_endpoints_default_chat_unique')).toContain('WHERE');
    expect(definitions.get('model_service_endpoints_service_type_unique')).toContain(
      'UNIQUE INDEX',
    );
  });

  it('enforces constraints, partial unique indexes, and updated_at triggers', async () => {
    const insertedUser = await client.query<{ id: string; updated_at: Date }>(
      `INSERT INTO users (email, display_name)
       VALUES ('integration-user@example.test', 'Integration User')
       RETURNING id, updated_at`,
    );
    const userId = insertedUser.rows[0]?.id;
    expect(userId).toBeDefined();
    const originalUpdatedAt = insertedUser.rows[0]?.updated_at.getTime() ?? 0;

    await client.query('SELECT pg_sleep(0.02)');
    const updatedUser = await client.query<{ updated_at: Date }>(
      `UPDATE users SET display_name = 'Updated User' WHERE id = $1 RETURNING updated_at`,
      [userId],
    );
    expect(updatedUser.rows[0]?.updated_at.getTime()).toBeGreaterThan(originalUpdatedAt);

    await expectPgError(
      () =>
        client.query(
          `INSERT INTO users (email, role)
           VALUES ('invalid-role@example.test', 'superadmin')`,
        ),
      { code: '23514' },
    );
    await expectPgError(
      () =>
        client.query(
          `INSERT INTO users (email)
           VALUES ('Uppercase@Example.Test')`,
        ),
      { code: '23514' },
    );
    await expectPgError(
      () =>
        client.query(
          `INSERT INTO users (email)
           VALUES ('integration-user@example.test')`,
        ),
      { code: '23505' },
    );

    const insertedKb = await client.query<{ id: string }>(
      `INSERT INTO knowledge_bases (user_id, name)
       VALUES ($1, 'Product Docs')
       RETURNING id`,
      [userId],
    );
    const kbId = insertedKb.rows[0]?.id;
    expect(kbId).toBeDefined();

    await expectPgError(
      () =>
        client.query(
          `INSERT INTO knowledge_bases (user_id, name)
           VALUES ($1, 'product docs')`,
          [userId],
        ),
      { code: '23505' },
    );

    await client.query('UPDATE knowledge_bases SET deleted_at = now() WHERE id = $1', [kbId]);
    const reopenedKb = await client.query<{ id: string }>(
      `INSERT INTO knowledge_bases (user_id, name)
       VALUES ($1, 'product docs')
       RETURNING id`,
      [userId],
    );
    expect(reopenedKb.rows[0]?.id).toBeDefined();

    const firstBackup = await client.query<{ id: string }>(
      `INSERT INTO backup_jobs (user_id, kind)
       VALUES ($1, 'export')
       RETURNING id`,
      [userId],
    );
    const backupId = firstBackup.rows[0]?.id;
    expect(backupId).toBeDefined();
    await expectPgError(
      () =>
        client.query(
          `INSERT INTO backup_jobs (user_id, kind)
           VALUES ($1, 'import')`,
          [userId],
        ),
      { code: '23505' },
    );
    await client.query(
      `UPDATE backup_jobs SET status = 'succeeded', finished_at = now() WHERE id = $1`,
      [backupId],
    );
    const secondBackup = await client.query<{ id: string }>(
      `INSERT INTO backup_jobs (user_id, kind)
       VALUES ($1, 'import')
       RETURNING id`,
      [userId],
    );
    expect(secondBackup.rows[0]?.id).toBeDefined();
  });

  it('stores 2048-dimensional halfvec values and serves HNSW and full-text queries', async () => {
    const userResult = await client.query<{ id: string }>(
      `INSERT INTO users (email)
       VALUES ('vector-user@example.test')
       RETURNING id`,
    );
    const userId = userResult.rows[0]?.id;
    const kbResult = await client.query<{ id: string }>(
      `INSERT INTO knowledge_bases (user_id, name)
       VALUES ($1, 'Vector KB')
       RETURNING id`,
      [userId],
    );
    const kbId = kbResult.rows[0]?.id;
    const documentResult = await client.query<{ id: string }>(
      `INSERT INTO documents (user_id, kb_id, name, format, source, status)
       VALUES ($1, $2, 'vector.md', 'md', 'upload', 'indexed')
       RETURNING id`,
      [userId, kbId],
    );
    const documentId = documentResult.rows[0]?.id;
    expect(documentId).toBeDefined();

    const hash = 'a'.repeat(64);
    const firstChunk = await client.query<{ id: string }>(
      `INSERT INTO chunks
         (user_id, document_id, kb_id, chunk_index, text, content_hash, embedding, index_status)
       VALUES ($1, $2, $3, 0, 'RagBase retrieval alpha', $4, $5::halfvec(2048), 'indexed')
       RETURNING id`,
      [userId, documentId, kbId, hash, halfVector('a')],
    );
    const secondChunk = await client.query<{ id: string }>(
      `INSERT INTO chunks
         (user_id, document_id, kb_id, chunk_index, text, content_hash, embedding, index_status)
       VALUES ($1, $2, $3, 1, 'RagBase retrieval beta', $4, $5::halfvec(2048), 'indexed')
       RETURNING id`,
      [userId, documentId, kbId, hash, halfVector('b')],
    );
    const firstChunkId = firstChunk.rows[0]?.id;
    const secondChunkId = secondChunk.rows[0]?.id;

    const nearest = await client.query<{ id: string; distance: number }>(
      `SELECT id, embedding <=> $1::halfvec(2048) AS distance
       FROM chunks
       WHERE document_id = $2 AND deleted_at IS NULL
       ORDER BY embedding <=> $1::halfvec(2048)
       LIMIT 2`,
      [halfVector('a'), documentId],
    );
    expect(nearest.rows.map((row) => row.id)).toEqual([firstChunkId, secondChunkId]);
    expect(Number(nearest.rows[0]?.distance)).toBeCloseTo(0, 4);
    expect(Number(nearest.rows[1]?.distance)).toBeCloseTo(1, 3);

    await client.query('SET enable_seqscan = off');
    try {
      const vectorPlan = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (FORMAT TEXT)
         SELECT id FROM chunks
         ORDER BY embedding <=> $1::halfvec(2048)
         LIMIT 5`,
        [halfVector('a')],
      );
      expect(vectorPlan.rows.map((row) => row['QUERY PLAN']).join('\n')).toContain(
        'chunks_embedding_hnsw_idx',
      );

      const textPlan = await client.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN (FORMAT TEXT)
         SELECT id FROM chunks
         WHERE to_tsvector('simple', text) @@ plainto_tsquery('simple', 'RagBase')`,
      );
      expect(textPlan.rows.map((row) => row['QUERY PLAN']).join('\n')).toContain(
        'chunks_text_fts_idx',
      );
    } finally {
      await client.query('RESET enable_seqscan');
    }

    const fullTextMatches = await client.query<{ id: string }>(
      `SELECT id FROM chunks
       WHERE to_tsvector('simple', text) @@ plainto_tsquery('simple', 'RagBase')
       ORDER BY chunk_index`,
    );
    expect(fullTextMatches.rows).toHaveLength(2);

    await expectPgError(
      () =>
        client.query(
          `INSERT INTO chunks
             (user_id, document_id, kb_id, chunk_index, text, content_hash, embedding)
           VALUES ($1, $2, $3, 2, 'wrong dimensions', $4, '[1,2]'::halfvec(2048))`,
          [userId, documentId, kbId, hash],
        ),
      { messageIncludes: 'expected 2048 dimensions' },
    );
  });

  it('is idempotent when npm run db:migrate is executed again', async () => {
    const countBefore = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM users',
    );
    const secondRun = await runMigrations(testDatabaseUrl);
    expect(secondRun).toEqual({ appliedMigrations: 32, totalMigrations: 32 });
    const countAfter = await client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM users',
    );
    expect(countAfter.rows[0]?.count).toBe(countBefore.rows[0]?.count);

    const triggers = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND NOT t.tgisinternal
         AND t.tgname LIKE 'trg_%_updated_at'`,
    );
    expect(triggers.rows[0]?.count).toBe(21);
  });
});
