import 'server-only';
import { UnrecoverableError, Worker } from 'bullmq';
import { getServerConfig } from '@/lib/config/server';
import { createPrivateObjectStorage, type PrivateObjectStorage } from '@/lib/ingestion/storage';
import { getLogger } from '@/lib/logger';
import { processBackupJob } from './processor';
import {
  BACKUP_JOB_NAME,
  BACKUP_QUEUE_NAME,
  recoverQueuedBackupJobs,
  type BackupJobPayload,
} from './queue';

export interface BackupWorkerHandle {
  worker: Worker<BackupJobPayload>;
  close(): Promise<void>;
}

export interface CreateBackupWorkerOptions {
  concurrency?: number;
  startRecovery?: boolean;
  recoverIntervalMs?: number;
  requestId?: string;
  storage?: PrivateObjectStorage;
}

/** Creates the real BullMQ worker consuming durable backup export/import jobs. */
export async function createBackupWorker(
  options: CreateBackupWorkerOptions = {},
): Promise<BackupWorkerHandle> {
  const config = getServerConfig();
  const storage = options.storage ?? createPrivateObjectStorage(config);
  let recoveryTimer: NodeJS.Timeout | undefined;

  const worker = new Worker<BackupJobPayload>(
    BACKUP_QUEUE_NAME,
    async (job) => {
      if (job.name !== BACKUP_JOB_NAME || !job.data?.jobId) {
        throw new UnrecoverableError('Invalid backup job payload');
      }
      return processBackupJob({
        jobId: job.data.jobId,
        storage,
        ...(job.data.requestId ? { requestId: job.data.requestId } : {}),
      });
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
    },
  );
  worker.on('error', () => {
    getLogger().warn({
      event: 'backup.worker_error',
      msg: 'backup worker connection error',
    });
  });
  worker.on('failed', (job, error) => {
    if (!job?.data?.jobId) {
      return;
    }
    getLogger().warn({
      event: 'backup.bullmq_failed',
      msg: 'backup BullMQ job failed',
      job_id: job.data.jobId,
      error_name: error.name,
    });
  });

  if (options.startRecovery !== false) {
    const recover = async () => {
      try {
        await recoverQueuedBackupJobs({ requestId: options.requestId });
      } catch {
        getLogger().warn({
          event: 'backup.queue_recovery_failed',
          msg: 'failed to recover queued backup jobs',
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
