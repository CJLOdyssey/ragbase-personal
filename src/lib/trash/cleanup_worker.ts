import 'server-only';
import { UnrecoverableError, Worker } from 'bullmq';
import { getServerConfig } from '@/lib/config/server';
import { getLogger } from '@/lib/logger';
import { createPrivateObjectStorage, type PrivateObjectStorage } from '@/lib/ingestion/storage';
import { recoverQueuedCleanupJobs } from './cleanup_jobs';
import {
  CleanupProcessingFailure,
  processCleanupJob,
  type ProcessCleanupJobOutcome,
} from './cleanup_processor';
import {
  CLEANUP_JOB_NAME,
  CLEANUP_QUEUE_NAME,
  CLEANUP_RETRY_DELAYS_MS,
  type CleanupJobPayload,
} from './cleanup_queue';

export interface CleanupWorkerHandle {
  worker: Worker<CleanupJobPayload>;
  close(): Promise<void>;
}

export interface CreateCleanupWorkerOptions {
  concurrency?: number;
  startRecovery?: boolean;
  recoverIntervalMs?: number;
  requestId?: string;
  /** Overrides the storage boundary for controlled failure-injection tests. */
  storage?: PrivateObjectStorage;
}

function retryDelay(attemptsMade: number): number {
  const index = Math.max(0, Math.min(CLEANUP_RETRY_DELAYS_MS.length - 1, attemptsMade - 1));
  return CLEANUP_RETRY_DELAYS_MS[index] ?? 1500;
}

/**
 * Creates a real BullMQ Worker consuming durable trash cleanup jobs.
 *
 * Retries use attempts=3 with 500ms/1500ms backoff. Final or non-retryable
 * failures become UnrecoverableError so BullMQ stops immediately; the durable
 * cleanup_jobs row keeps the failure for the next scheduled sweep.
 */
export async function createCleanupWorker(
  options: CreateCleanupWorkerOptions = {},
): Promise<CleanupWorkerHandle> {
  const config = getServerConfig();
  const storage = options.storage ?? createPrivateObjectStorage(config);
  let recoveryTimer: NodeJS.Timeout | undefined;

  const worker = new Worker<CleanupJobPayload>(
    CLEANUP_QUEUE_NAME,
    async (job): Promise<ProcessCleanupJobOutcome> => {
      if (job.name !== CLEANUP_JOB_NAME || !job.data?.jobId) {
        throw new UnrecoverableError('Invalid cleanup job payload');
      }
      try {
        return await processCleanupJob(
          {
            jobId: job.data.jobId,
            attempt: job.attemptsMade,
            ...(job.data.requestId ? { requestId: job.data.requestId } : {}),
          },
          { storage },
        );
      } catch (error) {
        if (error instanceof CleanupProcessingFailure) {
          if (!error.retryable || error.finalAttempt) {
            throw new UnrecoverableError(error.message);
          }
          throw new Error(error.message);
        }
        getLogger().error({
          event: 'trash.cleanup_unexpected_worker_error',
          msg: 'unexpected error while processing cleanup job',
          job_id: job.data.jobId,
          request_id: job.data.requestId,
          attempt: job.attemptsMade + 1,
        });
        throw error;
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
      concurrency: options.concurrency ?? 1,
      lockDuration: 120_000,
      settings: {
        backoffStrategy: retryDelay,
      },
    },
  );
  worker.on('error', () => {
    getLogger().warn({
      event: 'trash.cleanup_worker_error',
      msg: 'cleanup worker connection error',
    });
  });
  worker.on('completed', (job, result) => {
    getLogger().info({
      event: 'trash.cleanup_succeeded',
      msg: 'cleanup worker completed job',
      job_id: job.data.jobId,
      resource_type: result?.resourceType,
      resource_id: result?.resourceId,
      status: result?.status ?? 'succeeded',
      deleted_object_count: result?.deletedObjectCount ?? 0,
    });
  });
  worker.on('failed', (job, error) => {
    if (!job?.data?.jobId) {
      return;
    }
    const maxAttempts = job.opts.attempts ?? 1;
    const finalFailure =
      error instanceof UnrecoverableError ||
      error.name === 'UnrecoverableError' ||
      job.attemptsMade >= maxAttempts;
    if (!finalFailure) {
      return;
    }
    getLogger().warn({
      event: 'trash.cleanup_bullmq_failed',
      msg: 'cleanup job exhausted BullMQ attempts',
      job_id: job.data.jobId,
      attempts_made: job.attemptsMade,
      error_name: error.name,
    });
  });

  if (options.startRecovery !== false) {
    const recover = async () => {
      try {
        await recoverQueuedCleanupJobs({ requestId: options.requestId });
      } catch {
        getLogger().warn({
          event: 'trash.cleanup_queue_recovery_failed',
          msg: 'failed to recover queued cleanup jobs',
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
    },
  };
}
