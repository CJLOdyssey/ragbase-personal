import 'server-only';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { chunks, documents, importJobs, knowledgeBases } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { getServerConfig } from '@/lib/config/server';
import { isValidEmbeddingVector, toStoredEmbedding } from '@/lib/model/embedding_dimension';
import { ModelGateway } from '@/lib/model/gateway';
import { assertKbEmbeddingConfigured, resolveKbEmbeddingModel } from '@/lib/model/kb_models';
import { buildLikeContainsPattern } from '@/lib/knowledge/validation';
import type { PaginationDto } from '@/lib/knowledge/validation';
import { MAX_CHUNK_INDEXES_PER_CHUNK, MAX_CHUNK_LIST_SIZE } from '@/lib/shared/chunk_limits';
import { normalizeImportParams } from '@/lib/shared/import_params';
import { hashChunkText } from './chunking';
import { isSupplementalIndexMetadata, supplementalIndexSourceChunk } from './chunk_layers';
import { buildChunkIndexText } from './chunk_pipeline';
import type { ValidatedUploadFile } from './file_validation';
import { enqueueQueuedImportJobs } from './queue';
import type { ChunkRebuildSnapshot } from './reindex';
import { buildUserDocumentObjectKey, createPrivateObjectStorage } from './storage';
import type {
  ChunkDto,
  ChunkIndexStatus,
  ChunkListQuery,
  CreateChunkIndexInput,
  CreateChunkInput,
  UpdateChunkIndexInput,
  UpdateChunkPatch,
} from './validation';

type ChunkRow = typeof chunks.$inferSelect;
type ChunkTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface ChunkListResult {
  /** 主数据分块（不含 metadata.auto_index_kind 补充索引行）。 */
  items: ChunkDto[];
  /** 当前页主数据对应的补充索引行（只读，按来源分块聚合展示）。 */
  indexes: ChunkDto[];
  /** 本资料全部补充索引行数（不含主数据），用于「数据 N 组 / 索引 M 组」计数。 */
  index_total: number;
  /** 当前筛选条件下主数据分块的真实总数（无搜索时等于资料主数据分块数，超限时仍返回真实总数）。 */
  total: number;
  /** true 表示 total 超过 MAX_CHUNK_LIST_SIZE，仅前 MAX_CHUNK_LIST_SIZE 条可翻页访问，需搜索缩小范围。 */
  truncated: boolean;
  pagination: PaginationDto;
}

/** 与检索侧补充索引过滤保持一致：kind ∈ {question,summary,custom} 且来源分块序号为纯数字。 */
const autoIndexAliasCondition = sql`(
  COALESCE(${chunks.metadataJson}->>'auto_index_kind', '') IN ('question', 'summary', 'custom')
  AND COALESCE(${chunks.metadataJson}->>'auto_index_source_chunk', '') ~ '^[0-9]+$'
)`;

function chunkNotFound(): AppError {
  return new AppError({
    code: 'CHUNK_NOT_FOUND',
    message: '分块不存在或已被删除',
    status: 404,
  });
}

function documentNotFound(): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_FOUND',
    message: '资料不存在或已被删除',
    status: 404,
  });
}

function documentNotReady(): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_READY',
    message: '资料尚未成功索引或正在处理中，当前操作不可执行',
    status: 409,
  });
}

export function toChunkDto(row: ChunkRow): ChunkDto {
  return {
    id: row.id,
    document_id: row.documentId,
    chunk_index: row.chunkIndex,
    text: row.text,
    token_count: row.tokenCount ?? null,
    enabled: row.enabled,
    tags: Array.isArray(row.tags) ? row.tags : [],
    metadata:
      row.metadataJson && typeof row.metadataJson === 'object' && !Array.isArray(row.metadataJson)
        ? (row.metadataJson as Record<string, unknown>)
        : {},
    index_status: row.indexStatus as ChunkIndexStatus,
  };
}

async function assertOwnedActiveDocument(
  db: Database | ChunkTx,
  userId: string,
  documentId: string,
): Promise<void> {
  const [row] = await db
    .select({ id: documents.id })
    .from(documents)
    .innerJoin(
      knowledgeBases,
      and(
        eq(knowledgeBases.id, documents.kbId),
        eq(knowledgeBases.userId, documents.userId),
        eq(knowledgeBases.status, 'active'),
        isNull(knowledgeBases.deletedAt),
      ),
    )
    .where(
      and(eq(documents.id, documentId), eq(documents.userId, userId), isNull(documents.deletedAt)),
    )
    .limit(1);
  if (!row) {
    throw documentNotFound();
  }
}

/** Lists non-deleted chunks of one accessible document ordered by chunk_index. */
export async function listDocumentChunks(
  userId: string,
  documentId: string,
  query: ChunkListQuery,
  options: { maxChunks?: number } = {},
): Promise<ChunkListResult> {
  const maxChunks = Math.max(1, Math.floor(options.maxChunks ?? MAX_CHUNK_LIST_SIZE));
  const db = getDb();
  await assertOwnedActiveDocument(db, userId, documentId);
  const where = and(
    eq(chunks.userId, userId),
    eq(chunks.documentId, documentId),
    isNull(chunks.deletedAt),
  );
  const searchPattern = query.q ? buildLikeContainsPattern(query.q) : null;
  const searchFilter = searchPattern
    ? sql`(${chunks.text} ILIKE ${searchPattern} ESCAPE '!' OR CAST(${chunks.id} AS text) ILIKE ${searchPattern} ESCAPE '!')`
    : undefined;
  const mainWhere = and(where, sql`NOT ${autoIndexAliasCondition}`, searchFilter);
  const [totalRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(chunks)
    .where(mainWhere);
  const total = Number(totalRow?.total ?? 0);
  const truncated = total > maxChunks;

  // `focus_chunk_id` 让深链（搜索结果定位分块）在服务端分页下仍能回到目标分块所在页；
  // 未命中当前筛选结果或超出可翻页窗口（默认前 MAX_CHUNK_LIST_SIZE 条）时退回请求页码（缺省 1）。
  let effectivePage = query.page;
  if (query.focus_chunk_id) {
    const [focusRow] = await db
      .select({ id: chunks.id, chunkIndex: chunks.chunkIndex })
      .from(chunks)
      .where(and(mainWhere, eq(chunks.id, query.focus_chunk_id)))
      .limit(1);
    if (focusRow) {
      const [rankRow] = await db
        .select({ rank: sql<number>`count(*)::int` })
        .from(chunks)
        .where(
          and(
            mainWhere,
            sql`(${chunks.chunkIndex} < ${focusRow.chunkIndex} OR (${chunks.chunkIndex} = ${focusRow.chunkIndex} AND ${chunks.id} < ${focusRow.id}))`,
          ),
        );
      const rank = Number(rankRow?.rank ?? 0);
      if (rank < maxChunks) {
        effectivePage = Math.floor(rank / query.page_size) + 1;
      }
    }
  }

  const offset = (effectivePage - 1) * query.page_size;
  let rows: ChunkRow[] = [];
  if (offset < maxChunks) {
    const limit = Math.min(query.page_size, maxChunks - offset);
    rows = await db
      .select()
      .from(chunks)
      .where(mainWhere)
      .orderBy(asc(chunks.chunkIndex), asc(chunks.id))
      .limit(limit)
      .offset(offset);
  }
  const [aliasTotalRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(chunks)
    .where(and(where, autoIndexAliasCondition));
  const indexTotal = Number(aliasTotalRow?.total ?? 0);
  let indexRows: ChunkRow[] = [];
  if (rows.length > 0) {
    const sourceIndexes = rows.map((row) => row.chunkIndex);
    indexRows = await db
      .select()
      .from(chunks)
      .where(
        and(
          where,
          autoIndexAliasCondition,
          sql`(${chunks.metadataJson}->>'auto_index_source_chunk')::int IN (${sql.join(
            sourceIndexes.map((value) => sql`${value}`),
            sql`, `,
          )})`,
        ),
      )
      .orderBy(asc(chunks.chunkIndex), asc(chunks.id));
  }
  const visibleTotal = Math.min(total, maxChunks);
  return {
    items: rows.map(toChunkDto),
    indexes: indexRows.map(toChunkDto),
    index_total: indexTotal,
    total,
    truncated,
    pagination: {
      page: effectivePage,
      page_size: query.page_size,
      total,
      has_more: offset + rows.length < visibleTotal,
    },
  };
}

/**
 * Updates editable chunk fields. Changing text immediately recalculates the
 * content fingerprint, clears the vector and marks the chunk stale, then queues
 * a real background embedding job in the same transaction. Metadata-only edits
 * (enabled/tags) never trigger embedding.
 */
export async function updateChunk(
  input: { requestId: string; userId: string; chunkId: string },
  patch: UpdateChunkPatch,
): Promise<ChunkDto> {
  const persisted = await getDb().transaction(async (tx) => {
    const [located] = await tx
      .select({ id: chunks.id, documentId: chunks.documentId })
      .from(chunks)
      .where(
        and(
          eq(chunks.id, input.chunkId),
          eq(chunks.userId, input.userId),
          isNull(chunks.deletedAt),
        ),
      )
      .limit(1);
    if (!located) {
      throw chunkNotFound();
    }
    // Lock the document before the chunk so edits serialize consistently with
    // document reindex commit/rollback transactions (doc -> chunks order).
    const [doc] = await tx
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.id, located.documentId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!doc) {
      throw chunkNotFound();
    }
    const [kb] = await tx
      .select({ id: knowledgeBases.id, embeddingModelId: knowledgeBases.embeddingModelId })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.id, doc.kbId),
          eq(knowledgeBases.userId, input.userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      )
      .limit(1)
      .for('share');
    if (!kb) {
      throw chunkNotFound();
    }
    assertKbEmbeddingConfigured({
      id: kb.id,
      embeddingModelId: kb.embeddingModelId,
      settingsJson: null,
    });
    if (doc.status !== 'indexed') {
      throw documentNotReady();
    }
    const [existing] = await tx
      .select()
      .from(chunks)
      .where(
        and(
          eq(chunks.id, input.chunkId),
          eq(chunks.userId, input.userId),
          eq(chunks.documentId, doc.id),
          isNull(chunks.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!existing) {
      throw chunkNotFound();
    }
    if (isSupplementalIndexMetadata(existing.metadataJson)) {
      throw new AppError({
        code: 'CHUNK_READONLY',
        message: '补充索引为只读内容，不支持编辑',
        status: 409,
      });
    }

    const textChanged = patch.text !== undefined && patch.text !== existing.text;
    const nextHash = textChanged && patch.text !== undefined ? hashChunkText(patch.text) : null;
    const updates: Partial<typeof chunks.$inferInsert> = {};
    if (patch.text !== undefined) {
      updates.text = patch.text;
    }
    if (textChanged && nextHash) {
      updates.contentHash = nextHash;
      updates.embedding = null;
      updates.embeddingFlex = null;
      updates.embeddingDimension = null;
      updates.indexStatus = 'stale';
    }
    if (patch.enabled !== undefined) {
      updates.enabled = patch.enabled;
    }
    if (patch.tags !== undefined) {
      updates.tags = patch.tags;
    }

    const [updated] = await tx
      .update(chunks)
      .set(updates)
      .where(
        and(eq(chunks.id, existing.id), eq(chunks.userId, input.userId), isNull(chunks.deletedAt)),
      )
      .returning();
    if (!updated) {
      throw chunkNotFound();
    }

    let jobId: string | null = null;
    if (textChanged && nextHash) {
      const snapshot: ChunkRebuildSnapshot = {
        mode: 'chunk',
        chunk_id: updated.id,
        content_hash: nextHash,
      };
      const [job] = await tx
        .insert(importJobs)
        .values({
          userId: input.userId,
          kbId: doc.kbId,
          documentId: doc.id,
          sourceType: 'reindex',
          status: 'queued',
          stage: 'embed',
          progress: 0,
          retryCount: 0,
          reindexSnapshotJson: snapshot,
        })
        .returning({ id: importJobs.id });
      if (!job) {
        throw new Error('Chunk rebuild job insert returned no row');
      }
      jobId = job.id;
    }
    return {
      chunk: toChunkDto(updated),
      textChanged,
      jobId,
      previousStatus: existing.indexStatus,
    };
  });

  if (persisted.jobId) {
    await enqueueQueuedImportJobs([persisted.jobId], input.requestId);
  }
  getLogger().info({
    event: persisted.textChanged ? 'chunk.edit_queued_rebuild' : 'chunk.edit',
    msg: persisted.textChanged
      ? 'chunk text updated and background rebuild queued'
      : 'chunk metadata updated without rebuild',
    request_id: input.requestId,
    actor_user_id: input.userId,
    chunk_id: persisted.chunk.id,
    document_id: persisted.chunk.document_id,
    changed_fields: Object.keys(patch),
    previous_index_status: persisted.previousStatus,
    index_status: persisted.chunk.index_status,
    job_id: persisted.jobId,
  });
  return persisted.chunk;
}

type DocumentRow = typeof documents.$inferSelect;

interface ChunkWriteKb {
  id: string;
  embeddingModelId: string | null;
  settingsJson: unknown;
}

interface ChunkWriteContext {
  doc: DocumentRow;
  kb: ChunkWriteKb;
}

export interface ChunkCreateResult {
  items: ChunkDto[];
  indexes: ChunkDto[];
  chunk_count: number;
}

function settingsRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? ({ ...(value as Record<string, unknown>) } as Record<string, unknown>)
    : {};
}

function indexPrefixTitleOf(doc: DocumentRow): boolean {
  return normalizeImportParams(doc.parseConfigJson).index_prefix_title;
}

function chunkIndexLimitError(): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: `每个分块最多 ${MAX_CHUNK_INDEXES_PER_CHUNK} 个自定义索引`,
    status: 400,
    details: { issues: [{ field: 'indexes', message: '索引数量已达上限' }] },
  });
}

async function loadOwnedDocumentContext(
  db: Database | ChunkTx,
  userId: string,
  documentId: string,
  lock: boolean,
): Promise<ChunkWriteContext> {
  const docQuery = db
    .select()
    .from(documents)
    .where(
      and(eq(documents.id, documentId), eq(documents.userId, userId), isNull(documents.deletedAt)),
    )
    .limit(1);
  const [doc] = lock ? await docQuery.for('update') : await docQuery;
  if (!doc) {
    throw documentNotFound();
  }
  const kbQuery = db
    .select({
      id: knowledgeBases.id,
      embeddingModelId: knowledgeBases.embeddingModelId,
      settingsJson: knowledgeBases.settingsJson,
    })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.id, doc.kbId),
        eq(knowledgeBases.userId, userId),
        eq(knowledgeBases.status, 'active'),
        isNull(knowledgeBases.deletedAt),
      ),
    )
    .limit(1);
  const [kb] = lock ? await kbQuery.for('share') : await kbQuery;
  if (!kb) {
    throw documentNotFound();
  }
  return { doc, kb };
}

async function embedPreparedTexts(
  userId: string,
  kb: ChunkWriteKb,
  texts: string[],
): Promise<Array<ReturnType<typeof toStoredEmbedding>>> {
  const settings = settingsRecord(kb.settingsJson);
  assertKbEmbeddingConfigured({
    id: kb.id,
    embeddingModelId: kb.embeddingModelId,
    settingsJson: settings,
  });
  const embeddingModel = await resolveKbEmbeddingModel(userId, {
    id: kb.id,
    embeddingModelId: kb.embeddingModelId,
    settingsJson: settings,
  });
  const vectors = await ModelGateway.embedTextsWithModel(userId, embeddingModel, texts);
  if (vectors.length !== texts.length) {
    throw new Error('Embedding count mismatch');
  }
  return vectors.map((vector) => {
    if (!isValidEmbeddingVector(vector)) {
      throw new AppError({
        code: 'MODEL_CONFIG_INVALID',
        message: 'Embedding 响应维度或数值不合法',
        status: 400,
        details: { retryable: false },
      });
    }
    return toStoredEmbedding(vector);
  });
}

async function nextMainChunkIndex(tx: ChunkTx, documentId: string): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number>`COALESCE(MAX(${chunks.chunkIndex}), -1)::int` })
    .from(chunks)
    .where(
      and(
        eq(chunks.documentId, documentId),
        isNull(chunks.deletedAt),
        sql`NOT ${autoIndexAliasCondition}`,
      ),
    );
  return Number(row?.max ?? -1) + 1;
}

async function nextSupplementalChunkIndex(tx: ChunkTx, documentId: string): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number>`COALESCE(MAX(${chunks.chunkIndex}), 0)::int` })
    .from(chunks)
    .where(and(eq(chunks.documentId, documentId), isNull(chunks.deletedAt)));
  const max = Number(row?.max ?? 0);
  return max >= 100000 ? max + 1 : 100001;
}

async function countSourceIndexes(
  db: Database | ChunkTx,
  userId: string,
  documentId: string,
  sourceChunkIndex: number,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(chunks)
    .where(
      and(
        eq(chunks.userId, userId),
        eq(chunks.documentId, documentId),
        isNull(chunks.deletedAt),
        autoIndexAliasCondition,
        sql`(${chunks.metadataJson}->>'auto_index_source_chunk')::int = ${sourceChunkIndex}`,
      ),
    );
  return Number(row?.total ?? 0);
}

async function recountDocumentChunks(
  tx: ChunkTx,
  userId: string,
  documentId: string,
  now: Date,
): Promise<number> {
  const [row] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(chunks)
    .where(
      and(
        eq(chunks.userId, userId),
        eq(chunks.documentId, documentId),
        isNull(chunks.deletedAt),
        sql`NOT ${autoIndexAliasCondition}`,
      ),
    );
  const total = Number(row?.total ?? 0);
  await tx
    .update(documents)
    .set({ chunkCount: total, updatedAt: now })
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)));
  return total;
}

async function insertSupplementalIndexRow(
  tx: ChunkTx,
  input: {
    userId: string;
    doc: DocumentRow;
    source: ChunkRow;
    type: string;
    text: string;
    chunkIndex: number;
    stored: ReturnType<typeof toStoredEmbedding>;
  },
): Promise<ChunkRow> {
  const [row] = await tx
    .insert(chunks)
    .values({
      userId: input.userId,
      documentId: input.doc.id,
      kbId: input.doc.kbId,
      chunkIndex: input.chunkIndex,
      text: input.text,
      tokenCount: null,
      tags: input.source.tags ?? [],
      metadataJson: {
        ...metadataRecord(input.source.metadataJson),
        auto_index_kind: input.type,
        auto_index_source_chunk: input.source.chunkIndex,
      },
      enabled: true,
      contentHash: hashChunkText(`${input.type}\u0000${input.text}`),
      embedding: input.stored.embedding,
      embeddingFlex: input.stored.embeddingFlex,
      embeddingDimension: input.stored.embeddingDimension,
      indexStatus: 'indexed',
    })
    .returning();
  if (!row) {
    throw new Error('Chunk index insert returned no row');
  }
  return row;
}

/** Creates one manual data chunk with optional custom indexes (FastGPT pushData 口径). */
export async function createChunk(
  input: { userId: string; documentId: string },
  body: CreateChunkInput,
): Promise<ChunkCreateResult> {
  const db = getDb();
  const ctx = await loadOwnedDocumentContext(db, input.userId, input.documentId, false);
  if (ctx.doc.status !== 'indexed') {
    throw documentNotReady();
  }
  const drafts = body.indexes.filter((item) => item.text.trim().length > 0);
  const preparedIndexTexts = drafts.map((item) => item.text);
  const stored = await embedPreparedTexts(input.userId, ctx.kb, [
    buildChunkIndexText(body.text, ctx.doc.name, indexPrefixTitleOf(ctx.doc)),
    ...preparedIndexTexts,
  ]);
  const mainStored = stored[0];
  if (!mainStored) {
    throw new Error('Embedding count mismatch');
  }
  return getDb().transaction(async (tx) => {
    const locked = await loadOwnedDocumentContext(tx, input.userId, input.documentId, true);
    if (locked.doc.status !== 'indexed') {
      throw documentNotReady();
    }
    const now = new Date();
    const chunkIndex = await nextMainChunkIndex(tx, locked.doc.id);
    const [created] = await tx
      .insert(chunks)
      .values({
        userId: input.userId,
        documentId: locked.doc.id,
        kbId: locked.doc.kbId,
        chunkIndex,
        text: body.text,
        tokenCount: null,
        tags: locked.doc.tags ?? [],
        metadataJson: {},
        enabled: true,
        contentHash: hashChunkText(body.text),
        embedding: mainStored.embedding,
        embeddingFlex: mainStored.embeddingFlex,
        embeddingDimension: mainStored.embeddingDimension,
        indexStatus: 'indexed',
      })
      .returning();
    if (!created) {
      throw new Error('Chunk insert returned no row');
    }
    const indexRows: ChunkRow[] = [];
    let nextIndex = await nextSupplementalChunkIndex(tx, locked.doc.id);
    for (let i = 0; i < drafts.length; i += 1) {
      const draft = drafts[i];
      const vector = stored[i + 1];
      if (!draft || !vector) continue;
      indexRows.push(
        await insertSupplementalIndexRow(tx, {
          userId: input.userId,
          doc: locked.doc,
          source: created,
          type: draft.type,
          text: draft.text,
          chunkIndex: nextIndex,
          stored: vector,
        }),
      );
      nextIndex += 1;
    }
    const chunkCount = await recountDocumentChunks(tx, input.userId, locked.doc.id, now);
    return {
      items: [toChunkDto(created)],
      indexes: indexRows.map(toChunkDto),
      chunk_count: chunkCount,
    };
  });
}

/** Adds a single custom/summary/question index under an existing main chunk. */
export async function createChunkIndex(
  input: { userId: string; chunkId: string },
  body: CreateChunkIndexInput,
): Promise<ChunkDto> {
  const db = getDb();
  const [located] = await db
    .select()
    .from(chunks)
    .where(
      and(eq(chunks.id, input.chunkId), eq(chunks.userId, input.userId), isNull(chunks.deletedAt)),
    )
    .limit(1);
  if (!located || isSupplementalIndexMetadata(located.metadataJson)) {
    throw chunkNotFound();
  }
  const ctx = await loadOwnedDocumentContext(db, input.userId, located.documentId, false);
  if (ctx.doc.status !== 'indexed') {
    throw documentNotReady();
  }
  if (
    (await countSourceIndexes(db, input.userId, ctx.doc.id, located.chunkIndex)) >=
    MAX_CHUNK_INDEXES_PER_CHUNK
  ) {
    throw chunkIndexLimitError();
  }
  const [stored] = await embedPreparedTexts(input.userId, ctx.kb, [body.text]);
  if (!stored) {
    throw new Error('Embedding count mismatch');
  }
  return getDb().transaction(async (tx) => {
    const locked = await loadOwnedDocumentContext(tx, input.userId, located.documentId, true);
    if (locked.doc.status !== 'indexed') {
      throw documentNotReady();
    }
    const [source] = await tx
      .select()
      .from(chunks)
      .where(
        and(
          eq(chunks.id, input.chunkId),
          eq(chunks.userId, input.userId),
          eq(chunks.documentId, locked.doc.id),
          isNull(chunks.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!source || isSupplementalIndexMetadata(source.metadataJson)) {
      throw chunkNotFound();
    }
    if (
      (await countSourceIndexes(tx, input.userId, locked.doc.id, source.chunkIndex)) >=
      MAX_CHUNK_INDEXES_PER_CHUNK
    ) {
      throw chunkIndexLimitError();
    }
    const nextIndex = await nextSupplementalChunkIndex(tx, locked.doc.id);
    const row = await insertSupplementalIndexRow(tx, {
      userId: input.userId,
      doc: locked.doc,
      source,
      type: body.type,
      text: body.text,
      chunkIndex: nextIndex,
      stored,
    });
    return toChunkDto(row);
  });
}

async function locateIndexForChunk(
  db: Database | ChunkTx,
  input: { userId: string; chunkId: string; indexId: string },
  lock: boolean,
): Promise<{ source: ChunkRow; indexRow: ChunkRow }> {
  const [source] = await db
    .select()
    .from(chunks)
    .where(
      and(eq(chunks.id, input.chunkId), eq(chunks.userId, input.userId), isNull(chunks.deletedAt)),
    )
    .limit(1);
  if (!source || isSupplementalIndexMetadata(source.metadataJson)) {
    throw chunkNotFound();
  }
  const indexQuery = db
    .select()
    .from(chunks)
    .where(
      and(eq(chunks.id, input.indexId), eq(chunks.userId, input.userId), isNull(chunks.deletedAt)),
    )
    .limit(1);
  const [indexRow] = lock ? await indexQuery.for('update') : await indexQuery;
  if (
    !indexRow ||
    !isSupplementalIndexMetadata(indexRow.metadataJson) ||
    indexRow.documentId !== source.documentId ||
    supplementalIndexSourceChunk(indexRow.metadataJson) !== source.chunkIndex
  ) {
    throw chunkNotFound();
  }
  return { source, indexRow };
}

/** Updates one supplemental index text and re-embeds it synchronously. */
export async function updateChunkIndex(
  input: { userId: string; chunkId: string; indexId: string },
  body: UpdateChunkIndexInput,
): Promise<ChunkDto> {
  const db = getDb();
  const located = await locateIndexForChunk(db, input, false);
  const ctx = await loadOwnedDocumentContext(db, input.userId, located.source.documentId, false);
  if (ctx.doc.status !== 'indexed') {
    throw documentNotReady();
  }
  if (body.text === located.indexRow.text) {
    return toChunkDto(located.indexRow);
  }
  const kind =
    metadataRecord(located.indexRow.metadataJson).auto_index_kind === 'summary'
      ? 'summary'
      : metadataRecord(located.indexRow.metadataJson).auto_index_kind === 'question'
        ? 'question'
        : 'custom';
  const [stored] = await embedPreparedTexts(input.userId, ctx.kb, [body.text]);
  if (!stored) {
    throw new Error('Embedding count mismatch');
  }
  return getDb().transaction(async (tx) => {
    const locked = await loadOwnedDocumentContext(
      tx,
      input.userId,
      located.source.documentId,
      true,
    );
    if (locked.doc.status !== 'indexed') {
      throw documentNotReady();
    }
    const now = new Date();
    const { indexRow } = await locateIndexForChunk(tx, input, true);
    const [updated] = await tx
      .update(chunks)
      .set({
        text: body.text,
        contentHash: hashChunkText(`${kind}\u0000${body.text}`),
        embedding: stored.embedding,
        embeddingFlex: stored.embeddingFlex,
        embeddingDimension: stored.embeddingDimension,
        indexStatus: 'indexed',
        updatedAt: now,
      })
      .where(and(eq(chunks.id, indexRow.id), eq(chunks.userId, input.userId)))
      .returning();
    if (!updated) {
      throw chunkNotFound();
    }
    return toChunkDto(updated);
  });
}

async function softDeleteIndexRow(
  tx: ChunkTx,
  input: { userId: string; chunkId: string; indexId: string },
  now: Date,
): Promise<number> {
  const locked = await locateIndexForChunk(tx, input, true);
  await tx
    .update(chunks)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(chunks.id, locked.indexRow.id), eq(chunks.userId, input.userId)));
  return recountDocumentChunks(tx, input.userId, locked.indexRow.documentId, now);
}

/** Soft-deletes one supplemental index; main chunk count is unaffected. */
export async function deleteChunkIndex(input: {
  userId: string;
  chunkId: string;
  indexId: string;
}): Promise<{ chunk_count: number }> {
  const db = getDb();
  const located = await locateIndexForChunk(db, input, false);
  const ctx = await loadOwnedDocumentContext(db, input.userId, located.source.documentId, false);
  if (ctx.doc.status !== 'indexed') {
    throw documentNotReady();
  }
  return getDb().transaction(async (tx) => {
    const locked = await loadOwnedDocumentContext(
      tx,
      input.userId,
      located.source.documentId,
      true,
    );
    if (locked.doc.status !== 'indexed') {
      throw documentNotReady();
    }
    const chunkCount = await softDeleteIndexRow(tx, input, new Date());
    return { chunk_count: chunkCount };
  });
}

/**
 * Soft-deletes a main chunk together with its supplemental indexes (or a single
 * supplemental index row) and recalculates documents.chunk_count.
 */
export async function deleteChunk(input: {
  userId: string;
  chunkId: string;
}): Promise<{ chunk_count: number }> {
  const db = getDb();
  const [located] = await db
    .select()
    .from(chunks)
    .where(
      and(eq(chunks.id, input.chunkId), eq(chunks.userId, input.userId), isNull(chunks.deletedAt)),
    )
    .limit(1);
  if (!located) {
    throw chunkNotFound();
  }
  const ctx = await loadOwnedDocumentContext(db, input.userId, located.documentId, false);
  if (ctx.doc.status !== 'indexed') {
    throw documentNotReady();
  }
  return getDb().transaction(async (tx) => {
    const locked = await loadOwnedDocumentContext(tx, input.userId, located.documentId, true);
    if (locked.doc.status !== 'indexed') {
      throw documentNotReady();
    }
    const now = new Date();
    const [target] = await tx
      .select()
      .from(chunks)
      .where(
        and(
          eq(chunks.id, located.id),
          eq(chunks.userId, input.userId),
          eq(chunks.documentId, locked.doc.id),
          isNull(chunks.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!target) {
      throw chunkNotFound();
    }
    if (isSupplementalIndexMetadata(target.metadataJson)) {
      const sourceIndex = supplementalIndexSourceChunk(target.metadataJson);
      const [source] = await tx
        .select({ id: chunks.id })
        .from(chunks)
        .where(
          and(
            eq(chunks.documentId, locked.doc.id),
            eq(chunks.chunkIndex, sourceIndex ?? -1),
            isNull(chunks.deletedAt),
          ),
        )
        .limit(1);
      if (!source) {
        throw chunkNotFound();
      }
      await softDeleteIndexRow(
        tx,
        { userId: input.userId, chunkId: source.id, indexId: target.id },
        now,
      );
      return { chunk_count: await recountDocumentChunks(tx, input.userId, locked.doc.id, now) };
    }
    await tx
      .update(chunks)
      .set({ deletedAt: now, updatedAt: now })
      .where(and(eq(chunks.id, target.id), eq(chunks.userId, input.userId)));
    await tx
      .update(chunks)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(chunks.userId, input.userId),
          eq(chunks.documentId, locked.doc.id),
          isNull(chunks.deletedAt),
          autoIndexAliasCondition,
          sql`(${chunks.metadataJson}->>'auto_index_source_chunk')::int = ${target.chunkIndex}`,
        ),
      );
    const chunkCount = await recountDocumentChunks(tx, input.userId, locked.doc.id, now);
    return { chunk_count: chunkCount };
  });
}

/**
 * Adds uploaded images to an existing image document as new data chunks
 * (each chunk text is the image file name, aligned with FastGPT image data).
 */
export async function createImageChunks(input: {
  userId: string;
  documentId: string;
  files: ValidatedUploadFile[];
}): Promise<ChunkCreateResult> {
  const db = getDb();
  const ctx = await loadOwnedDocumentContext(db, input.userId, input.documentId, false);
  if (ctx.doc.docType !== 'image') {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '仅图片资料支持新增图片',
      status: 400,
    });
  }
  if (ctx.doc.status !== 'indexed') {
    throw documentNotReady();
  }
  if (input.files.length === 0) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '请至少选择一张图片',
      status: 400,
    });
  }
  const config = getServerConfig();
  const storage = createPrivateObjectStorage(config);
  const prepared = input.files.map((file) => ({
    file,
    objectKey: buildUserDocumentObjectKey({
      prefix: config.oss.prefix,
      userId: input.userId,
      extension: file.extension,
    }),
  }));
  const uploadedKeys: string[] = [];
  const cleanup = async () => {
    for (const key of uploadedKeys) {
      try {
        await storage.deleteObject(key);
      } catch {
        // Best-effort cleanup on failure.
      }
    }
  };
  try {
    for (const item of prepared) {
      await storage.putObject({
        key: item.objectKey,
        body: item.file.body,
        contentType: item.file.contentType,
      });
      uploadedKeys.push(item.objectKey);
    }
    const prefixTitle = indexPrefixTitleOf(ctx.doc);
    const stored = await embedPreparedTexts(
      input.userId,
      ctx.kb,
      prepared.map((item) => buildChunkIndexText(item.file.name, ctx.doc.name, prefixTitle)),
    );
    return await getDb().transaction(async (tx) => {
      const locked = await loadOwnedDocumentContext(tx, input.userId, input.documentId, true);
      if (locked.doc.status !== 'indexed') {
        throw documentNotReady();
      }
      const now = new Date();
      let nextIndex = await nextMainChunkIndex(tx, locked.doc.id);
      const rows: ChunkRow[] = [];
      for (let i = 0; i < prepared.length; i += 1) {
        const item = prepared[i];
        const vector = stored[i];
        if (!item || !vector) continue;
        const [row] = await tx
          .insert(chunks)
          .values({
            userId: input.userId,
            documentId: locked.doc.id,
            kbId: locked.doc.kbId,
            chunkIndex: nextIndex,
            text: item.file.name,
            tokenCount: null,
            tags: locked.doc.tags ?? [],
            metadataJson: {
              image_chunk: true,
              image_key: item.objectKey,
              image_name: item.file.name,
              image_size: item.file.sizeBytes,
              mime_type: item.file.mimeType,
            },
            enabled: true,
            contentHash: hashChunkText(item.file.name),
            embedding: vector.embedding,
            embeddingFlex: vector.embeddingFlex,
            embeddingDimension: vector.embeddingDimension,
            indexStatus: 'indexed',
          })
          .returning();
        if (!row) {
          throw new Error('Image chunk insert returned no row');
        }
        rows.push(row);
        nextIndex += 1;
      }
      const chunkCount = await recountDocumentChunks(tx, input.userId, locked.doc.id, now);
      return { items: rows.map(toChunkDto), indexes: [], chunk_count: chunkCount };
    });
  } catch (error) {
    await cleanup();
    throw error;
  }
}
