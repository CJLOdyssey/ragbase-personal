import 'server-only';
import { and, asc, eq, lt } from 'drizzle-orm';
import { Queue } from 'bullmq';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { backupJobs } from '@/lib/db/schema';
import { getLogger } from '@/lib/logger';

export const BACKUP_QUEUE_NAME = 'ragbase-backup';
export const BACKUP_JOB_NAME = 'process-backup';
export const BACKUP_MAX_ATTEMPTS = 1;

export interface BackupJobPayload {
  jobId: string;
  requestId?: string;
}

let producerQueue: Queue<BackupJobPayload> | undefined;

function producerConnectionOptions() {
  return {
    url: getServerConfig().redisUrl,
    maxRetriesPerRequest: 1 as const,
    enableOfflineQueue: false,
    connectTimeout: 3_000,
    retryStrategy: (times: number) => (times > 1 ? null : 100),
  };
}

function getBackupQueue(): Queue<BackupJobPayload> {
  if (!producerQueue) {
    producerQueue = new Queue<BackupJobPayload>(BACKUP_QUEUE_NAME, {
      connection: producerConnectionOptions(),
      defaultJobOptions: {
        attempts: BACKUP_MAX_ATTEMPTS,
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      },
    });
    producerQueue.on('error', () => {});
  }
  return producerQueue;
}

function bullJobId(jobId: string): string {
  return `backup-${jobId}`;
}

async function removeExistingJob(queue: Queue<BackupJobPayload>, jobId: string): Promise<void> {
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
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/** Publishes one persisted backup job row to BullMQ. */
export async function enqueueBackupJob(
  jobId: string,
  requestId?: string,
  options: { replaceExisting?: boolean } = {},
): Promise<void> {
  const queue = getBackupQueue();
  const id = bullJobId(jobId);
  if (options.replaceExisting) {
    await removeExistingJob(queue, id);
  }
  await queue.add(
    BACKUP_JOB_NAME,
    { jobId, ...(requestId ? { requestId } : {}) },
    { jobId: id, attempts: BACKUP_MAX_ATTEMPTS },
  );
}

/** Enqueues a persisted backup row best-effort; a queued DB row remains recoverable. */
export async function enqueueBackupJobBestEffort(
  jobId: string,
  requestId?: string,
): Promise<boolean> {
  try {
    await enqueueBackupJob(jobId, requestId);
    return true;
  } catch {
    getLogger().warn({
      event: 'backup.enqueue_failed',
      msg: 'failed to enqueue backup job; queued database row is preserved for recovery',
      job_id: jobId,
    });
    return false;
  }
}

/** Re-publishes queued backup rows whose initial BullMQ handoff failed or was lost. */
export async function recoverQueuedBackupJobs(
  options: { limit?: number; staleBefore?: Date; requestId?: string } = {},
): Promise<number> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 50));
  const staleBefore = options.staleBefore ?? new Date(Date.now() - 5_000);
  const rows = await getDb()
    .select({ id: backupJobs.id })
    .from(backupJobs)
    .where(and(eq(backupJobs.status, 'queued'), lt(backupJobs.createdAt, staleBefore)))
    .orderBy(asc(backupJobs.createdAt), asc(backupJobs.id))
    .limit(limit);
  let recovered = 0;
  for (const row of rows) {
    try {
      await enqueueBackupJob(row.id, options.requestId, { replaceExisting: true });
      recovered += 1;
    } catch {
      // Remain queued for the next recovery pass.
    }
  }
  if (recovered > 0) {
    getLogger().info({
      event: 'backup.queue_recovered',
      msg: 'recovered queued backup jobs into BullMQ',
      recovered_count: recovered,
    });
  }
  return recovered;
}

export async function closeBackupQueue(): Promise<void> {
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

export async function obliterateBackupQueueForTests(): Promise<void> {
  const queue = getBackupQueue();
  try {
    await queue.obliterate({ force: true });
  } catch {
    // Empty queues may raise if keys do not exist.
  }
}
