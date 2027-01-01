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
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, nullableTimestampColumn, updatedAtColumn } from './helpers';
import { users } from './users';

/** User-owned model provider configuration with encrypted API key material. */
export const modelServices = pgTable(
  'model_services',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    providerKey: varchar('provider_key', { length: 40 }).notNull(),
    displayName: varchar('display_name', { length: 80 }).notNull(),
    /** 已废弃（迁移 0030）：端点迁至 model_service_endpoints，本列仅作默认对话端点兼容镜像。 */
    baseUrl: text('base_url').notNull(),
    apiKeyCiphertext: text('api_key_ciphertext').notNull(),
    apiKeyLast4: varchar('api_key_last4', { length: 4 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    /** 已废弃（迁移 0030）：类型改由各端点 type 表达，不再对外暴露或接受写入。 */
    interfaceType: varchar('interface_type', { length: 20 }).notNull().default('openai'),
    /** Per-request timeout in seconds; null falls back to the client default. */
    requestTimeoutSeconds: integer('request_timeout_seconds'),
    /** Whether upstream streaming responses are requested for this provider. */
    streamEnabled: boolean('stream_enabled').notNull().default(true),
    /** Extra headers merged into upstream requests (string map, validated). */
    customHeaders: jsonb('custom_headers')
      .notNull()
      .default(sql`'{}'::jsonb`),
    lastTestStatus: varchar('last_test_status', { length: 20 }).notNull().default('untested'),
    lastTestAt: nullableTimestampColumn('last_test_at'),
    lastTestError: text('last_test_error'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    index('model_services_user_created_idx').on(table.userId, table.createdAt),
    uniqueIndex('model_services_user_provider_url_unique')
      .on(table.userId, table.providerKey, table.baseUrl)
      .where(sql`${table.deletedAt} IS NULL`),
    check('model_services_status_check', sql`${table.status} IN ('active', 'disabled')`),
    check(
      'model_services_last_test_status_check',
      sql`${table.lastTestStatus} IN ('untested', 'testing', 'ok', 'failed')`,
    ),
    check(
      'model_services_provider_key_not_blank_check',
      sql`char_length(btrim(${table.providerKey})) > 0`,
    ),
    check(
      'model_services_display_name_not_blank_check',
      sql`char_length(btrim(${table.displayName})) > 0`,
    ),
    check('model_services_base_url_not_blank_check', sql`char_length(btrim(${table.baseUrl})) > 0`),
    check(
      'model_services_interface_type_check',
      sql`${table.interfaceType} IN ('openai', 'anthropic', 'custom')`,
    ),
    check(
      'model_services_request_timeout_check',
      sql`${table.requestTimeoutSeconds} IS NULL OR (${table.requestTimeoutSeconds} BETWEEN 1 AND 600)`,
    ),
  ],
);

/** One endpoint belonging to a model service; each service has at most one per type. */
export const modelServiceEndpoints = pgTable(
  'model_service_endpoints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => modelServices.id, { onDelete: 'cascade' }),
    /** Wire protocol / capability kind: openai-chat | openai-responses | anthropic | gemini | image-gen | image-edit. */
    type: varchar('type', { length: 20 }).notNull(),
    baseUrl: text('base_url').notNull(),
    /** Preferred chat endpoint of the service (only chat-capable types may set it). */
    isDefaultChat: boolean('is_default_chat').notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    uniqueIndex('model_service_endpoints_service_type_unique').on(table.serviceId, table.type),
    uniqueIndex('model_service_endpoints_default_chat_unique')
      .on(table.serviceId)
      .where(sql`${table.isDefaultChat} = true`),
    index('model_service_endpoints_service_created_idx').on(
      table.serviceId,
      table.createdAt,
      table.id,
    ),
    check(
      'model_service_endpoints_type_check',
      sql`${table.type} IN ('openai-chat', 'openai-responses', 'anthropic', 'gemini', 'image-gen', 'image-edit')`,
    ),
    check(
      'model_service_endpoints_base_url_not_blank_check',
      sql`char_length(btrim(${table.baseUrl})) > 0`,
    ),
    check(
      'model_service_endpoints_default_chat_type_check',
      sql`${table.isDefaultChat} = false OR ${table.type} IN ('openai-chat', 'openai-responses', 'anthropic', 'gemini')`,
    ),
  ],
);

/** One masked API key belonging to a model service; at most one is the active primary key. */
export const modelServiceKeys = pgTable(
  'model_service_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => modelServices.id, { onDelete: 'cascade' }),
    apiKeyCiphertext: text('api_key_ciphertext').notNull(),
    apiKeyLast4: varchar('api_key_last4', { length: 4 }).notNull(),
    /** Optional human-readable label (trimmed, 1–64 chars after trim; null when unset). */
    label: varchar('label', { length: 64 }),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index('model_service_keys_service_idx').on(table.serviceId, table.createdAt, table.id),
    check(
      'model_service_keys_label_length_check',
      sql`${table.label} IS NULL OR char_length(btrim(${table.label})) BETWEEN 1 AND 64`,
    ),
  ],
);

/** User-owned model entry attached to exactly one model service. */
export const models = pgTable(
  'models',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => modelServices.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 160 }).notNull(),
    modelType: varchar('model_type', { length: 20 }).notNull(),
    /** Display group shown as a collapsible card in the model workspace. */
    modelGroup: varchar('model_group', { length: 60 }).notNull().default(''),
    /** Optional human-friendly name; empty falls back to name. */
    displayName: varchar('display_name', { length: 160 }).notNull().default(''),
    /** Multi-select capability kinds (text/image/embedding/audio/video/rerank/speech/transcription). */
    modelKinds: jsonb('model_kinds')
      .notNull()
      .default(sql`'[]'::jsonb`),
    contextWindow: integer('context_window'),
    maxOutputTokens: integer('max_output_tokens'),
    /**
     * Embedding vector dimension configured for this model. NULL keeps the
     * legacy 2048-dimension default (or triggers auto-probe when the provider
     * is marked as not supporting the `dimensions` request field).
     */
    embeddingDimension: integer('embedding_dimension'),
    /** Whether the upstream embedding endpoint accepts the `dimensions` field. */
    embeddingDimensionsSupported: boolean('embedding_dimensions_supported'),
    capabilitiesJson: jsonb('capabilities_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    enabled: boolean('enabled').notNull().default(true),
    /** Operator-supplied input price in CNY per 1M tokens; 0 means "price unknown". */
    inputPricePerMillion: numeric('input_price_per_million', { precision: 12, scale: 6 })
      .notNull()
      .default(sql`0`),
    /** Operator-supplied output price in CNY per 1M tokens; 0 means "price unknown". */
    outputPricePerMillion: numeric('output_price_per_million', { precision: 12, scale: 6 })
      .notNull()
      .default(sql`0`),
    /**
     * 是否已由操作者确认过单价。真值为「已定价」，此时 0 代表免费额度而不是「没填」，
     * 用量页据此决定要不要提示「未配置单价」。
     */
    priceConfigured: boolean('price_configured').notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    uniqueIndex('models_service_name_unique')
      .on(table.serviceId, table.name)
      .where(sql`${table.deletedAt} IS NULL`),
    index('models_user_service_idx').on(table.userId, table.serviceId),
    check(
      'models_model_type_check',
      sql`${table.modelType} IN ('chat', 'embedding', 'image', 'rerank', 'audio', 'video', 'speech', 'transcription')`,
    ),
    check(
      'models_embedding_dimension_check',
      sql`${table.embeddingDimension} IS NULL OR (${table.embeddingDimension} BETWEEN 1 AND 16000)`,
    ),
    check('models_name_not_blank_check', sql`char_length(btrim(${table.name})) > 0`),
    check(
      'models_input_price_per_million_check',
      sql`${table.inputPricePerMillion} >= 0 AND ${table.inputPricePerMillion} <= 1000000`,
    ),
    check(
      'models_output_price_per_million_check',
      sql`${table.outputPricePerMillion} >= 0 AND ${table.outputPricePerMillion} <= 1000000`,
    ),
    check(
      'models_context_window_check',
      sql`${table.contextWindow} IS NULL OR (${table.contextWindow} BETWEEN 1 AND 100000000)`,
    ),
    check(
      'models_max_output_tokens_check',
      sql`${table.maxOutputTokens} IS NULL OR (${table.maxOutputTokens} BETWEEN 1 AND 100000000)`,
    ),
  ],
);
