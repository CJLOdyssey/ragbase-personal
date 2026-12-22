import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { chunks, documents, importJobs, knowledgeBases } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { toImportJobDto } from './documents';
import type { ImportJobDto } from './validation';
import { enqueueImportJob, publishImportCancellation, removeImportJob } from './queue';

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
      .select({ id: knowledgeBases.id })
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

    if (job.sourceType === 'upload') {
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
      if (!doc || !doc.ossKey) {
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
          rawText: null,
        })
        .where(and(eq(documents.id, doc.id), eq(documents.userId, userId)));
    }

    const [reset] = await tx
      .update(importJobs)
      .set({
        status: 'queued',
        stage: 'upload',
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
    if (job.documentId && job.sourceType === 'upload') {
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
