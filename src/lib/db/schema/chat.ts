import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, nullableTimestampColumn, updatedAtColumn } from './helpers';
import { users } from './users';

/** User-owned chat session with optional soft deletion. */
export const chatSessions = pgTable(
  'chat_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    title: varchar('title', { length: 200 }).notNull().default('新对话'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    kbIds: uuid('kb_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** 会话级模型偏好；NULL 表示自动选模。 */
    modelId: uuid('model_id'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    index('chat_sessions_user_updated_idx')
      .on(table.userId, table.updatedAt.desc())
      .where(sql`${table.deletedAt} IS NULL`),
    check('chat_sessions_status_check', sql`${table.status} IN ('active', 'deleted')`),
    check('chat_sessions_title_not_blank_check', sql`char_length(btrim(${table.title})) > 0`),
  ],
);

/** One question-answer run within a chat session. */
export const chatRuns = pgTable(
  'chat_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    answer: text('answer'),
    thinking: text('thinking'),
    answerType: varchar('answer_type', { length: 20 }).notNull().default('rag'),
    kbIds: uuid('kb_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    attachmentDocumentIds: uuid('attachment_document_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    modelId: uuid('model_id'),
    /** 该次运行所用模型的选择来源：request/session/auto。 */
    modelSource: varchar('model_source', { length: 16 }),
    /** 用户在该次提问时选择的推理强度；NULL 表示沿用服务商默认。 */
    reasoningEffort: varchar('reasoning_effort', { length: 12 }),
    /** 历史兼容字段：已删除备用模型链路，新运行固定为 false。 */
    providerFallback: boolean('provider_fallback').notNull().default(false),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    citationsJson: jsonb('citations_json')
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** 回答置信度快照（score/level/reason/notice）；直答或未生成时为 null。 */
    confidenceJson: jsonb('confidence_json'),
    memoryRefsJson: jsonb('memory_refs_json')
      .notNull()
      .default(sql`'[]'::jsonb`),
    errorCode: varchar('error_code', { length: 64 }),
    latencyMs: integer('latency_ms'),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    reasoningTokens: integer('reasoning_tokens').notNull().default(0),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index('chat_runs_session_created_idx').on(table.sessionId, table.createdAt),
    index('chat_runs_user_created_idx').on(table.userId, table.createdAt.desc()),
    check('chat_runs_answer_type_check', sql`${table.answerType} IN ('rag', 'direct', 'no_hit')`),
    check(
      'chat_runs_status_check',
      sql`${table.status} IN ('pending', 'retrieving', 'generating', 'completed', 'failed', 'partial', 'cancelled')`,
    ),
    check(
      'chat_runs_attachment_limit_check',
      sql`cardinality(${table.attachmentDocumentIds}) <= 5`,
    ),
    check(
      'chat_runs_reasoning_effort_check',
      sql`${table.reasoningEffort} IS NULL OR ${table.reasoningEffort} IN ('low', 'medium', 'high', 'xhigh', 'max')`,
    ),
    check(
      'chat_runs_model_source_check',
      sql`${table.modelSource} IS NULL OR ${table.modelSource} IN ('request', 'session', 'auto')`,
    ),
    check('chat_runs_latency_ms_check', sql`${table.latencyMs} IS NULL OR ${table.latencyMs} >= 0`),
    check('chat_runs_prompt_tokens_check', sql`${table.promptTokens} >= 0`),
    check('chat_runs_completion_tokens_check', sql`${table.completionTokens} >= 0`),
    check('chat_runs_reasoning_tokens_check', sql`${table.reasoningTokens} >= 0`),
  ],
);

/** Per-query retrieval audit row visible only to its owner. */
export const retrievalLogs = pgTable(
  'retrieval_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    sessionId: uuid('session_id'),
    runId: uuid('run_id'),
    query: text('query').notNull(),
    /** 多轮改写生效时实际用于检索的改写句；未改写为 NULL（原句仍在 query 列）。 */
    rewrittenQuery: text('rewritten_query'),
    kbIds: uuid('kb_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    searchMode: varchar('search_mode', { length: 20 }).notNull(),
    topK: integer('top_k').notNull(),
    threshold: numeric('threshold', { precision: 5, scale: 4 }),
    hitCount: integer('hit_count').notNull(),
    minScore: numeric('min_score', { precision: 8, scale: 6 }),
    maxScore: numeric('max_score', { precision: 8, scale: 6 }),
    latencyMs: integer('latency_ms').notNull(),
    rerankEnabled: boolean('rerank_enabled').notNull().default(false),
    sourcesJson: jsonb('sources_json')
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index('retrieval_logs_user_created_idx').on(table.userId, table.createdAt.desc()),
    index('retrieval_logs_user_hit_count_idx').on(table.userId, table.hitCount),
    check(
      'retrieval_logs_search_mode_check',
      sql`${table.searchMode} IN ('keyword', 'vector', 'hybrid')`,
    ),
    check('retrieval_logs_top_k_check', sql`${table.topK} BETWEEN 1 AND 20`),
    check(
      'retrieval_logs_threshold_check',
      sql`${table.threshold} IS NULL OR (${table.threshold} >= 0 AND ${table.threshold} <= 1)`,
    ),
    check('retrieval_logs_hit_count_check', sql`${table.hitCount} >= 0`),
    check(
      'retrieval_logs_score_range_check',
      sql`${table.minScore} IS NULL OR ${table.maxScore} IS NULL OR ${table.minScore} <= ${table.maxScore}`,
    ),
    check('retrieval_logs_latency_ms_check', sql`${table.latencyMs} >= 0`),
    check(
      'retrieval_logs_rewritten_query_check',
      sql`${table.rewrittenQuery} IS NULL OR (char_length(btrim(${table.rewrittenQuery})) > 0 AND char_length(${table.rewrittenQuery}) <= 500)`,
    ),
  ],
);

/** Token and cost accounting for every model call attempt. */
export const usageEvents = pgTable(
  'usage_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    providerKey: varchar('provider_key', { length: 40 }).notNull(),
    modelName: varchar('model_name', { length: 160 }).notNull(),
    operation: varchar('operation', { length: 30 }).notNull(),
    status: varchar('status', { length: 20 }).notNull(),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    reasoningTokens: integer('reasoning_tokens').notNull().default(0),
    /** 提示词缓存命中 token；NULL 表示上游没有返回缓存计量，不能当作 0 命中。 */
    cachedTokens: integer('cached_tokens'),
    estimatedCost: numeric('estimated_cost', { precision: 12, scale: 6 })
      .notNull()
      .default(sql`0`),
    currency: varchar('currency', { length: 8 }).notNull().default('CNY'),
    latencyMs: integer('latency_ms'),
    requestId: varchar('request_id', { length: 64 }),
    createdAt: createdAtColumn(),
  },
  (table) => [
    index('usage_events_user_created_idx').on(table.userId, table.createdAt.desc()),
    index('usage_events_user_model_idx').on(table.userId, table.modelName),
    check(
      'usage_events_operation_check',
      sql`${table.operation} IN ('chat', 'embedding', 'connection_test')`,
    ),
    check('usage_events_status_check', sql`${table.status} IN ('success', 'failed')`),
    check('usage_events_prompt_tokens_check', sql`${table.promptTokens} >= 0`),
    check('usage_events_completion_tokens_check', sql`${table.completionTokens} >= 0`),
    check('usage_events_reasoning_tokens_check', sql`${table.reasoningTokens} >= 0`),
    check('usage_events_estimated_cost_check', sql`${table.estimatedCost} >= 0`),
    check(
      'usage_events_cached_tokens_check',
      sql`${table.cachedTokens} IS NULL OR ${table.cachedTokens} >= 0`,
    ),
    check(
      'usage_events_latency_ms_check',
      sql`${table.latencyMs} IS NULL OR ${table.latencyMs} >= 0`,
    ),
  ],
);
