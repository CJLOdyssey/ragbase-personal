import 'server-only';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { chunks, documents, importJobs, knowledgeBases } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { assertKbEmbeddingConfigured } from '@/lib/model/kb_models';
import { toImportJobDto } from './documents';
import type { ImportJobDto } from './validation';
import { enqueueImportJob, publishImportCancellation, removeImportJob } from './queue';
import {
  parseReindexSnapshot,
  prepareChunkRebuildRetry,
  prepareDocumentReindexRetry,
  restoreDocumentReindexState,
} from './reindex';

type ImportTx = Parameters<Parameters<Database['transaction']>[0]>[0];
type ImportJobRow = typeof importJobs.$inferSelect;

function importJobNotFound(): AppError {
  return new AppError({
    code: 'RESOURCE_NOT_FOUND',
    message: '导入任务不存在或已被删除',
    status: 404,
  });
}

function importNotRetryable(): AppError {
  return new AppError({
    code: 'IMPORT_NOT_RETRYABLE',
    message: '当前导入任务状态不允许重试',
    status: 409,
  });
}

function importNotCancellable(): AppError {
  return new AppError({
    code: 'IMPORT_NOT_CANCELLABLE',
    message: '当前导入任务状态不允许取消',
    status: 409,
  });
}

async function lockOwnedJob(tx: ImportTx, userId: string, jobId: string): Promise<ImportJobRow> {
  const [job] = await tx
    .select()
    .from(importJobs)
    .where(
      and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), isNull(importJobs.deletedAt)),
    )
    .limit(1)
    .for('update');
  if (!job) {
    throw importJobNotFound();
  }
  return job;
}

/** Returns one non-deleted import job owned by the current user. */
export async function getImportJob(userId: string, jobId: string): Promise<ImportJobDto> {
  const [job] = await getDb()
    .select()
    .from(importJobs)
    .where(
      and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), isNull(importJobs.deletedAt)),
    )
    .limit(1);
  if (!job) {
    throw importJobNotFound();
  }
  return toImportJobDto(job);
}

/**
 * Resets a failed/cancelled task to queued and re-enqueues the same task and
 * document, preserving the original source file and identifiers.
 */
export async function retryImportJob(userId: string, jobId: string): Promise<ImportJobDto> {
  const updated = await getDb().transaction(async (tx) => {
    const job = await lockOwnedJob(tx, userId, jobId);
    if (job.status !== 'failed' && job.status !== 'cancelled') {
      throw importNotRetryable();
    }
    const [kb] = await tx
      .select({ id: knowledgeBases.id, embeddingModelId: knowledgeBases.embeddingModelId })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.id, job.kbId),
          eq(knowledgeBases.userId, userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      )
      .limit(1)
      .for('share');
    if (!kb) {
      throw new AppError({
        code: 'KB_NOT_FOUND',
        message: '知识库不存在或已被删除',
        status: 404,
      });
    }
    assertKbEmbeddingConfigured({
      id: kb.id,
      embeddingModelId: kb.embeddingModelId,
      settingsJson: null,
    });

    let resetStage: 'upload' | 'parse' | 'embed' = 'upload';
    if (
      job.sourceType === 'upload' ||
      job.sourceType === 'url' ||
      job.sourceType === 'custom_text'
    ) {
      if (!job.documentId) {
        throw new AppError({
          code: 'DOCUMENT_NOT_FOUND',
          message: '资料不存在或已被删除',
          status: 404,
        });
      }
      const [doc] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.id, job.documentId), eq(documents.userId, userId)))
        .limit(1)
        .for('update');
      const hasSource =
        doc &&
        (job.sourceType === 'upload'
          ? Boolean(doc.ossKey)
          : job.sourceType === 'url'
            ? Boolean(doc.sourceRef)
            : Boolean((doc.rawText ?? '').trim()));
      if (!doc || !hasSource) {
        throw new AppError({
          code: 'DOCUMENT_NOT_FOUND',
          message: '资料不存在或已被删除',
          status: 404,
        });
      }
      await tx.delete(chunks).where(and(eq(chunks.userId, userId), eq(chunks.documentId, doc.id)));
      await tx
        .update(documents)
        .set({
          deletedAt: null,
          status: 'pending',
          errorCode: null,
          errorMessage: null,
          chunkCount: 0,
          ...(job.sourceType === 'upload' || job.sourceType === 'url' ? { rawText: null } : {}),
        })
        .where(and(eq(documents.id, doc.id), eq(documents.userId, userId)));
      resetStage = job.sourceType === 'upload' ? 'upload' : 'parse';
    } else if (job.sourceType === 'reindex') {
      if (!job.documentId) {
        throw new AppError({
          code: 'DOCUMENT_NOT_FOUND',
          message: '资料不存在或已被删除',
          status: 404,
        });
      }
      const snapshot = parseReindexSnapshot(job.reindexSnapshotJson);
      if (!snapshot) {
        throw new AppError({
          code: 'CONFLICT',
          message: '重建任务状态快照缺失，无法重试',
          status: 409,
        });
      }
      const [doc] = await tx
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, job.documentId),
            eq(documents.userId, userId),
            isNull(documents.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!doc) {
        throw new AppError({
          code: 'DOCUMENT_NOT_FOUND',
          message: '资料不存在或已被删除',
          status: 404,
        });
      }
      const [conflicting] = await tx
        .select({ id: importJobs.id })
        .from(importJobs)
        .where(
          and(
            eq(importJobs.userId, userId),
            eq(importJobs.documentId, doc.id),
            ne(importJobs.id, job.id),
            inArray(importJobs.status, ['queued', 'running']),
            isNull(importJobs.deletedAt),
          ),
        )
        .limit(1);
      if (conflicting) {
        throw new AppError({
          code: 'CONFLICT',
          message: '资料已有进行中的导入或重建任务',
          status: 409,
        });
      }
      if (snapshot.mode === 'document') {
        await prepareDocumentReindexRetry(tx, {
          userId,
          documentId: doc.id,
          parseConfig: snapshot.target_parse_config,
        });
        resetStage = 'parse';
      } else {
        const [chunk] = await tx
          .select({ id: chunks.id })
          .from(chunks)
          .where(
            and(
              eq(chunks.id, snapshot.chunk_id),
              eq(chunks.userId, userId),
              eq(chunks.documentId, doc.id),
              isNull(chunks.deletedAt),
            ),
          )
          .limit(1)
          .for('update');
        if (!chunk) {
          throw new AppError({
            code: 'CHUNK_NOT_FOUND',
            message: '分块不存在或已被删除',
            status: 404,
          });
        }
        await prepareChunkRebuildRetry(tx, {
          userId,
          chunkId: snapshot.chunk_id,
          contentHash: snapshot.content_hash,
        });
        resetStage = 'embed';
      }
    }

    const [reset] = await tx
      .update(importJobs)
      .set({
        status: 'queued',
        stage: resetStage,
        progress: 0,
        retryCount: 0,
        errorCode: null,
        errorMessage: null,
        startedAt: null,
        finishedAt: null,
      })
      .where(and(eq(importJobs.id, job.id), eq(importJobs.userId, userId)))
      .returning();
    if (!reset) {
      throw importJobNotFound();
    }
    return reset;
  });

  await enqueueImportJob(updated.id, undefined, { replaceExisting: true });
  getLogger().info({
    event: 'import.retry',
    msg: 'failed or cancelled import job re-queued',
    actor_user_id: userId,
    job_id: updated.id,
    document_id: updated.documentId,
  });
  return toImportJobDto(updated);
}

/**
 * Cancels a queued/running task before its index commit, aborts upstream work,
 * rolls back unindexed output and broadcasts a worker cancellation signal.
 */
export async function cancelImportJob(userId: string, jobId: string): Promise<ImportJobDto> {
  const outcome = await getDb().transaction(async (tx) => {
    const job = await lockOwnedJob(tx, userId, jobId);
    if (job.status !== 'queued' && job.status !== 'running') {
      throw importNotCancellable();
    }
    const now = new Date();
    if (job.documentId && (job.sourceType === 'upload' || job.sourceType === 'url')) {
      const [doc] = await tx
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.id, job.documentId),
            eq(documents.userId, userId),
            isNull(documents.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      // First imports never expose partial chunks: soft-delete the unindexed
      // document (kept for manual retry) and any uncommitted rows.
      if (doc && doc.status !== 'indexed') {
        await tx
          .update(chunks)
          .set({ deletedAt: now })
          .where(
            and(eq(chunks.userId, userId), eq(chunks.documentId, doc.id), isNull(chunks.deletedAt)),
          );
        await tx
          .update(documents)
          .set({ deletedAt: now })
          .where(and(eq(documents.id, doc.id), eq(documents.userId, userId)));
      }
    } else if (job.documentId && job.sourceType === 'reindex') {
      const snapshot = parseReindexSnapshot(job.reindexSnapshotJson);
      if (snapshot?.mode === 'document') {
        await restoreDocumentReindexState(tx, {
          userId,
          documentId: job.documentId,
          snapshot,
          jobErrorCode: null,
          jobErrorMessage: null,
        });
      }
      // Edited chunk jobs keep the new text: the chunk stays stale (not
      // searchable) until a later rebuild succeeds.
    }
    const [cancelled] = await tx
      .update(importJobs)
      .set({
        status: 'cancelled',
        errorCode: null,
        errorMessage: null,
        finishedAt: now,
      })
      .where(and(eq(importJobs.id, job.id), eq(importJobs.userId, userId)))
      .returning();
    if (!cancelled) {
      throw importJobNotFound();
    }
    return { job: cancelled, wasQueued: job.status === 'queued' };
  });

  if (outcome.wasQueued) {
    try {
      await removeImportJob(outcome.job.id);
    } catch {
      getLogger().warn({
        event: 'import.cancel_remove_failed',
        msg: 'failed to remove queued BullMQ job; worker will observe cancelled state',
        job_id: outcome.job.id,
      });
    }
  }
  await publishImportCancellation(outcome.job.id);
  getLogger().info({
    event: 'import.cancel',
    msg: 'import job cancelled',
    actor_user_id: userId,
    job_id: outcome.job.id,
    document_id: outcome.job.documentId,
  });
  return toImportJobDto(outcome.job);
}
