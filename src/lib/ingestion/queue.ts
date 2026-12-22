import 'server-only';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { and, asc, eq, inArray, isNull, lt } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { importJobs } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis/client';

export const IMPORT_QUEUE_NAME = 'ragbase-document-import';
export const IMPORT_JOB_NAME = 'process-document';
export const IMPORT_CANCEL_CHANNEL = 'ragbase:import:cancel';

export interface ImportJobPayload {
  jobId: string;
  requestId?: string;
}

/** Delays (ms) after the first and second failed attempt; no delay after the third. */
export const IMPORT_RETRY_DELAYS_MS = [500, 1500] as const;
export const IMPORT_MAX_ATTEMPTS = 3;

let producerQueue: Queue<ImportJobPayload> | undefined;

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

function queueUnavailable(cause?: unknown): AppError {
  return new AppError({
    code: 'QUEUE_UNAVAILABLE',
    message: '任务队列暂不可用，任务已保留为排队状态，请稍后重试',
    status: 503,
    cause,
  });
}

function getImportQueue(): Queue<ImportJobPayload> {
  if (!producerQueue) {
    producerQueue = new Queue<ImportJobPayload>(IMPORT_QUEUE_NAME, {
      connection: producerConnectionOptions(),
      defaultJobOptions: {
        attempts: IMPORT_MAX_ATTEMPTS,
        backoff: { type: 'importRetry', delay: IMPORT_RETRY_DELAYS_MS[0] },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      },
    });
    // Prevent Redis connection errors from surfacing as unhandled EventEmitter errors.
    producerQueue.on('error', () => {});
  }
  return producerQueue;
}

async function removeExistingImportJob(
  queue: Queue<ImportJobPayload>,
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
      // A cancelled worker's old BullMQ job may still be active for a short
      // moment while it observes abort; wait until it finishes, then replace it.
      if (Date.now() >= deadline) {
        throw error;
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
    }
  }
}

/**
 * Adds one deterministic BullMQ job for an import job ID. When replacing a
 * failed/cancelled/completed job, the stale BullMQ record is removed first so
 * BullMQ does not silently return the old job instead of scheduling a new run.
 */
export async function enqueueImportJob(
  jobId: string,
  requestId?: string,
  options: { replaceExisting?: boolean } = {},
): Promise<void> {
  try {
    const queue = getImportQueue();
    if (options.replaceExisting) {
      await removeExistingImportJob(queue, jobId);
    }
    await queue.add(IMPORT_JOB_NAME, { jobId, ...(requestId ? { requestId } : {}) }, { jobId });
  } catch (error) {
    getLogger().warn({
      event: 'import.enqueue_failed',
      msg: 'failed to enqueue import job; queued database row is preserved for recovery',
      job_id: jobId,
    });
    throw queueUnavailable(error);
  }
}

/**
 * Enqueues only IDs whose database row is still queued. Used after upload
 * commit and replay so completed jobs are not re-run.
 */
export async function enqueueQueuedImportJobs(
  jobIds: readonly string[],
  requestId?: string,
): Promise<number> {
  if (jobIds.length === 0) {
    return 0;
  }
  const rows = await getDb()
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.status, 'queued'),
        isNull(importJobs.deletedAt),
        inArray(importJobs.id, [...jobIds]),
      ),
    )
    .orderBy(asc(importJobs.createdAt), asc(importJobs.id));
  let count = 0;
  for (const row of rows) {
    await enqueueImportJob(row.id, requestId);
    count += 1;
  }
  return count;
}

/** Removes a queued/waiting/completed BullMQ job by deterministic job ID. */
export async function removeImportJob(jobId: string): Promise<void> {
  const queue = getImportQueue();
  const job = await queue.getJob(jobId);
  if (job) {
    await job.remove().catch(() => {});
  }
}

/** Broadcasts a cancellation signal to workers handling active jobs. */
export async function publishImportCancellation(jobId: string): Promise<void> {
  try {
    const redis = await getRedis();
    await redis.publish(IMPORT_CANCEL_CHANNEL, jobId);
  } catch {
    getLogger().warn({
      event: 'import.cancel_publish_failed',
      msg: 'failed to publish cancellation signal; worker will observe cancelled database state',
      job_id: jobId,
    });
  }
}

export interface ImportCancelSubscription {
  close(): Promise<void>;
}

/**
 * Subscribes a worker process to cancellation signals from the web process.
 * Callers register per-job abort controllers on the returned subscription.
 */
export async function createImportCancelSubscriber(
  onCancel: (jobId: string) => void,
): Promise<ImportCancelSubscription> {
  const client = new Redis(getServerConfig().redisUrl, {
    maxRetriesPerRequest: null,
    connectTimeout: 3_000,
    retryStrategy: (times) => Math.min(times * 200, 2_000),
  });
  client.on('error', () => {});
  await client.subscribe(IMPORT_CANCEL_CHANNEL);
  client.on('message', (channel, message) => {
    if (channel === IMPORT_CANCEL_CHANNEL && message) {
      onCancel(message);
    }
  });
  return {
    async close() {
      try {
        await client.unsubscribe(IMPORT_CANCEL_CHANNEL);
      } catch {
        // Connection may already be closed.
      }
      client.disconnect();
    },
  };
}

/**
 * Re-enqueues queued database rows that have no waiting/active BullMQ job.
 * This recovers tasks whose upload/retry enqueue failed after DB commit.
 */
export async function recoverQueuedImportJobs(
  options: {
    limit?: number;
    staleBefore?: Date;
    requestId?: string;
  } = {},
): Promise<number> {
  const limit = Math.max(1, Math.min(500, options.limit ?? 100));
  const staleBefore = options.staleBefore ?? new Date(Date.now() - 5_000);
  const rows = await getDb()
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.status, 'queued'),
        isNull(importJobs.deletedAt),
        lt(importJobs.updatedAt, staleBefore),
      ),
    )
    .orderBy(asc(importJobs.updatedAt), asc(importJobs.id))
    .limit(limit);
  let recovered = 0;
  for (const row of rows) {
    await enqueueImportJob(row.id, options.requestId, { replaceExisting: true });
    recovered += 1;
  }
  if (recovered > 0) {
    getLogger().info({
      event: 'import.queue_recovered',
      msg: 'recovered queued import jobs into BullMQ',
      recovered_count: recovered,
    });
  }
  return recovered;
}

/** Closes the shared producer queue connection. */
export async function closeImportQueue(): Promise<void> {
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

/** Empties the import queue; intended only for isolated integration tests. */
export async function obliterateImportQueueForTests(): Promise<void> {
  const queue = getImportQueue();
  try {
    await queue.obliterate({ force: true });
  } catch {
    // Empty queues may raise if keys do not exist.
  }
}
