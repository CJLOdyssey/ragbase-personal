/**
 * 视觉基线专用确定性种子数据（实现站点视觉基线 / 同机 base-vs-head 差分共用）。
 *
 * 口径：重复执行幂等 —— 先清掉视觉基线账号 `visual.baseline@example.test` 的全部数据，
 * 再用固定 UUID 与固定锚点时间重灌，保证两次采集（base/head）对同一份数据截图。
 * 锚点时间由 `VISUAL_SEED_ANCHOR` 指定（ISO 时间）；缺省取「当前整点往前 3 小时」，
 * 让相对时间文案（3 小时前 / 1 天前）在整轮采集内保持稳定。
 */
import { resolve } from 'node:path';
import { hashPassword } from 'better-auth/crypto';
import pg from 'pg';

process.loadEnvFile(resolve(process.cwd(), 'config/.env.local'));

const { encryptApiKey } = await import('../src/lib/model/encryption');

export const VISUAL_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'visual.baseline@example.test',
  password: 'Visual-Baseline-Pass-2026',
  displayName: '视觉基线',
};

export const VISUAL_IDS = {
  service: '00000000-0000-4000-8000-000000000101',
  modelChat: '00000000-0000-4000-8000-000000000102',
  modelEmbedding: '00000000-0000-4000-8000-000000000103',
  modelImage: '00000000-0000-4000-8000-000000000104',
  kbMain: '00000000-0000-4000-8000-000000000201',
  kbRules: '00000000-0000-4000-8000-000000000202',
  kbEmpty: '00000000-0000-4000-8000-000000000203',
  session: '00000000-0000-4000-8000-000000000301',
  runRag: '00000000-0000-4000-8000-000000000302',
  runNoHit: '00000000-0000-4000-8000-000000000303',
  docManual: '00000000-0000-4000-8000-000000000401',
  docApiConfig: '00000000-0000-4000-8000-000000000402',
  docImportGuide: '00000000-0000-4000-8000-000000000403',
  docBroken: '00000000-0000-4000-8000-000000000404',
  docRules: '00000000-0000-4000-8000-000000000405',
  docDeleted: '00000000-0000-4000-8000-000000000406',
  chunkManual1: '00000000-0000-4000-8000-000000000501',
  chunkManual2: '00000000-0000-4000-8000-000000000502',
  chunkApiConfig: '00000000-0000-4000-8000-000000000503',
  memoryA: '00000000-0000-4000-8000-000000000601',
  memoryB: '00000000-0000-4000-8000-000000000602',
  memoryDeleted: '00000000-0000-4000-8000-000000000603',
  sessionDeleted: '00000000-0000-4000-8000-000000000304',
  usageChat: '00000000-0000-4000-8000-000000000701',
  usageEmbedding: '00000000-0000-4000-8000-000000000702',
  usageTest: '00000000-0000-4000-8000-000000000703',
} as const;

function resolveAnchor(): Date {
  const raw = process.env.VISUAL_SEED_ANCHOR;
  if (raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  const hour = 3_600_000;
  return new Date(Math.floor(Date.now() / hour) * hour - 3 * hour);
}

function iso(date: Date): string {
  return date.toISOString();
}

function hoursBefore(anchor: Date, hours: number): Date {
  return new Date(anchor.getTime() - hours * 3_600_000);
}

function fakeHash(seed: string): string {
  return seed.repeat(64).slice(0, 64);
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL 缺失：先配置 config/.env.local');
  }
  const pool = new pg.Pool({ connectionString });
  const client = await pool.connect();
  const anchor = resolveAnchor();
  const anchorIso = iso(anchor);
  try {
    await client.query('BEGIN');
    const userId = VISUAL_USER.id;

    // 1) 清理旧数据（按外键依赖顺序），保证重复执行幂等。
    for (const table of [
      'memory_settings',
      'memories',
      'model_bindings',
      'models',
      'model_services',
      'retrieval_logs',
      'usage_events',
      'feedbacks',
      'chat_runs',
      'chat_sessions',
      'user_settings',
      'sessions',
      'accounts',
      'backup_jobs',
      'cleanup_jobs',
      'idempotency_keys',
      'chunks',
      'documents',
      'import_jobs',
      'collections',
      'knowledge_bases',
    ]) {
      await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
    }
    await client.query('UPDATE site_config SET updated_by = NULL WHERE updated_by = $1', [userId]);
    await client.query('DELETE FROM audit_logs WHERE actor_user_id = $1', [userId]);
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
    await client.query('DELETE FROM auth_email_codes WHERE email = $1', [VISUAL_USER.email]);
    await client.query('DELETE FROM verifications WHERE identifier LIKE $1', [
      `%${VISUAL_USER.email}`,
    ]);

    // 2) 账号（口令登录，和真实登录流程一致）。
    const passwordHash = await hashPassword(VISUAL_USER.password);
    await client.query(
      `INSERT INTO users (id, email, display_name, role, status, email_verified, email_verified_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'user', 'active', true, $4, $5, $6)`,
      [
        userId,
        VISUAL_USER.email,
        VISUAL_USER.displayName,
        anchorIso,
        iso(hoursBefore(anchor, 720)),
        anchorIso,
      ],
    );
    await client.query(
      `INSERT INTO accounts (id, user_id, account_id, provider_id, password, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, 'credential', $3, $4, $5)`,
      [userId, userId, passwordHash, anchorIso, anchorIso],
    );

    // 3) 模型服务 + 模型 + 绑定（占位假 Key，不是真实凭据）。
    const apiKeyCiphertext = encryptApiKey('sk-visual-baseline-placeholder-a9f2');
    await client.query(
      `INSERT INTO model_services (id, user_id, provider_key, display_name, base_url, api_key_ciphertext, api_key_last4, status, last_test_status, last_test_at, created_at, updated_at)
       VALUES ($1, $2, 'deepseek', 'DeepSeek 主账号', 'https://api.deepseek.com/v1', $3, 'a9f2', 'active', 'ok', $4, $5, $6)`,
      [
        VISUAL_IDS.service,
        userId,
        apiKeyCiphertext,
        anchorIso,
        iso(hoursBefore(anchor, 72)),
        anchorIso,
      ],
    );
    await client.query(
      `INSERT INTO model_service_keys (id, user_id, service_id, api_key_ciphertext, api_key_last4, enabled, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, $2, $3, 'a9f2', true, $4, $5)`,
      [userId, VISUAL_IDS.service, apiKeyCiphertext, iso(hoursBefore(anchor, 72)), anchorIso],
    );
    const models: Array<[string, string, number, number]> = [
      [VISUAL_IDS.modelChat, 'DeepSeek-V4.1-Flash', 2, 8],
      [VISUAL_IDS.modelEmbedding, 'Qwen3-Embedding-8B', 0.5, 0],
      [VISUAL_IDS.modelImage, 'Qwen-VL-Max', 3, 9],
    ];
    const modelTypes: Record<string, string> = {
      [VISUAL_IDS.modelChat]: 'chat',
      [VISUAL_IDS.modelEmbedding]: 'embedding',
      [VISUAL_IDS.modelImage]: 'image',
    };
    for (const [modelId, name, inputPrice, outputPrice] of models) {
      await client.query(
        `INSERT INTO models (id, user_id, service_id, name, model_type, capabilities_json, enabled, input_price_per_million, output_price_per_million, price_configured, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, true, $6, $7, true, $8, $9)`,
        [
          modelId,
          userId,
          VISUAL_IDS.service,
          name,
          modelTypes[modelId],
          inputPrice,
          outputPrice,
          iso(hoursBefore(anchor, 72)),
          anchorIso,
        ],
      );
    }
    for (const [key, modelId] of [
      ['chat', VISUAL_IDS.modelChat],
      ['embedding', VISUAL_IDS.modelEmbedding],
    ] as const) {
      await client.query(
        `INSERT INTO model_bindings (id, user_id, binding_key, model_id, created_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`,
        [userId, key, modelId, iso(hoursBefore(anchor, 72)), anchorIso],
      );
    }

    // 4) 知识库（2 个有内容 + 1 个空库）。
    const kbs: Array<[string, string, string, string]> = [
      [
        VISUAL_IDS.kbMain,
        '产品手册',
        '产品功能说明、操作指南与常见问题解答，支持分块管理与语义检索。',
        iso(hoursBefore(anchor, 48)),
      ],
      [
        VISUAL_IDS.kbRules,
        '研发规范',
        '团队研发流程、编码规范与发布检查清单。',
        iso(hoursBefore(anchor, 24)),
      ],
      [VISUAL_IDS.kbEmpty, '空白知识库', '', anchorIso],
    ];
    for (const [kbId, name, description, updatedAt] of kbs) {
      await client.query(
        `INSERT INTO knowledge_bases (id, user_id, name, description, embedding_model_id, kb_type, status, settings_json, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'dataset', 'active', '{}'::jsonb, $6, $7)`,
        [
          kbId,
          userId,
          name,
          description || null,
          VISUAL_IDS.modelEmbedding,
          iso(hoursBefore(anchor, 72)),
          updatedAt,
        ],
      );
    }

    // 5) 资料与分块。
    type DocRow = {
      id: string;
      kbId: string;
      name: string;
      format: string;
      mime: string | null;
      size: number;
      source: string;
      status: string;
      chunkCount: number;
      errorCode?: string;
      errorMessage?: string;
      deletedAt?: string;
      updatedAt: string;
    };
    const docs: DocRow[] = [
      {
        id: VISUAL_IDS.docManual,
        kbId: VISUAL_IDS.kbMain,
        name: '产品使用手册.pdf',
        format: 'pdf',
        mime: 'application/pdf',
        size: 2_400_000,
        source: 'upload',
        status: 'indexed',
        chunkCount: 2,
        updatedAt: iso(hoursBefore(anchor, 30)),
      },
      {
        id: VISUAL_IDS.docApiConfig,
        kbId: VISUAL_IDS.kbMain,
        name: '模型与 API 配置.md',
        format: 'md',
        mime: 'text/markdown',
        size: 18_000,
        source: 'upload',
        status: 'indexed',
        chunkCount: 1,
        updatedAt: iso(hoursBefore(anchor, 26)),
      },
      {
        id: VISUAL_IDS.docImportGuide,
        kbId: VISUAL_IDS.kbMain,
        name: '知识库导入说明.docx',
        format: 'docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: 47_000,
        source: 'upload',
        status: 'indexed',
        chunkCount: 1,
        updatedAt: iso(hoursBefore(anchor, 22)),
      },
      {
        id: VISUAL_IDS.docBroken,
        kbId: VISUAL_IDS.kbMain,
        name: '历史归档.zip',
        format: 'zip',
        mime: 'application/zip',
        size: 8_200_000,
        source: 'upload',
        status: 'failed',
        chunkCount: 0,
        errorCode: 'PARSE_FAILED',
        errorMessage: '文档解析失败：文件已损坏或格式不受支持',
        updatedAt: iso(hoursBefore(anchor, 12)),
      },
      {
        id: VISUAL_IDS.docRules,
        kbId: VISUAL_IDS.kbRules,
        name: '研发规范手册.txt',
        format: 'txt',
        mime: 'text/plain',
        size: 12_000,
        source: 'custom_text',
        status: 'indexed',
        chunkCount: 1,
        updatedAt: iso(hoursBefore(anchor, 20)),
      },
      {
        id: VISUAL_IDS.docDeleted,
        kbId: VISUAL_IDS.kbMain,
        name: '旧版说明（已删除）.md',
        format: 'md',
        mime: 'text/markdown',
        size: 6_500,
        source: 'upload',
        status: 'indexed',
        chunkCount: 0,
        deletedAt: iso(hoursBefore(anchor, 10)),
        updatedAt: iso(hoursBefore(anchor, 10)),
      },
    ];
    for (const doc of docs) {
      await client.query(
        `INSERT INTO documents (id, user_id, kb_id, name, doc_type, format, mime_type, size_bytes, source, content_hash, status, error_code, error_message, chunk_count, tags, is_disabled, created_at, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, 'document', $5, $6, $7, $8, $9, $10, $11, $12, $13, '{}'::text[], false, $14, $15, $16)`,
        [
          doc.id,
          userId,
          doc.kbId,
          doc.name,
          doc.format,
          doc.mime,
          doc.size,
          doc.source,
          fakeHash('a1b2c3d4'),
          doc.status,
          doc.errorCode ?? null,
          doc.errorMessage ?? null,
          doc.chunkCount,
          iso(hoursBefore(anchor, 48)),
          doc.updatedAt,
          doc.deletedAt ?? null,
        ],
      );
    }
    const chunkRows: Array<[string, string, string, number, string]> = [
      [
        VISUAL_IDS.chunkManual1,
        VISUAL_IDS.docManual,
        VISUAL_IDS.kbMain,
        0,
        '# 产品使用手册\n\n## 快速开始\n\n登录后创建知识库，上传资料，等待索引完成即可提问。',
      ],
      [
        VISUAL_IDS.chunkManual2,
        VISUAL_IDS.docManual,
        VISUAL_IDS.kbMain,
        1,
        '## 常见问题\n\n如果回答没有命中，请检查资料是否已启用并完成索引。',
      ],
      [
        VISUAL_IDS.chunkApiConfig,
        VISUAL_IDS.docApiConfig,
        VISUAL_IDS.kbMain,
        0,
        '# 模型与 API 配置\n\n在模型服务页面添加服务商，配置 API Key，并绑定默认对话模型与 Embedding 模型。',
      ],
    ];
    for (const [chunkId, docId, kbId, index, text] of chunkRows) {
      await client.query(
        `INSERT INTO chunks (id, user_id, document_id, kb_id, chunk_index, text, token_count, tags, metadata_json, enabled, content_hash, index_status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, '{}'::text[], '{}'::jsonb, true, $8, 'indexed', $9, $10)`,
        [
          chunkId,
          userId,
          docId,
          kbId,
          index,
          text,
          Math.max(1, Math.ceil(text.length / 2)),
          fakeHash('c3d4e5f6'),
          iso(hoursBefore(anchor, 30)),
          iso(hoursBefore(anchor, 30)),
        ],
      );
    }

    // 6) 会话与运行记录（含引用与长期记忆引用；另有一条无命中回答）。
    await client.query(
      `INSERT INTO chat_sessions (id, user_id, title, status, kb_ids, model_id, created_at, updated_at)
       VALUES ($1, $2, '知识库导入流程咨询', 'active', ARRAY[$3]::uuid[], $4, $5, $6)`,
      [
        VISUAL_IDS.session,
        userId,
        VISUAL_IDS.kbMain,
        VISUAL_IDS.modelChat,
        iso(hoursBefore(anchor, 2)),
        iso(hoursBefore(anchor, 1)),
      ],
    );
    await client.query(
      `INSERT INTO chat_sessions (id, user_id, title, status, kb_ids, model_id, created_at, updated_at, deleted_at)
       VALUES ($1, $2, '已删除的旧对话', 'deleted', ARRAY[$3]::uuid[], $4, $5, $6, $7)`,
      [
        VISUAL_IDS.sessionDeleted,
        userId,
        VISUAL_IDS.kbMain,
        VISUAL_IDS.modelChat,
        iso(hoursBefore(anchor, 40)),
        iso(hoursBefore(anchor, 38)),
        iso(hoursBefore(anchor, 38)),
      ],
    );
    await client.query(
      `INSERT INTO memories (id, user_id, content, enabled, created_at, updated_at)
       VALUES ($1, $2, '偏好中文简洁回答，回答优先引用资料原文。', true, $3, $4),
              ($5, $6, '主要处理知识库导入与检索问题。', true, $7, $8)`,
      [
        VISUAL_IDS.memoryA,
        userId,
        iso(hoursBefore(anchor, 60)),
        iso(hoursBefore(anchor, 60)),
        VISUAL_IDS.memoryB,
        userId,
        iso(hoursBefore(anchor, 50)),
        iso(hoursBefore(anchor, 50)),
      ],
    );
    await client.query(
      `INSERT INTO memories (id, user_id, content, enabled, created_at, updated_at, deleted_at)
       VALUES ($1, $2, '临时记忆（已删除）', true, $3, $4, $5)`,
      [
        VISUAL_IDS.memoryDeleted,
        userId,
        iso(hoursBefore(anchor, 33)),
        iso(hoursBefore(anchor, 33)),
        iso(hoursBefore(anchor, 33)),
      ],
    );
    await client.query(
      `INSERT INTO memory_settings (user_id, enabled, updated_at) VALUES ($1, true, $2)`,
      [userId, anchorIso],
    );

    const citations = [
      {
        kb_id: VISUAL_IDS.kbMain,
        document_id: VISUAL_IDS.docManual,
        chunk_id: VISUAL_IDS.chunkManual1,
        document_name: '产品使用手册.pdf',
        chunk_index: 0,
        similarity: 0.86,
        text: '# 产品使用手册\n\n## 快速开始\n\n登录后创建知识库，上传资料，等待索引完成即可提问。',
        metadata: {},
        document_deleted: false,
      },
      {
        kb_id: VISUAL_IDS.kbMain,
        document_id: VISUAL_IDS.docManual,
        chunk_id: VISUAL_IDS.chunkManual2,
        document_name: '产品使用手册.pdf',
        chunk_index: 1,
        similarity: 0.74,
        text: '## 常见问题\n\n如果回答没有命中，请检查资料是否已启用并完成索引。',
        metadata: {},
        document_deleted: false,
      },
    ];
    const memoryRefs = [
      { id: VISUAL_IDS.memoryA, content: '偏好中文简洁回答，回答优先引用资料原文。' },
    ];
    await client.query(
      `INSERT INTO chat_runs (id, user_id, session_id, question, answer, answer_type, kb_ids, attachment_document_ids, model_id, model_source, reasoning_effort, provider_fallback, status, citations_json, memory_refs_json, latency_ms, prompt_tokens, completion_tokens, reasoning_tokens, created_at, updated_at)
       VALUES ($1, $2, $3, '知识库怎么导入资料？', $4, 'rag', ARRAY[$5]::uuid[], '{}'::uuid[], $6, 'binding', 'medium', false, 'completed', $7::jsonb, $8::jsonb, 1240, 820, 96, 0, $9, $10)`,
      [
        VISUAL_IDS.runRag,
        userId,
        VISUAL_IDS.session,
        '在知识库详情页点击「新建/导入」，上传文件后按向导完成参数设置与预览，确认后开始解析与索引 [1]。若回答没有命中，请检查资料是否已启用并完成索引 [2]。',
        VISUAL_IDS.kbMain,
        VISUAL_IDS.modelChat,
        JSON.stringify(citations),
        JSON.stringify(memoryRefs),
        iso(hoursBefore(anchor, 2)),
        iso(hoursBefore(anchor, 2)),
      ],
    );
    await client.query(
      `INSERT INTO chat_runs (id, user_id, session_id, question, answer, answer_type, kb_ids, attachment_document_ids, model_id, model_source, provider_fallback, status, citations_json, memory_refs_json, latency_ms, prompt_tokens, completion_tokens, reasoning_tokens, created_at, updated_at)
       VALUES ($1, $2, $3, '这份资料支持哪些文件格式？', $4, 'no_hit', ARRAY[$5]::uuid[], '{}'::uuid[], $6, 'binding', false, 'completed', '[]'::jsonb, '[]'::jsonb, 860, 410, 38, 0, $7, $8)`,
      [
        VISUAL_IDS.runNoHit,
        userId,
        VISUAL_IDS.session,
        '未在所选知识库中找到相关内容。可尝试调整关键词、补充资料，或选择更多知识库后重试。',
        VISUAL_IDS.kbMain,
        VISUAL_IDS.modelChat,
        iso(hoursBefore(anchor, 1)),
        iso(hoursBefore(anchor, 1)),
      ],
    );

    // 7) 用量事件（跨模型/操作各一条）。
    const usageRows: Array<
      [string, string, string, string, string, number, number, number, string, number]
    > = [
      [
        VISUAL_IDS.usageChat,
        'deepseek',
        'DeepSeek-V4.1-Flash',
        'chat',
        'success',
        820,
        96,
        0,
        '0.001824',
        1240,
      ],
      [
        VISUAL_IDS.usageEmbedding,
        'deepseek',
        'Qwen3-Embedding-8B',
        'embedding',
        'success',
        1200,
        0,
        0,
        '0.0006',
        380,
      ],
      [
        VISUAL_IDS.usageTest,
        'deepseek',
        'DeepSeek-V4.1-Flash',
        'connection_test',
        'success',
        12,
        0,
        0,
        '0',
        420,
      ],
    ];
    for (let index = 0; index < usageRows.length; index += 1) {
      const [
        id,
        provider,
        modelName,
        operation,
        status,
        prompt,
        completion,
        reasoning,
        cost,
        latency,
      ] = usageRows[index]!;
      await client.query(
        `INSERT INTO usage_events (id, user_id, provider_key, model_name, operation, status, prompt_tokens, completion_tokens, reasoning_tokens, estimated_cost, currency, latency_ms, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'CNY', $11, $12)`,
        [
          id,
          userId,
          provider,
          modelName,
          operation,
          status,
          prompt,
          completion,
          reasoning,
          cost,
          latency,
          iso(hoursBefore(anchor, 1 + index)),
        ],
      );
    }

    await client.query(
      `INSERT INTO user_settings (user_id, theme, font_size, send_mode, accent, reduce_motion, updated_at)
       VALUES ($1, 'light', 14, 'enter', 'blue', false, $2)`,
      [userId, anchorIso],
    );

    await client.query('COMMIT');
    console.log(`visual baseline seed ready: user=${VISUAL_USER.email} anchor=${anchorIso}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1]?.endsWith('seed_visual_baseline.ts')) {
  await main();
}
