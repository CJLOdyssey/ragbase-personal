import { sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  bigint,
  boolean,
  check,
  customType,
  halfvec,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { createdAtColumn, nullableTimestampColumn, updatedAtColumn } from './helpers';
import { models } from './models';
import { users } from './users';

/** User-owned knowledge base; names are unique case-insensitively among active rows. */
export const knowledgeBases = pgTable(
  'knowledge_bases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 80 }).notNull(),
    description: text('description'),
    embeddingModelId: uuid('embedding_model_id').references(() => models.id, {
      onDelete: 'set null',
    }),
    kbType: varchar('kb_type', { length: 20 }).notNull().default('dataset'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    settingsJson: jsonb('settings_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    uniqueIndex('knowledge_bases_user_name_unique')
      .on(table.userId, sql`lower(${table.name})`)
      .where(sql`${table.deletedAt} IS NULL`),
    index('knowledge_bases_user_updated_at_idx').on(table.userId, table.updatedAt.desc()),
    check('knowledge_bases_kb_type_check', sql`${table.kbType} IN ('dataset', 'website', 'api')`),
    check(
      'knowledge_bases_status_check',
      sql`${table.status} IN ('active', 'deleting', 'deleted')`,
    ),
    check(
      'knowledge_bases_name_length_check',
      sql`char_length(btrim(${table.name})) BETWEEN 1 AND 80`,
    ),
  ],
);

/** Folder hierarchy inside one knowledge base. */
export const collections = pgTable(
  'collections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kbId: uuid('kb_id')
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id').references((): AnyPgColumn => collections.id, {
      onDelete: 'cascade',
    }),
    name: varchar('name', { length: 120 }).notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    uniqueIndex('collections_kb_parent_name_unique')
      .on(table.kbId, table.parentId, sql`lower(${table.name})`)
      .where(sql`${table.parentId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
    uniqueIndex('collections_kb_root_name_unique')
      .on(table.kbId, sql`lower(${table.name})`)
      .where(sql`${table.parentId} IS NULL AND ${table.deletedAt} IS NULL`),
    index('collections_user_kb_idx').on(table.userId, table.kbId),
    check(
      'collections_name_length_check',
      sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`,
    ),
  ],
);

/** Imported or created document metadata owned by one user and one knowledge base. */
export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kbId: uuid('kb_id')
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: 'cascade' }),
    collectionId: uuid('collection_id').references(() => collections.id, {
      onDelete: 'set null',
    }),
    name: varchar('name', { length: 255 }).notNull(),
    docType: varchar('doc_type', { length: 20 }).notNull().default('document'),
    format: varchar('format', { length: 20 }).notNull(),
    mimeType: varchar('mime_type', { length: 120 }),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
    source: varchar('source', { length: 20 }).notNull(),
    sourceRef: text('source_ref'),
    ossKey: text('oss_key'),
    contentHash: varchar('content_hash', { length: 64 }),
    rawText: text('raw_text'),
    parseConfigJson: jsonb('parse_config_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    errorCode: varchar('error_code', { length: 64 }),
    errorMessage: text('error_message'),
    chunkCount: integer('chunk_count').notNull().default(0),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isDisabled: boolean('is_disabled').notNull().default(false),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    index('documents_kb_status_idx').on(table.kbId, table.status),
    index('documents_user_updated_at_idx').on(table.userId, table.updatedAt.desc()),
    index('documents_kb_content_hash_idx').on(table.kbId, table.contentHash),
    index('documents_kb_lower_name_idx').on(table.kbId, sql`lower(${table.name})`),
    check(
      'documents_doc_type_check',
      sql`${table.docType} IN ('document', 'website', 'image', 'virtual')`,
    ),
    check('documents_source_check', sql`${table.source} IN ('upload', 'url', 'custom_text')`),
    check(
      'documents_status_check',
      sql`${table.status} IN ('pending', 'processing', 'indexed', 'failed')`,
    ),
    check('documents_size_bytes_check', sql`${table.sizeBytes} >= 0`),
    check('documents_chunk_count_check', sql`${table.chunkCount} >= 0`),
    check('documents_name_not_blank_check', sql`char_length(btrim(${table.name})) > 0`),
    check('documents_format_not_blank_check', sql`char_length(btrim(${table.format})) > 0`),
  ],
);

/**
 * Variable-dimension pgvector column (`vector` without a fixed typmod). Used by
 * embedding models whose output dimension differs from the indexed 2048-dim
 * halfvec column; retrieval filters by `embedding_dimension` before comparing.
 */
const flexibleVector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector';
  },
  toDriver(value: number[]): string {
    return JSON.stringify(value);
  },
  fromDriver(value: string): number[] {
    const inner = value.slice(1, -1);
    return inner.length > 0 ? inner.split(',').map(Number) : [];
  },
});

/**
 * Searchable chunk. The primary `embedding` column stays `halfvec(2048)` for
 * the HNSW index and legacy models; embeddings of other dimensions are stored
 * in `embedding_flex` together with their `embedding_dimension`.
 */
export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    kbId: uuid('kb_id').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    text: text('text').notNull(),
    tokenCount: integer('token_count'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    metadataJson: jsonb('metadata_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    enabled: boolean('enabled').notNull().default(true),
    contentHash: varchar('content_hash', { length: 64 }).notNull(),
    embedding: halfvec('embedding', { dimensions: 2048 }),
    /** Actual output dimension of the active embedding; 2048 for legacy rows. */
    embeddingDimension: integer('embedding_dimension'),
    /** Full-precision vector storage for dimensions other than 2048. */
    embeddingFlex: flexibleVector('embedding_flex'),
    indexStatus: varchar('index_status', { length: 20 }).notNull().default('pending'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    uniqueIndex('chunks_document_chunk_unique')
      .on(table.documentId, table.chunkIndex)
      .where(sql`${table.deletedAt} IS NULL`),
    index('chunks_kb_enabled_idx').on(table.kbId, table.enabled),
    index('chunks_user_kb_idx').on(table.userId, table.kbId),
    index('chunks_embedding_hnsw_idx').using('hnsw', table.embedding.op('halfvec_cosine_ops')),
    index('chunks_flex_dimension_idx')
      .on(table.kbId, table.embeddingDimension)
      .where(sql`${table.embeddingFlex} IS NOT NULL`),
    check(
      'chunks_embedding_dimension_check',
      sql`${table.embeddingDimension} IS NULL OR (${table.embeddingDimension} BETWEEN 1 AND 16000)`,
    ),
    index('chunks_text_fts_idx').using('gin', sql`to_tsvector('simple', ${table.text})`),
    // 中文按 bigram 做子串检索，必须走 trgm 索引，否则每次提问都是全表扫描。
    index('chunks_text_trgm_idx').using('gin', sql`${table.text} gin_trgm_ops`),
    check('chunks_chunk_index_check', sql`${table.chunkIndex} >= 0`),
    check('chunks_token_count_check', sql`${table.tokenCount} IS NULL OR ${table.tokenCount} >= 0`),
    check(
      'chunks_index_status_check',
      sql`${table.indexStatus} IN ('pending', 'indexed', 'stale', 'failed')`,
    ),
    check('chunks_content_hash_not_blank_check', sql`char_length(${table.contentHash}) = 64`),
  ],
);

/**
 * 文档级索引版本快照。
 *
 * 每次导入/重建/分块重建提交后追加一个版本，chunks_json 保存当时的
 * chunk_index/text/metadata/content_hash 与 halfvec 文本表示；回滚到旧版本
 * 会以快照重建当前 chunks 并追加一条 restored_from 记录，保证检索结果可复现。
 */
export const indexVersions = pgTable(
  'index_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    kbId: uuid('kb_id').notNull(),
    versionNo: integer('version_no').notNull(),
    restoredFromVersion: integer('restored_from_version'),
    chunkCount: integer('chunk_count').notNull().default(0),
    parseConfigJson: jsonb('parse_config_json')
      .notNull()
      .default(sql`'{}'::jsonb`),
    chunksJson: jsonb('chunks_json')
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: createdAtColumn(),
  },
  (table) => [
    uniqueIndex('index_versions_document_version_unique').on(table.documentId, table.versionNo),
    index('index_versions_user_document_idx').on(
      table.userId,
      table.documentId,
      table.versionNo.desc(),
    ),
    check('index_versions_version_no_check', sql`${table.versionNo} >= 1`),
    check(
      'index_versions_restored_from_version_check',
      sql`${table.restoredFromVersion} IS NULL OR ${table.restoredFromVersion} >= 1`,
    ),
    check('index_versions_chunk_count_check', sql`${table.chunkCount} >= 0`),
  ],
);

/** Asynchronous ingestion and rebuild job tracking. */
export const importJobs = pgTable(
  'import_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kbId: uuid('kb_id').notNull(),
    documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
    sourceType: varchar('source_type', { length: 20 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    stage: varchar('stage', { length: 20 }).notNull().default('upload'),
    progress: smallint('progress').notNull().default(0),
    retryCount: smallint('retry_count').notNull().default(0),
    errorCode: varchar('error_code', { length: 64 }),
    errorMessage: text('error_message'),
    startedAt: nullableTimestampColumn('started_at'),
    finishedAt: nullableTimestampColumn('finished_at'),
    reindexSnapshotJson: jsonb('reindex_snapshot_json'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    deletedAt: nullableTimestampColumn('deleted_at'),
  },
  (table) => [
    index('import_jobs_user_kb_created_idx').on(table.userId, table.kbId, table.createdAt.desc()),
    index('import_jobs_user_status_idx').on(table.userId, table.status),
    check(
      'import_jobs_source_type_check',
      sql`${table.sourceType} IN ('upload', 'url', 'custom_text', 'reindex')`,
    ),
    check(
      'import_jobs_status_check',
      sql`${table.status} IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')`,
    ),
    check(
      'import_jobs_stage_check',
      sql`${table.stage} IN ('upload', 'parse', 'clean', 'chunk', 'embed', 'index')`,
    ),
    check('import_jobs_progress_check', sql`${table.progress} BETWEEN 0 AND 100`),
    check('import_jobs_retry_count_check', sql`${table.retryCount} BETWEEN 0 AND 2`),
  ],
);
