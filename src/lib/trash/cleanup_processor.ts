import 'server-only';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import {
  chunks,
  cleanupJobs,
  collections,
  documents,
  importJobs,
  knowledgeBases,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { removeImportJob } from '@/lib/ingestion/queue';
import type { PrivateObjectStorage } from '@/lib/ingestion/storage';
import { getLogger } from '@/lib/logger';
import { parseCleanupResourcePayload } from './cleanup_jobs';
import { CLEANUP_MAX_ATTEMPTS } from './cleanup_queue';

type CleanupJobRow = typeof cleanupJobs.$inferSelect;

export interface ProcessCleanupJobInput {
  jobId: string;
  attempt: number;
  requestId?: string;
}

export interface ProcessCleanupJobOutcome {
  jobId: string;
  status: 'succeeded' | 'skipped';
  resourceType?: string;
  resourceId?: string;
  deletedObjectCount: number;
}

export interface CleanupProcessorOptions {
  storage: PrivateObjectStorage;
}

/** Domain failure carrying safe retry decisions for BullMQ. */
export class CleanupProcessingFailure extends Error {
  readonly retryable: boolean;
  readonly finalAttempt: boolean;

  constructor(message: string, options: { retryable: boolean; finalAttempt: boolean }) {
    super(message);
    this.name = 'CleanupProcessingFailure';
    this.retryable = options.retryable;
    this.finalAttempt = options.finalAttempt;
  }
}

function safeFailureMessage(error: unknown): string {
  if (error instanceof CleanupProcessingFailure) {
    return error.message;
  }
  if (error instanceof AppError && error.code === 'CLEANUP_FAILED') {
    return error.message;
  }
  return '清理任务执行失败，请稍后重试';
}

async function markRunning(jobId: string, attempt: number): Promise<CleanupJobRow | null> {
  return getDb().transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(cleanupJobs)
      .where(eq(cleanupJobs.id, jobId))
      .limit(1)
      .for('update');
    if (!job) {
      return null;
    }
    if (job.status === 'succeeded' || job.status === 'failed') {
      return null;
    }
    const [updated] = await tx
      .update(cleanupJobs)
      .set({
        status: 'running',
        retryCount: Math.max(0, Math.min(2, attempt)),
        errorCode: null,
        errorMessage: null,
        startedAt: job.startedAt ?? new Date(),
      })
      .where(eq(cleanupJobs.id, jobId))
      .returning();
    return updated ?? null;
  });
}

async function recordFailure(
  job: CleanupJobRow,
  attempt: number,
  error: unknown,
): Promise<CleanupProcessingFailure> {
  const cause = error instanceof CleanupProcessingFailure ? error : null;
  const finalAttempt = cause ? !cause.retryable || cause.finalAttempt : false;
  const message = safeFailureMessage(error);
  const exhausted = finalAttempt || attempt + 1 >= CLEANUP_MAX_ATTEMPTS;
  const retryCount = Math.min(2, attempt + 1);
  try {
    await getDb()
      .update(cleanupJobs)
      .set({
        status: exhausted ? 'failed' : 'running',
        retryCount,
        errorCode: 'CLEANUP_FAILED',
        errorMessage: message,
        finishedAt: exhausted ? new Date() : null,
      })
      .where(and(eq(cleanupJobs.id, job.id), inArray(cleanupJobs.status, ['queued', 'running'])));
  } catch {
    getLogger().error({
      event: 'trash.cleanup_failure_persist_failed',
      msg: 'failed to persist cleanup job failure state',
      job_id: job.id,
      attempt: attempt + 1,
    });
  }
  if (exhausted) {
    getLogger().warn({
      event: 'trash.cleanup_failed',
      msg: 'cleanup job failed after bounded attempts',
      job_id: job.id,
      actor_user_id: job.userId,
      resource_type: job.resourceType,
      resource_id: job.resourceId,
      attempt: attempt + 1,
      retry_count: retryCount,
      error_code: 'CLEANUP_FAILED',
    });
  } else {
    getLogger().warn({
      event: 'trash.cleanup_retry_scheduled',
      msg: 'cleanup job failed; BullMQ will retry',
      job_id: job.id,
      actor_user_id: job.userId,
      resource_type: job.resourceType,
      resource_id: job.resourceId,
      attempt: attempt + 1,
      retry_count: retryCount,
      error_code: 'CLEANUP_FAILED',
    });
  }
  return new CleanupProcessingFailure(message, {
    retryable: cause?.retryable ?? true,
    finalAttempt: exhausted,
  });
}

async function deleteStorageKey(options: {
  storage: PrivateObjectStorage;
  ossKey: string;
}): Promise<void> {
  try {
    await options.storage.deleteObject(options.ossKey);
  } catch {
    throw new CleanupProcessingFailure('对象存储清理失败，稍后自动重试', {
      retryable: true,
      finalAttempt: false,
    });
  }
}

async function removeImportJobsBestEffort(importJobIds: readonly string[]): Promise<void> {
  let failed = 0;
  for (const id of importJobIds) {
    try {
      await removeImportJob(id);
    } catch {
      failed += 1;
    }
  }
  if (failed > 0) {
    getLogger().warn({
      event: 'trash.import_job_remove_failed',
      msg: 'failed to remove queued import job references after knowledge base purge',
      failed_count: failed,
    });
  }
}

async function processKnowledgeBaseCleanup(
  job: CleanupJobRow,
  options: CleanupProcessorOptions & { attempt: number },
): Promise<ProcessCleanupJobOutcome> {
  const db = getDb();
  const docRows = await db
    .select({ ossKey: documents.ossKey })
    .from(documents)
    .where(
      and(
        eq(documents.userId, job.userId),
        eq(documents.kbId, job.resourceId),
        isNotNull(documents.ossKey),
      ),
    );
  const keys = Array.from(
    new Set(docRows.map((row) => row.ossKey).filter((key): key is string => Boolean(key))),
  );
  for (const ossKey of keys) {
    await deleteStorageKey({ storage: options.storage, ossKey });
  }

  const importJobRows = await db
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(and(eq(importJobs.userId, job.userId), eq(importJobs.kbId, job.resourceId)));
  const importJobIds = importJobRows.map((row) => row.id);

  await db.transaction(async (tx) => {
    const [kb] = await tx
      .select({ id: knowledgeBases.id, status: knowledgeBases.status })
      .from(knowledgeBases)
      .where(and(eq(knowledgeBases.id, job.resourceId), eq(knowledgeBases.userId, job.userId)))
      .limit(1)
      .for('update');
    if (kb && kb.status !== 'deleting') {
      throw new CleanupProcessingFailure('知识库状态不满足彻底删除条件', {
        retryable: false,
        finalAttempt: true,
      });
    }
    if (kb) {
      await tx
        .delete(importJobs)
        .where(and(eq(importJobs.userId, job.userId), eq(importJobs.kbId, job.resourceId)));
      await tx
        .delete(chunks)
        .where(and(eq(chunks.userId, job.userId), eq(chunks.kbId, job.resourceId)));
      await tx
        .delete(documents)
        .where(and(eq(documents.userId, job.userId), eq(documents.kbId, job.resourceId)));
      await tx
        .delete(collections)
        .where(and(eq(collections.userId, job.userId), eq(collections.kbId, job.resourceId)));
      await tx
        .delete(knowledgeBases)
        .where(
          and(
            eq(knowledgeBases.id, job.resourceId),
            eq(knowledgeBases.userId, job.userId),
            eq(knowledgeBases.status, 'deleting'),
          ),
        );
    }
    const updated = await tx
      .update(cleanupJobs)
      .set({
        status: 'succeeded',
        retryCount: Math.min(2, options.attempt),
        errorCode: null,
        errorMessage: null,
        finishedAt: new Date(),
      })
      .where(and(eq(cleanupJobs.id, job.id), inArray(cleanupJobs.status, ['queued', 'running'])))
      .returning({ id: cleanupJobs.id });
    if (updated.length === 0) {
      throw new CleanupProcessingFailure('清理任务状态已变化', {
        retryable: false,
        finalAttempt: true,
      });
    }
  });
  await removeImportJobsBestEffort(importJobIds);
  return {
    jobId: job.id,
    status: 'succeeded',
    resourceType: job.resourceType,
    resourceId: job.resourceId,
    deletedObjectCount: keys.length,
  };
}

async function processDocumentCleanup(
  job: CleanupJobRow,
  options: CleanupProcessorOptions & { attempt: number },
): Promise<ProcessCleanupJobOutcome> {
  const { ossKey } = parseCleanupResourcePayload(job.payloadJson);
  let deletedObjectCount = 0;
  if (ossKey) {
    await deleteStorageKey({ storage: options.storage, ossKey });
    deletedObjectCount = 1;
  }
  const updated = await getDb()
    .update(cleanupJobs)
    .set({
      status: 'succeeded',
      retryCount: Math.min(2, options.attempt),
      errorCode: null,
      errorMessage: null,
      finishedAt: new Date(),
    })
    .where(and(eq(cleanupJobs.id, job.id), inArray(cleanupJobs.status, ['queued', 'running'])))
    .returning({ id: cleanupJobs.id });
  if (updated.length === 0) {
    throw new CleanupProcessingFailure('清理任务状态已变化', {
      retryable: false,
      finalAttempt: true,
    });
  }
  return {
    jobId: job.id,
    status: 'succeeded',
    resourceType: job.resourceType,
    resourceId: job.resourceId,
    deletedObjectCount,
  };
}

/**
 * Processes one durable cleanup job idempotently.
 *
 * Storage deletion happens outside the database transaction. A storage failure
 * keeps the `deleting` resource and cleanup row retryable up to three attempts;
 * after the final attempt the row stays `failed` for the next scheduled sweep.
 */
export async function processCleanupJob(
  input: ProcessCleanupJobInput,
  options: CleanupProcessorOptions,
): Promise<ProcessCleanupJobOutcome> {
  const job = await markRunning(input.jobId, input.attempt);
  if (!job) {
    return {
      jobId: input.jobId,
      status: 'skipped',
      deletedObjectCount: 0,
    };
  }
  try {
    if (job.resourceType === 'knowledge_base') {
      return await processKnowledgeBaseCleanup(job, { ...options, attempt: input.attempt });
    }
    if (job.resourceType === 'document') {
      return await processDocumentCleanup(job, { ...options, attempt: input.attempt });
    }
    throw new CleanupProcessingFailure('不支持的清理资源类型', {
      retryable: false,
      finalAttempt: true,
    });
  } catch (error) {
    const failure = await recordFailure(job, input.attempt, error);
    throw failure;
  }
}
