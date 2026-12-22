import 'server-only';
import { UnrecoverableError, Worker } from 'bullmq';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { documents, importJobs } from '@/lib/db/schema';
import { getLogger } from '@/lib/logger';
import { sanitizeWorkerError } from './worker_errors';
import {
  ImportProcessingFailure,
  processImportJob,
  type ProcessImportJobOutcome,
} from './import_processor';
import {
  IMPORT_JOB_NAME,
  IMPORT_QUEUE_NAME,
  IMPORT_RETRY_DELAYS_MS,
  createImportCancelSubscriber,
  recoverQueuedImportJobs,
  type ImportCancelSubscription,
  type ImportJobPayload,
} from './queue';

export interface ImportWorkerHandle {
  worker: Worker<ImportJobPayload>;
  close(): Promise<void>;
}

export interface CreateImportWorkerOptions {
  concurrency?: number;
  startRecovery?: boolean;
  recoverIntervalMs?: number;
  requestId?: string;
}

function retryDelay(attemptsMade: number): number {
  const index = Math.max(0, Math.min(IMPORT_RETRY_DELAYS_MS.length - 1, attemptsMade - 1));
  return IMPORT_RETRY_DELAYS_MS[index] ?? 1500;
}

async function persistFallbackFailure(jobId: string): Promise<void> {
  try {
    const [row] = await getDb()
      .select({
        userId: importJobs.userId,
        documentId: importJobs.documentId,
        status: importJobs.status,
      })
      .from(importJobs)
      .where(eq(importJobs.id, jobId))
      .limit(1);
    if (!row || (row.status !== 'queued' && row.status !== 'running')) {
      return;
    }
    const message = '导入处理失败，请稍后重试';
    await getDb()
      .update(importJobs)
      .set({
        status: 'failed',
        errorCode: 'IMPORT_FAILED',
        errorMessage: message,
        finishedAt: new Date(),
      })
      .where(
        and(
          eq(importJobs.id, jobId),
          inArray(importJobs.status, ['queued', 'running']),
          isNull(importJobs.deletedAt),
        ),
      );
    if (row.documentId) {
      await getDb()
        .update(documents)
        .set({ status: 'failed', errorCode: 'IMPORT_FAILED', errorMessage: message })
        .where(
          and(
            eq(documents.id, row.documentId),
            eq(documents.userId, row.userId),
            isNull(documents.deletedAt),
          ),
        );
    }
  } catch {
    getLogger().error({
      event: 'import.failure_persist_failed',
      msg: 'failed to persist final import failure state',
      job_id: jobId,
    });
  }
}

/**
 * Creates a real BullMQ Worker consuming document import jobs.
 *
 * Retries use BullMQ attempts=3 with custom 500ms/1500ms backoff; the third
 * failure or any non-retryable domain failure is converted to an
 * UnrecoverableError. Cancellation signals abort the active embedding request
 * and database state remains the source of truth.
 */
export async function createImportWorker(
  options: CreateImportWorkerOptions = {},
): Promise<ImportWorkerHandle> {
  const config = getServerConfig();
  const controllers = new Map<string, AbortController>();
  const subscription: ImportCancelSubscription = await createImportCancelSubscriber((jobId) => {
    controllers.get(jobId)?.abort();
  });
  let recoveryTimer: NodeJS.Timeout | undefined;

  const worker = new Worker<ImportJobPayload>(
    IMPORT_QUEUE_NAME,
    async (job): Promise<ProcessImportJobOutcome> => {
      if (job.name !== IMPORT_JOB_NAME || !job.data?.jobId) {
        throw new UnrecoverableError('Invalid import job payload');
      }
      const jobId = job.data.jobId;
      const controller = new AbortController();
      controllers.set(jobId, controller);
      try {
        return await processImportJob({
          jobId,
          attempt: job.attemptsMade,
          signal: controller.signal,
          ...(job.data.requestId ? { requestId: job.data.requestId } : {}),
        });
      } catch (error) {
        if (error instanceof ImportProcessingFailure) {
          if (!error.retryable || error.finalAttempt) {
            throw new UnrecoverableError(error.message);
          }
          throw new Error(error.message);
        }
        getLogger().error({
          event: 'import.unexpected_worker_error',
          msg: 'unexpected error while processing import job',
          request_id: job.data.requestId,
          job_id: jobId,
          attempt: job.attemptsMade + 1,
        });
        throw new UnrecoverableError('导入处理失败，请稍后重试');
      } finally {
        controllers.delete(jobId);
      }
    },
    {
      connection: {
        url: config.redisUrl,
        maxRetriesPerRequest: null,
        enableOfflineQueue: true,
        connectTimeout: 3_000,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
      },
      concurrency: options.concurrency ?? 2,
      lockDuration: 120_000,
      settings: {
        backoffStrategy: retryDelay,
      },
    },
  );
  worker.on('error', () => {
    getLogger().warn({
      event: 'import.worker_error',
      msg: 'import worker connection error',
    });
  });
  worker.on('completed', (job, result) => {
    getLogger().info({
      event: 'import.job_completed',
      msg: 'import worker completed job',
      job_id: job.data.jobId,
      status: result?.status ?? 'succeeded',
    });
  });
  worker.on('failed', (job, error) => {
    if (!job?.data?.jobId) {
      return;
    }
    const maxAttempts = job.opts.attempts ?? 1;
    const isFinal =
      error instanceof UnrecoverableError ||
      error.name === 'UnrecoverableError' ||
      job.attemptsMade >= maxAttempts;
    if (!isFinal) {
      return;
    }
    getLogger().warn({
      event: 'import.job_bullmq_failed',
      msg: 'import job exhausted BullMQ attempts',
      job_id: job.data.jobId,
      attempts_made: job.attemptsMade,
      error_name: error.name,
    });
    void persistFallbackFailure(job.data.jobId);
    const message = sanitizeWorkerError(error);
    if (message) {
      getLogger().warn({
        event: 'import.job_failure_summary',
        msg: 'import job final error summary',
        job_id: job.data.jobId,
        error_name: error.name,
      });
    }
  });

  if (options.startRecovery !== false) {
    const recover = async () => {
      try {
        await recoverQueuedImportJobs({ requestId: options.requestId });
      } catch {
        getLogger().warn({
          event: 'import.queue_recovery_failed',
          msg: 'failed to recover queued import jobs',
        });
      }
    };
    void recover();
    const intervalMs = options.recoverIntervalMs ?? 30_000;
    recoveryTimer = setInterval(() => {
      void recover();
    }, intervalMs);
    recoveryTimer.unref?.();
  }

  return {
    worker,
    async close() {
      if (recoveryTimer) {
        clearInterval(recoveryTimer);
      }
      try {
        await worker.close();
      } catch {
        // Ignore shutdown errors.
      }
      await subscription.close();
    },
  };
}
