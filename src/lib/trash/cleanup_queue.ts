import 'server-only';
import { Queue } from 'bullmq';
import { getServerConfig } from '@/lib/config/server';
import { getLogger } from '@/lib/logger';

export const CLEANUP_QUEUE_NAME = 'ragbase-trash-cleanup';
export const CLEANUP_JOB_NAME = 'cleanup-resource';

/** Delays (ms) after the first and second failed cleanup attempt. */
export const CLEANUP_RETRY_DELAYS_MS = [500, 1500] as const;
export const CLEANUP_MAX_ATTEMPTS = 3;

export interface CleanupJobPayload {
  jobId: string;
  requestId?: string;
}

let producerQueue: Queue<CleanupJobPayload> | undefined;

function producerConnectionOptions() {
  const url = getServerConfig().redisUrl;
  return {
    url,
    maxRetriesPerRequest: 1 as const,
    enableOfflineQueue: false,
    connectTimeout: 3_000,
    retryStrategy: (times: number) => (times > 1 ? null : 100),
  };
}

function getCleanupQueue(): Queue<CleanupJobPayload> {
  if (!producerQueue) {
    producerQueue = new Queue<CleanupJobPayload>(CLEANUP_QUEUE_NAME, {
      connection: producerConnectionOptions(),
      defaultJobOptions: {
        attempts: CLEANUP_MAX_ATTEMPTS,
        backoff: { type: 'cleanupRetry', delay: CLEANUP_RETRY_DELAYS_MS[0] },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      },
    });
    producerQueue.on('error', () => {});
  }
  return producerQueue;
}

async function removeExistingCleanupJob(
  queue: Queue<CleanupJobPayload>,
  jobId: string,
): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const existing = await queue.getJob(jobId);
    if (!existing) {
      return;
    }
    try {
      await existing.remove();
      return;
    } catch (error) {
      if (Date.now() >= deadline) {
        throw error;
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
    }
  }
}

/**
 * Adds one deterministic BullMQ job for a persisted cleanup_jobs row.
 *
 * Callers should treat enqueue failure as recoverable: the database row stays
 * queued and the recovery scan re-publishes it.
 */
export async function enqueueCleanupJob(
  jobId: string,
  requestId?: string,
  options: { replaceExisting?: boolean } = {},
): Promise<void> {
  try {
    const queue = getCleanupQueue();
    if (options.replaceExisting) {
      await removeExistingCleanupJob(queue, jobId);
    }
    await queue.add(CLEANUP_JOB_NAME, { jobId, ...(requestId ? { requestId } : {}) }, { jobId });
  } catch (error) {
    getLogger().warn({
      event: 'trash.cleanup_enqueue_failed',
      msg: 'failed to enqueue cleanup job; queued database row is preserved for recovery',
      job_id: jobId,
    });
    throw error;
  }
}

/** Enqueues persisted cleanup rows best-effort after the DB commit. */
export async function enqueueCleanupJobsBestEffort(
  jobIds: readonly string[],
  requestId?: string,
): Promise<number> {
  let enqueued = 0;
  for (const jobId of jobIds) {
    try {
      await enqueueCleanupJob(jobId, requestId);
      enqueued += 1;
    } catch {
      // Row remains queued; the recovery scan will publish it later.
    }
  }
  return enqueued;
}

/** Closes the shared producer queue connection. */
export async function closeCleanupQueue(): Promise<void> {
  const current = producerQueue;
  producerQueue = undefined;
  if (current) {
    try {
      await current.close();
    } catch {
      // Ignore close errors during shutdown.
    }
  }
}

/** Empties the cleanup queue; intended only for isolated integration tests. */
export async function obliterateCleanupQueueForTests(): Promise<void> {
  const queue = getCleanupQueue();
  try {
    await queue.obliterate({ force: true });
  } catch {
    // Empty queues may raise if keys do not exist.
  }
}
