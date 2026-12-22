import 'server-only';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { chunks, collections, documents, importJobs, knowledgeBases } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { buildLikeContainsPattern } from '@/lib/knowledge/validation';
import type { PaginationDto } from '@/lib/knowledge/validation';
import type {
  BatchDocumentInput,
  DocumentDetailDto,
  DocumentDto,
  DocumentListQuery,
  DocumentStatus,
  ImportJobDto,
  ImportJobStage,
  ImportJobStatus,
  UpdateDocumentPatch,
} from './validation';

type IngestionTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

type DocumentRow = typeof documents.$inferSelect;
type ImportJobRow = typeof importJobs.$inferSelect;

export interface DocumentListSummary {
  total: number;
  indexed: number;
  processing: number;
  failed: number;
}

export interface DocumentListResult {
  items: DocumentDto[];
  pagination: PaginationDto;
  summary?: DocumentListSummary;
}

export interface BatchDocumentResult {
  updated: number;
}

export function toDocumentDto(row: DocumentRow): DocumentDto {
  return {
    id: row.id,
    kb_id: row.kbId,
    collection_id: row.collectionId ?? null,
    name: row.name,
    doc_type: row.docType as DocumentDto['doc_type'],
    format: row.format as DocumentDto['format'],
    mime_type: row.mimeType ?? null,
    size_bytes: Number(row.sizeBytes ?? 0),
    source: row.source as DocumentDto['source'],
    source_ref: row.sourceRef ?? null,
    tags: Array.isArray(row.tags) ? row.tags : [],
    status: row.status as DocumentStatus,
    error_code: row.errorCode ?? null,
    error_message: row.errorMessage ?? null,
    chunk_count: Number(row.chunkCount ?? 0),
    is_disabled: row.isDisabled,
    parse_config:
      row.parseConfigJson &&
      typeof row.parseConfigJson === 'object' &&
      !Array.isArray(row.parseConfigJson)
        ? (row.parseConfigJson as Record<string, unknown>)
        : {},
    raw_text_length: row.rawText ? row.rawText.length : 0,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
    deleted_at: row.deletedAt ? row.deletedAt.toISOString() : null,
  };
}

export function toImportJobDto(row: ImportJobRow): ImportJobDto {
  return {
    id: row.id,
    kb_id: row.kbId,
    document_id: row.documentId ?? null,
    source_type: row.sourceType as ImportJobDto['source_type'],
    status: row.status as ImportJobStatus,
    stage: row.stage as ImportJobStage,
    progress: row.progress,
    retry_count: row.retryCount,
    error_code: row.errorCode ?? null,
    error_message: row.errorMessage ?? null,
    started_at: row.startedAt ? row.startedAt.toISOString() : null,
    finished_at: row.finishedAt ? row.finishedAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

function documentNotFound(): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_FOUND',
    message: '资料不存在或已被删除',
    status: 404,
  });
}

function kbNotFound(): AppError {
  return new AppError({
    code: 'KB_NOT_FOUND',
    message: '知识库不存在或已被删除',
    status: 404,
  });
}

function collectionNotFound(): AppError {
  return new AppError({
    code: 'COLLECTION_NOT_FOUND',
    message: '文件夹不存在或已被删除',
    status: 404,
  });
}

const activeKbCondition = (userId: string) =>
  and(
    eq(knowledgeBases.userId, userId),
    eq(knowledgeBases.status, 'active'),
    isNull(knowledgeBases.deletedAt),
  );

async function assertActiveKnowledgeBase(
  tx: IngestionTransaction,
  userId: string,
  kbId: string,
): Promise<void> {
  const [kb] = await tx
    .select({ id: knowledgeBases.id })
    .from(knowledgeBases)
    .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
    .limit(1)
    .for('share');
  if (!kb) {
    throw kbNotFound();
  }
}

async function getActiveDocumentForUpdate(
  tx: IngestionTransaction,
  userId: string,
  documentId: string,
): Promise<DocumentRow> {
  const [row] = await tx
    .select()
    .from(documents)
    .where(
      and(eq(documents.id, documentId), eq(documents.userId, userId), isNull(documents.deletedAt)),
    )
    .limit(1)
    .for('update');
  if (!row) {
    throw documentNotFound();
  }
  await assertActiveKnowledgeBase(tx, userId, row.kbId);
  return row;
}

async function assertCollectionAssignable(
  tx: IngestionTransaction,
  userId: string,
  kbId: string,
  collectionId: string,
): Promise<void> {
  const [collection] = await tx
    .select({ id: collections.id })
    .from(collections)
    .where(
      and(
        eq(collections.id, collectionId),
        eq(collections.userId, userId),
        eq(collections.kbId, kbId),
        isNull(collections.deletedAt),
      ),
    )
    .limit(1)
    .for('share');
  if (!collection) {
    throw collectionNotFound();
  }
}

async function queryDocuments(
  db: Database | IngestionTransaction,
  conditions: ReturnType<typeof and>[],
  query: DocumentListQuery,
): Promise<DocumentListResult> {
  const where = and(...conditions);
  const [totalRow] = await db
    .select({ total: sql<number>`count(*)::int` })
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
    .where(where);
  const total = Number(totalRow?.total ?? 0);
  const rows = await db
    .select({ document: documents })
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
    .where(where)
    .orderBy(desc(documents.updatedAt), desc(documents.id))
    .limit(query.page_size)
    .offset((query.page - 1) * query.page_size);
  return {
    items: rows.map((row) => toDocumentDto(row.document)),
    pagination: {
      page: query.page,
      page_size: query.page_size,
      total,
      has_more: query.page * query.page_size < total,
    },
  };
}

function activeDocumentSummaryConditions(userId: string) {
  return [
    eq(documents.userId, userId),
    isNull(documents.deletedAt),
    eq(knowledgeBases.userId, userId),
    eq(knowledgeBases.status, 'active'),
    isNull(knowledgeBases.deletedAt),
  ];
}

function buildListConditions(userId: string, query: DocumentListQuery) {
  const conditions: ReturnType<typeof and>[] = [
    eq(documents.userId, userId),
    isNull(documents.deletedAt),
  ];
  if (query.kb_id) {
    conditions.push(eq(documents.kbId, query.kb_id));
  }
  if (query.collection_id) {
    conditions.push(eq(documents.collectionId, query.collection_id));
  }
  if (query.status) {
    if (query.status === 'indexed') {
      conditions.push(
        and(
          eq(documents.status, 'indexed'),
          sql`not (coalesce(${documents.chunkCount}, 0) = 0 and lower(${documents.format}) in ('png', 'jpg', 'jpeg', 'webp', 'gif'))`,
        )!,
      );
    } else {
      conditions.push(eq(documents.status, query.status));
    }
  }
  if (query.no_index) {
    conditions.push(
      and(
        eq(documents.status, 'indexed'),
        sql`coalesce(${documents.chunkCount}, 0) = 0 and lower(${documents.format}) in ('png', 'jpg', 'jpeg', 'webp', 'gif')`,
      )!,
    );
  }
  if (query.format) {
    conditions.push(eq(documents.format, query.format));
  }
  if (query.tag) {
    conditions.push(sql`${documents.tags} @> ARRAY[${query.tag}]::text[]`);
  }
  if (query.q) {
    const pattern = buildLikeContainsPattern(query.q);
    conditions.push(
      sql`(${documents.name} ILIKE ${pattern} ESCAPE '!' or ${knowledgeBases.name} ILIKE ${pattern} ESCAPE '!')`,
    );
  }
  if (query.updated_after) {
    conditions.push(gte(documents.updatedAt, query.updated_after));
  }
  return conditions;
}

async function queryActiveDocumentSummary(userId: string): Promise<DocumentListSummary> {
  const [row] = await getDb()
    .select({
      total: sql<number>`count(*)::int`,
      indexed: sql<number>`count(*) filter (where ${documents.status} = 'indexed' and not (coalesce(${documents.chunkCount}, 0) = 0 and lower(${documents.format}) in ('png', 'jpg', 'jpeg', 'webp', 'gif')))::int`,
      processing: sql<number>`count(*) filter (where ${documents.status} in ('pending', 'processing'))::int`,
      failed: sql<number>`count(*) filter (where ${documents.status} = 'failed')::int`,
    })
    .from(documents)
    .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
    .where(and(...activeDocumentSummaryConditions(userId)));
  return {
    total: Number(row?.total ?? 0),
    indexed: Number(row?.indexed ?? 0),
    processing: Number(row?.processing ?? 0),
    failed: Number(row?.failed ?? 0),
  };
}

/** Lists active documents across the current user's active knowledge bases. */
export async function listDocuments(
  userId: string,
  query: DocumentListQuery,
): Promise<DocumentListResult> {
  const [result, summary] = await Promise.all([
    queryDocuments(getDb(), buildListConditions(userId, query), query),
    queryActiveDocumentSummary(userId),
  ]);
  return { ...result, summary };
}

/** Lists documents in one active knowledge base owned by the current user. */
export async function listKnowledgeBaseDocuments(
  userId: string,
  kbId: string,
  query: DocumentListQuery,
): Promise<DocumentListResult> {
  return getDb().transaction(async (tx) => {
    await assertActiveKnowledgeBase(tx, userId, kbId);
    return queryDocuments(tx, buildListConditions(userId, { ...query, kb_id: kbId }), query);
  });
}

/** Returns one active document owned by the current user under an active knowledge base. */
export async function getDocument(userId: string, documentId: string): Promise<DocumentDetailDto> {
  const [row] = await getDb()
    .select({ document: documents })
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
  return {
    ...toDocumentDto(row.document),
    raw_text: row.document.rawText ?? null,
  };
}

/** Applies a partial metadata update to one active document owned by the user. */
export async function updateDocument(
  userId: string,
  documentId: string,
  patch: UpdateDocumentPatch,
): Promise<DocumentDto> {
  return getDb().transaction(async (tx) => {
    const existing = await getActiveDocumentForUpdate(tx, userId, documentId);
    if (patch.collection_id !== undefined && patch.collection_id !== null) {
      await assertCollectionAssignable(tx, userId, existing.kbId, patch.collection_id);
    }
    const updates: Partial<typeof documents.$inferInsert> = {};
    if (patch.name !== undefined) {
      updates.name = patch.name;
    }
    if (patch.collection_id !== undefined) {
      updates.collectionId = patch.collection_id;
    }
    if (patch.tags !== undefined) {
      updates.tags = patch.tags;
    }
    if (patch.is_disabled !== undefined) {
      updates.isDisabled = patch.is_disabled;
    }
    const [updated] = await tx
      .update(documents)
      .set(updates)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.userId, userId),
          isNull(documents.deletedAt),
        ),
      )
      .returning();
    if (!updated) {
      throw documentNotFound();
    }
    return toDocumentDto(updated);
  });
}

async function softDeleteDocuments(
  tx: IngestionTransaction,
  userId: string,
  documentIds: string[],
  deletedAt: Date,
): Promise<void> {
  await tx
    .update(documents)
    .set({ deletedAt })
    .where(
      and(
        eq(documents.userId, userId),
        inArray(documents.id, documentIds),
        isNull(documents.deletedAt),
      ),
    );
  await tx
    .update(chunks)
    .set({ deletedAt })
    .where(
      and(
        eq(chunks.userId, userId),
        inArray(chunks.documentId, documentIds),
        isNull(chunks.deletedAt),
      ),
    );
  await tx
    .update(importJobs)
    .set({ deletedAt })
    .where(
      and(
        eq(importJobs.userId, userId),
        inArray(importJobs.documentId, documentIds),
        isNull(importJobs.deletedAt),
      ),
    );
}

/** Soft-deletes one document together with its chunks and import jobs. */
export async function deleteDocument(userId: string, documentId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    await getActiveDocumentForUpdate(tx, userId, documentId);
    await softDeleteDocuments(tx, userId, [documentId], new Date());
  });
}

function batchQuotaError(message: string): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message,
    status: 400,
  });
}

/** Applies an atomic batch delete, move or tag operation to up to 100 owned documents. */
export async function batchDocuments(
  userId: string,
  input: BatchDocumentInput,
): Promise<BatchDocumentResult> {
  return getDb().transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.userId, userId),
          inArray(documents.id, input.ids),
          isNull(documents.deletedAt),
        ),
      )
      .orderBy(documents.id)
      .for('update');
    if (rows.length !== input.ids.length) {
      throw documentNotFound();
    }
    const kbIds = Array.from(new Set(rows.map((row) => row.kbId)));
    for (const kbId of kbIds) {
      await assertActiveKnowledgeBase(tx, userId, kbId);
    }

    if (input.action === 'delete') {
      await softDeleteDocuments(tx, userId, input.ids, new Date());
      return { updated: rows.length };
    }

    if (input.action === 'move') {
      const targetCollectionId = input.collection_id ?? null;
      if (targetCollectionId !== null) {
        const [collection] = await tx
          .select({ id: collections.id, kbId: collections.kbId })
          .from(collections)
          .where(
            and(
              eq(collections.id, targetCollectionId),
              eq(collections.userId, userId),
              isNull(collections.deletedAt),
            ),
          )
          .limit(1)
          .for('share');
        if (!collection) {
          throw collectionNotFound();
        }
        if (rows.some((row) => row.kbId !== collection.kbId)) {
          throw batchQuotaError('所选资料不属于目标文件夹所在的知识库');
        }
      }
      await tx
        .update(documents)
        .set({ collectionId: targetCollectionId })
        .where(
          and(
            eq(documents.userId, userId),
            inArray(documents.id, input.ids),
            isNull(documents.deletedAt),
          ),
        );
      return { updated: rows.length };
    }

    const tags = input.tags ?? [];
    for (const row of rows) {
      const currentTags = Array.isArray(row.tags) ? row.tags : [];
      let nextTags: string[];
      if (input.action === 'add_tags') {
        nextTags = Array.from(new Set([...currentTags, ...tags]));
        if (nextTags.length > 20) {
          throw new AppError({
            code: 'VALIDATION_FAILED',
            message: '操作后标签数量不能超过 20 个',
            status: 400,
            details: { issues: [{ field: 'tags', message: '标签数量超限', document_id: row.id }] },
          });
        }
      } else {
        const removeSet = new Set(tags);
        nextTags = currentTags.filter((tag) => !removeSet.has(tag));
      }
      await tx
        .update(documents)
        .set({ tags: nextTags })
        .where(
          and(eq(documents.id, row.id), eq(documents.userId, userId), isNull(documents.deletedAt)),
        );
    }
    return { updated: rows.length };
  });
}
