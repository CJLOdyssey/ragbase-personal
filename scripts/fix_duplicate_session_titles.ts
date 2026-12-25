import pg from 'pg';

/**
 * 修复存量重复会话标题。
 *
 * 新逻辑已经保证新建会话不会重名（service.ts 中追加创建时刻），
 * 但历史数据里仍可能存在同用户同名会话；侧栏出现两条完全相同的记录时
 * 用户无法判断该点进哪一条，因此做一次幂等的数据修复。
 *
 * 用法：NODE_OPTIONS="--conditions=react-server" npx tsx scripts/fix_duplicate_session_titles.ts
 */
process.loadEnvFile('config/.env.local');

async function main(): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query(
      `with ranked as (
         select id,
                row_number() over (partition by user_id, title order by created_at) as rn,
                created_at
           from chat_sessions
       )
       update chat_sessions s
          set title = s.title || ' · ' || to_char(r.created_at, 'MM-DD HH24:MI') || ' #' || r.rn
         from ranked r
        where s.id = r.id
          and r.rn > 1
      returning s.id`,
    );
    console.log(`renamed=${result.rowCount ?? 0}`);
  } finally {
    await client.end();
  }
}

void main();
