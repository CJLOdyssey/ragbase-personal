import 'server-only';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { chunks, documents, importJobs, knowledgeBases } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { assertKbEmbeddingConfigured } from '@/lib/model/kb_models';
import type { PaginationDto } from '@/lib/knowledge/validation';
import { hashChunkText } from './chunking';
import { isSupplementalIndexMetadata } from './chunk_layers';
import { enqueueQueuedImportJobs } from './queue';
import type { ChunkRebuildSnapshot } from './reindex';
import type { ChunkDto, ChunkIndexStatus, ChunkListQuery, UpdateChunkPatch } from './validation';

type ChunkRow = typeof chunks.$inferSelect;
type ChunkTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface ChunkListResult {
  /** 主数据分块（不含 metadata.auto_index_kind 补充索引行）。 */
  items: ChunkDto[];
  /** 当前页主数据对应的补充索引行（只读，按来源分块聚合展示）。 */
  indexes: ChunkDto[];
  /** 本资料全部补充索引行数（不含主数据），用于「数据 N 组 / 索引 M 组」计数。 */
  index_total: number;
  pagination: PaginationDto;
}

/** 与检索侧补充索引过滤保持一致：kind ∈ {question,summary} 且来源分块序号为纯数字。 */
const autoIndexAliasCondition = sql`(
  COALESCE(${chunks.metadataJson}->>'auto_index_kind', '') IN ('question', 'summary')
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
): Promise<ChunkListResult> {
  const db = getDb();
  await assertOwnedActiveDocument(db, userId, documentId);
  const where = and(
    eq(chunks.userId, userId),
    eq(chunks.documentId, documentId),
    isNull(chunks.deletedAt),
  );
  const mainWhere = and(where, sql`NOT ${autoIndexAliasCondition}`);
  const [totalRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(chunks)
    .where(mainWhere);
  const total = Number(totalRow?.total ?? 0);
  const rows = await db
    .select()
    .from(chunks)
    .where(mainWhere)
    .orderBy(asc(chunks.chunkIndex), asc(chunks.id))
    .limit(query.page_size)
    .offset((query.page - 1) * query.page_size);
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
  return {
    items: rows.map(toChunkDto),
    indexes: indexRows.map(toChunkDto),
    index_total: indexTotal,
    pagination: {
      page: query.page,
      page_size: query.page_size,
      total,
      has_more: query.page * query.page_size < total,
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
