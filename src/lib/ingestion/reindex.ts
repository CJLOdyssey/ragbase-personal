import 'server-only';
import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import {
  chunks,
  documents,
  idempotencyKeys,
  importJobs,
  knowledgeBases,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { assertKbEmbeddingConfigured } from '@/lib/model/kb_models';
import { toImportJobDto } from './documents';
import { enqueueQueuedImportJobs } from './queue';
import type { ChunkIndexStatus, ImportJobDto } from './validation';
import { normalizeImportParams, resolveEffectiveChunkParams } from '@/lib/shared/import_params';

type ReindexTx = Parameters<Parameters<Database['transaction']>[0]>[0];
type DocumentRow = typeof documents.$inferSelect;

export const REINDEX_ENDPOINT = 'POST /api/v1/documents/{id}/reindex';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface DocumentReindexSnapshot {
  mode: 'document';
  previous_document_status: string;
  previous_parse_config: Record<string, unknown>;
  target_parse_config: Record<string, unknown>;
  previous_error_code: string | null;
  previous_error_message: string | null;
  chunks: Array<{ id: string; index_status: ChunkIndexStatus }>;
}

export interface ChunkRebuildSnapshot {
  mode: 'chunk';
  chunk_id: string;
  content_hash: string;
}

export type ReindexSnapshot = DocumentReindexSnapshot | ChunkRebuildSnapshot;

export interface CreateDocumentReindexResult {
  job: ImportJobDto;
  replayed: boolean;
}

function documentNotFound(): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_FOUND',
    message: '资料不存在或已被删除',
    status: 404,
  });
}

function conflict(message: string): AppError {
  return new AppError({ code: 'CONFLICT', message, status: 409 });
}

function idempotencyConflict(): AppError {
  return new AppError({
    code: 'IDEMPOTENCY_CONFLICT',
    message: '幂等键已用于不同的请求内容',
    status: 409,
  });
}

function queueUnavailable(cause?: unknown): AppError {
  return new AppError({
    code: 'QUEUE_UNAVAILABLE',
    message: '任务队列暂不可用，任务已保留为排队状态，请稍后重试',
    status: 503,
    cause,
  });
}

/** Builds the stable fingerprint used to validate Idempotency-Key replay. */
export function buildReindexRequestHash(input: {
  documentId: string;
  chunkSize: number;
  chunkOverlap: number;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        document_id: input.documentId,
        chunk_size: input.chunkSize,
        chunk_overlap: input.chunkOverlap,
      }),
    )
    .digest('hex');
}

/** Safely parses the persisted snapshot; unknown shapes are treated as missing. */
export function parseReindexSnapshot(raw: unknown): ReindexSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (record.mode === 'chunk') {
    if (typeof record.chunk_id !== 'string' || typeof record.content_hash !== 'string') {
      return null;
    }
    return {
      mode: 'chunk',
      chunk_id: record.chunk_id,
      content_hash: record.content_hash,
    };
  }
  if (record.mode !== 'document') {
    return null;
  }
  if (typeof record.previous_document_status !== 'string' || !Array.isArray(record.chunks)) {
    return null;
  }
  const snapshotChunks: DocumentReindexSnapshot['chunks'] = [];
  for (const item of record.chunks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return null;
    }
    const chunk = item as Record<string, unknown>;
    if (
      typeof chunk.id !== 'string' ||
      !['pending', 'indexed', 'stale', 'failed'].includes(String(chunk.index_status))
    ) {
      return null;
    }
    snapshotChunks.push({
      id: chunk.id,
      index_status: chunk.index_status as ChunkIndexStatus,
    });
  }
  return {
    mode: 'document',
    previous_document_status: record.previous_document_status,
    previous_parse_config:
      record.previous_parse_config &&
      typeof record.previous_parse_config === 'object' &&
      !Array.isArray(record.previous_parse_config)
        ? (record.previous_parse_config as Record<string, unknown>)
        : {},
    target_parse_config:
      record.target_parse_config &&
      typeof record.target_parse_config === 'object' &&
      !Array.isArray(record.target_parse_config)
        ? (record.target_parse_config as Record<string, unknown>)
        : record.previous_parse_config &&
            typeof record.previous_parse_config === 'object' &&
            !Array.isArray(record.previous_parse_config)
          ? (record.previous_parse_config as Record<string, unknown>)
          : {},
    previous_error_code:
      typeof record.previous_error_code === 'string' ? record.previous_error_code : null,
    previous_error_message:
      typeof record.previous_error_message === 'string' ? record.previous_error_message : null,
    chunks: snapshotChunks,
  };
}

async function lockUser(tx: ReindexTx, userId: string): Promise<void> {
  const [user] = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .for('update');
  if (!user) {
    throw new AppError({ code: 'UNAUTHENTICATED', message: '请先登录', status: 401 });
  }
}

function normalizeStoredResponse(value: unknown): ImportJobDto | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const candidate = value as { job?: unknown };
  if (!candidate.job || typeof candidate.job !== 'object' || Array.isArray(candidate.job)) {
    return null;
  }
  const job = candidate.job as Partial<ImportJobDto>;
  if (typeof job.id !== 'string' || typeof job.status !== 'string') {
    return null;
  }
  return job as ImportJobDto;
}

async function findIdempotentJob(
  tx: ReindexTx,
  input: { userId: string; key: string; requestHash: string; now: Date },
): Promise<ImportJobDto | null> {
  const [record] = await tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, input.userId),
        eq(idempotencyKeys.endpoint, REINDEX_ENDPOINT),
        eq(idempotencyKeys.idempotencyKey, input.key),
      ),
    )
    .limit(1)
    .for('update');
  if (!record) {
    return null;
  }
  if (record.expiresAt.getTime() <= input.now.getTime()) {
    await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.id, record.id));
    return null;
  }
  if (record.requestHash !== input.requestHash) {
    throw idempotencyConflict();
  }
  const stored = normalizeStoredResponse(record.responseJson);
  if (stored) {
    return stored;
  }
  if (record.resourceId) {
    const [job] = await tx
      .select()
      .from(importJobs)
      .where(
        and(
          eq(importJobs.id, record.resourceId),
          eq(importJobs.userId, input.userId),
          isNull(importJobs.deletedAt),
        ),
      )
      .limit(1);
    if (job) {
      return toImportJobDto(job);
    }
  }
  throw idempotencyConflict();
}

async function lockOwnedDocument(
  tx: ReindexTx,
  userId: string,
  documentId: string,
): Promise<DocumentRow> {
  const [doc] = await tx
    .select()
    .from(documents)
    .where(
      and(eq(documents.id, documentId), eq(documents.userId, userId), isNull(documents.deletedAt)),
    )
    .limit(1)
    .for('update');
  if (!doc) {
    throw documentNotFound();
  }
  const [kb] = await tx
    .select({ id: knowledgeBases.id })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.id, doc.kbId),
        eq(knowledgeBases.userId, userId),
        eq(knowledgeBases.status, 'active'),
        isNull(knowledgeBases.deletedAt),
      ),
    )
    .limit(1)
    .for('share');
  if (!kb) {
    throw documentNotFound();
  }
  return doc;
}

async function findActiveJobForDocument(
  tx: ReindexTx,
  userId: string,
  documentId: string,
): Promise<string | null> {
  const [active] = await tx
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.userId, userId),
        eq(importJobs.documentId, documentId),
        inArray(importJobs.status, ['queued', 'running']),
        isNull(importJobs.deletedAt),
      ),
    )
    .limit(1);
  return active?.id ?? null;
}

/**
 * Creates a queued document reindex job in one transaction: snapshots the old
 * chunk statuses, hides those chunks by marking them stale, marks the document
 * processing and persists the Idempotency-Key ledger entry before enqueueing.
 */
export async function createDocumentReindex(input: {
  requestId: string;
  userId: string;
  documentId: string;
  chunkSize: number;
  chunkOverlap: number;
  idempotencyKey: string | null;
  requestHash: string;
}): Promise<CreateDocumentReindexResult> {
  const now = new Date();
  const persisted = await getDb().transaction(async (tx) => {
    await lockUser(tx, input.userId);
    if (input.idempotencyKey) {
      const replayed = await findIdempotentJob(tx, {
        userId: input.userId,
        key: input.idempotencyKey,
        requestHash: input.requestHash,
        now,
      });
      if (replayed) {
        return { job: replayed, replayed: true };
      }
    }

    const doc = await lockOwnedDocument(tx, input.userId, input.documentId);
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
      throw documentNotFound();
    }
    assertKbEmbeddingConfigured({
      id: kb.id,
      embeddingModelId: kb.embeddingModelId,
      settingsJson: null,
    });
    if (await findActiveJobForDocument(tx, input.userId, doc.id)) {
      throw conflict('资料已有进行中的导入或重建任务');
    }
    if (doc.status === 'processing') {
      throw conflict('资料正在处理中，请稍后再试');
    }

    const previousChunks = await tx
      .select({ id: chunks.id, indexStatus: chunks.indexStatus })
      .from(chunks)
      .where(
        and(
          eq(chunks.userId, input.userId),
          eq(chunks.documentId, doc.id),
          isNull(chunks.deletedAt),
        ),
      )
      .for('update');
    const snapshot: DocumentReindexSnapshot = {
      mode: 'document',
      previous_document_status: doc.status,
      previous_parse_config:
        doc.parseConfigJson &&
        typeof doc.parseConfigJson === 'object' &&
        !Array.isArray(doc.parseConfigJson)
          ? (doc.parseConfigJson as Record<string, unknown>)
          : {},
      target_parse_config: {
        ...(doc.parseConfigJson &&
        typeof doc.parseConfigJson === 'object' &&
        !Array.isArray(doc.parseConfigJson)
          ? (doc.parseConfigJson as Record<string, unknown>)
          : {}),
        chunk_size: input.chunkSize,
        chunk_overlap: input.chunkOverlap,
        chunk_setting_mode: 'custom',
      },
      previous_error_code: doc.errorCode ?? null,
      previous_error_message: doc.errorMessage ?? null,
      chunks: previousChunks.map((row) => ({
        id: row.id,
        index_status: row.indexStatus as ChunkIndexStatus,
      })),
    };

    await tx
      .update(chunks)
      .set({ indexStatus: 'stale' })
      .where(
        and(
          eq(chunks.userId, input.userId),
          eq(chunks.documentId, doc.id),
          isNull(chunks.deletedAt),
        ),
      );
    await tx
      .update(documents)
      .set({
        status: 'processing',
        errorCode: null,
        errorMessage: null,
        parseConfigJson: snapshot.target_parse_config,
      })
      .where(and(eq(documents.id, doc.id), eq(documents.userId, input.userId)));

    const [created] = await tx
      .insert(importJobs)
      .values({
        userId: input.userId,
        kbId: doc.kbId,
        documentId: doc.id,
        sourceType: 'reindex',
        status: 'queued',
        stage: 'parse',
        progress: 0,
        retryCount: 0,
        reindexSnapshotJson: snapshot,
      })
      .returning();
    if (!created) {
      throw new Error('Reindex job insert returned no row');
    }
    const jobDto = toImportJobDto(created);
    if (input.idempotencyKey) {
      await tx.insert(idempotencyKeys).values({
        userId: input.userId,
        endpoint: REINDEX_ENDPOINT,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        resourceType: 'import_job',
        resourceId: created.id,
        responseStatus: 202,
        responseJson: { job: jobDto },
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      });
    }
    return { job: jobDto, replayed: false };
  });

  try {
    await enqueueQueuedImportJobs([persisted.job.id], input.requestId);
  } catch (error) {
    if (error instanceof AppError && error.code === 'QUEUE_UNAVAILABLE') {
      throw error;
    }
    throw queueUnavailable(error);
  }
  getLogger().info({
    event: persisted.replayed ? 'document.reindex_idempotent_replay' : 'document.reindex_queued',
    msg: persisted.replayed
      ? 'reindex request replayed from idempotency ledger'
      : 'document reindex queued',
    request_id: input.requestId,
    actor_user_id: input.userId,
    document_id: input.documentId,
    job_id: persisted.job.id,
  });
  return persisted;
}

/**
 * Restores pre-reindex chunk statuses and document searchability inside the
 * caller's transaction. The original indexed document becomes searchable again;
 * a document without a prior indexed state remains failed.
 */
export async function restoreDocumentReindexState(
  tx: ReindexTx,
  input: {
    userId: string;
    documentId: string;
    snapshot: DocumentReindexSnapshot;
    jobErrorCode?: string | null;
    jobErrorMessage?: string | null;
  },
): Promise<void> {
  for (const item of input.snapshot.chunks) {
    await tx
      .update(chunks)
      .set({ indexStatus: item.index_status })
      .where(
        and(
          eq(chunks.id, item.id),
          eq(chunks.userId, input.userId),
          eq(chunks.documentId, input.documentId),
          isNull(chunks.deletedAt),
        ),
      );
  }
  const wasIndexed = input.snapshot.previous_document_status === 'indexed';
  const restoredStatus = wasIndexed ? 'indexed' : 'failed';
  const errorCode = wasIndexed
    ? input.snapshot.previous_error_code
    : (input.jobErrorCode ?? input.snapshot.previous_error_code ?? null);
  const errorMessage = wasIndexed
    ? input.snapshot.previous_error_message
    : (input.jobErrorMessage ?? input.snapshot.previous_error_message ?? null);
  await tx
    .update(documents)
    .set({
      status: restoredStatus,
      errorCode,
      errorMessage,
      parseConfigJson: input.snapshot.previous_parse_config,
    })
    .where(
      and(
        eq(documents.id, input.documentId),
        eq(documents.userId, input.userId),
        isNull(documents.deletedAt),
      ),
    );
}

/** Marks only the still-stale edited chunk as failed, preserving its new text. */
export async function markEditedChunkRebuildFailed(
  tx: ReindexTx,
  input: { userId: string; chunkId: string; contentHash: string },
): Promise<void> {
  await tx
    .update(chunks)
    .set({ indexStatus: 'failed' })
    .where(
      and(
        eq(chunks.id, input.chunkId),
        eq(chunks.userId, input.userId),
        eq(chunks.contentHash, input.contentHash),
        eq(chunks.indexStatus, 'stale'),
        isNull(chunks.deletedAt),
      ),
    );
}

/** Re-hides old chunks and marks the document processing again before retry. */
export async function prepareDocumentReindexRetry(
  tx: ReindexTx,
  input: {
    userId: string;
    documentId: string;
    parseConfig?: Record<string, unknown>;
  },
): Promise<void> {
  await tx
    .update(chunks)
    .set({ indexStatus: 'stale' })
    .where(
      and(
        eq(chunks.userId, input.userId),
        eq(chunks.documentId, input.documentId),
        isNull(chunks.deletedAt),
      ),
    );
  await tx
    .update(documents)
    .set({
      status: 'processing',
      errorCode: null,
      errorMessage: null,
      ...(input.parseConfig ? { parseConfigJson: input.parseConfig } : {}),
    })
    .where(
      and(
        eq(documents.id, input.documentId),
        eq(documents.userId, input.userId),
        isNull(documents.deletedAt),
      ),
    );
}

/** Marks an edited chunk stale again before retrying its embedding job. */
export async function prepareChunkRebuildRetry(
  tx: ReindexTx,
  input: { userId: string; chunkId: string; contentHash: string },
): Promise<void> {
  await tx
    .update(chunks)
    .set({ indexStatus: 'stale' })
    .where(
      and(
        eq(chunks.id, input.chunkId),
        eq(chunks.userId, input.userId),
        eq(chunks.contentHash, input.contentHash),
        isNull(chunks.deletedAt),
      ),
    );
}

export { findActiveJobForDocument, lockOwnedDocument };

/**
 * F25: after a KB switches its embedding model, enqueue document reindex jobs
 * so every document's vectors are rebuilt with the new model in background.
 */
export async function scheduleKbEmbeddingRebuild(
  userId: string,
  kbId: string,
  requestId = 'kb-embedding-rebuild',
): Promise<{ scheduled: number; failed: number }> {
  const docs = await getDb()
    .select({ id: documents.id, parseConfigJson: documents.parseConfigJson })
    .from(documents)
    .where(
      and(eq(documents.userId, userId), eq(documents.kbId, kbId), isNull(documents.deletedAt)),
    );
  let scheduled = 0;
  let failed = 0;
  for (const doc of docs) {
    const raw =
      doc.parseConfigJson &&
      typeof doc.parseConfigJson === 'object' &&
      !Array.isArray(doc.parseConfigJson)
        ? (doc.parseConfigJson as Record<string, unknown>)
        : {};
    const base = normalizeImportParams(raw);
    const effective = resolveEffectiveChunkParams(base);
    try {
      await createDocumentReindex({
        requestId,
        userId,
        documentId: doc.id,
        chunkSize: effective.chunkSize,
        chunkOverlap: effective.chunkOverlap,
        idempotencyKey: null,
        requestHash: createHash('sha256').update(`${kbId}:${doc.id}:${Date.now()}`).digest('hex'),
      });
      scheduled += 1;
    } catch (error) {
      failed += 1;
      getLogger().warn({
        event: 'kb.embedding_rebuild_skipped',
        msg: 'document reindex could not be scheduled after embedding model switch',
        kb_id: kbId,
        document_id: doc.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { scheduled, failed };
}
