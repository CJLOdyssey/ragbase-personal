import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  integer,
  pgTable,
  text,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { updatedAtColumn } from './helpers';
import { models } from './models';
import { users } from './users';

/**
 * Per-user application-level retrieval configuration (11 FastGPT-aligned fields).
 * Missing rows fall back to server `config.rag` defaults in the settings service.
 */
export const userRetrievalSettings = pgTable(
  'user_retrieval_settings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'restrict' }),
    searchMode: varchar('search_mode', { length: 20 }).notNull().default('mixed'),
    embeddingWeight: doublePrecision('embedding_weight').notNull().default(0.65),
    usingRerank: boolean('using_rerank').notNull().default(false),
    rerankModelId: uuid('rerank_model_id').references(() => models.id, { onDelete: 'set null' }),
    rerankWeight: doublePrecision('rerank_weight').notNull().default(1),
    rerankCandidateNum: integer('rerank_candidate_num').notNull().default(20),
    similarity: doublePrecision('similarity').notNull().default(0.35),
    limitTokens: integer('limit_tokens').notNull().default(5000),
    usingExtensionQuery: boolean('using_extension_query').notNull().default(true),
    extensionModelId: uuid('extension_model_id').references(() => models.id, {
      onDelete: 'set null',
    }),
    extensionBg: text('extension_bg').notNull().default(''),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    check(
      'user_retrieval_settings_search_mode_check',
      sql`${table.searchMode} IN ('local', 'embedding', 'mixed')`,
    ),
    check(
      'user_retrieval_settings_embedding_weight_check',
      sql`${table.embeddingWeight} BETWEEN 0.1 AND 0.9`,
    ),
    check(
      'user_retrieval_settings_rerank_weight_check',
      sql`${table.rerankWeight} BETWEEN 0.1 AND 1`,
    ),
    check(
      'user_retrieval_settings_rerank_candidate_num_check',
      sql`${table.rerankCandidateNum} BETWEEN 10 AND 100`,
    ),
    check('user_retrieval_settings_similarity_check', sql`${table.similarity} BETWEEN 0 AND 1`),
    check(
      'user_retrieval_settings_limit_tokens_check',
      sql`${table.limitTokens} BETWEEN 100 AND 20000`,
    ),
    check(
      'user_retrieval_settings_extension_bg_length_check',
      sql`char_length(${table.extensionBg}) <= 2000`,
    ),
  ],
);
