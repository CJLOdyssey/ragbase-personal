import pg from 'pg';

/**
 * 让本机数据库与线上一致：启用 pgvector 1.0.0，把 chunks.embedding 收敛到
 * halfvec(2048) 并建立 halfvec_cosine_ops 的 HNSW 索引。
 *
 * 说明：本机历史数据里 embedding 曾以 text 存储（早期无 pgvector），
 * 维度不是 2048 的值一律置空，交由重索引重新生成，避免静默存错维度。
 *
 * 用法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/enable_pgvector_and_repair.ts
 */
process.loadEnvFile('config/.env.local');

async function main(): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('create extension if not exists vector');
    const ext = await client.query<{ extversion: string }>(
      "select extversion from pg_extension where extname = 'vector'",
    );
    console.log(`pgvector=${ext.rows[0]?.extversion ?? 'missing'}`);

    const before = await client.query<{ udt_name: string }>(
      "select udt_name from information_schema.columns where table_name='chunks' and column_name='embedding'",
    );
    console.log(`column_before=${before.rows[0]?.udt_name}`);

    if (before.rows[0]?.udt_name !== 'halfvec') {
      await client.query(`
        alter table chunks
        alter column embedding type halfvec(2048)
        using case
          when embedding is null or btrim(embedding) = '' then null
          when array_length(string_to_array(trim(both '[]' from embedding), ','), 1) = 2048
            then embedding::halfvec
          else null
        end
      `);
      console.log('column_migrated=halfvec(2048)');
    }

    await client.query(
      'create index if not exists chunks_embedding_hnsw_idx on chunks using hnsw (embedding halfvec_cosine_ops)',
    );

    const after = await client.query<{ udt_name: string }>(
      "select udt_name from information_schema.columns where table_name='chunks' and column_name='embedding'",
    );
    const stats = await client.query<{ total: number; with_vec: number }>(
      'select count(*)::int as total, count(embedding)::int as with_vec from chunks',
    );
    const idx = await client.query<{ indexdef: string }>(
      "select indexdef from pg_indexes where indexname = 'chunks_embedding_hnsw_idx'",
    );
    console.log(`column_after=${after.rows[0]?.udt_name}`);
    console.log(
      `chunks_total=${stats.rows[0]?.total ?? 0} with_vector=${stats.rows[0]?.with_vec ?? 0}`,
    );
    console.log(`hnsw=${idx.rows[0]?.indexdef ?? 'missing'}`);
  } finally {
    await client.end();
  }
}

void main();
