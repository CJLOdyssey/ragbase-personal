import 'server-only';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { cleanupJobs } from '@/lib/db/schema';
import { getLogger } from '@/lib/logger';
import { enqueueCleanupJob } from './cleanup_queue';

export interface CleanupResourcePayload {
  ossKey: string | null;
}

/** Extracts the private storage key stored with a document cleanup job. */
export function parseCleanupResourcePayload(raw: unknown): CleanupResourcePayload {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ossKey: null };
  }
  const value = (raw as { oss_key?: unknown }).oss_key;
  return { ossKey: typeof value === 'string' && value.length > 0 ? value : null };
}

/**
 * Re-publishes queued cleanup rows whose BullMQ handoff failed or was lost.
 * Uses replaceExisting so a stale completed BullMQ record cannot mask the row.
 */
export async function recoverQueuedCleanupJobs(
  options: {
    limit?: number;
    staleBefore?: Date;
    requestId?: string;
  } = {},
): Promise<number> {
  const limit = Math.max(1, Math.min(500, options.limit ?? 100));
  const staleBefore = options.staleBefore ?? new Date(Date.now() - 5_000);
  const rows = await getDb()
    .select({ id: cleanupJobs.id })
    .from(cleanupJobs)
    .where(and(eq(cleanupJobs.status, 'queued'), lt(cleanupJobs.updatedAt, staleBefore)))
    .orderBy(asc(cleanupJobs.updatedAt), asc(cleanupJobs.id))
    .limit(limit);
  let recovered = 0;
  for (const row of rows) {
    await enqueueCleanupJob(row.id, options.requestId, { replaceExisting: true });
    recovered += 1;
  }
  if (recovered > 0) {
    getLogger().info({
      event: 'trash.cleanup_queue_recovered',
      msg: 'recovered queued cleanup jobs into BullMQ',
      recovered_count: recovered,
    });
  }
  return recovered;
}

/**
 * Resets exhausted failed cleanup rows for another bounded retry cycle.
 *
 * Called by the scheduled sweep, so a transient OSS outage keeps its durable
 * `failed` record and is retried on the next sweep without unbounded in-process
 * retries.
 */
export async function requeueFailedCleanupJobs(
  options: { limit?: number; requestId?: string } = {},
): Promise<{ requeued: number; enqueued: number }> {
  const limit = Math.max(1, Math.min(100, options.limit ?? 50));
  const db = getDb();
  const rows = await db.transaction(async (tx) => {
    const failed = await tx
      .select({ id: cleanupJobs.id })
      .from(cleanupJobs)
      .where(eq(cleanupJobs.status, 'failed'))
      .orderBy(asc(cleanupJobs.updatedAt), asc(cleanupJobs.id))
      .limit(limit)
      .for('update', { skipLocked: true });
    const requeuedIds: string[] = [];
    for (const row of failed) {
      const updated = await tx
        .update(cleanupJobs)
        .set({
          status: 'queued',
          retryCount: 0,
          errorCode: null,
          errorMessage: null,
          startedAt: null,
          finishedAt: null,
          updatedAt: sql`now()`,
        })
        .where(and(eq(cleanupJobs.id, row.id), eq(cleanupJobs.status, 'failed')))
        .returning({ id: cleanupJobs.id });
      if (updated.length > 0) {
        requeuedIds.push(row.id);
      }
    }
    return requeuedIds;
  });
  let enqueued = 0;
  for (const jobId of rows) {
    try {
      await enqueueCleanupJob(jobId, options.requestId, { replaceExisting: true });
      enqueued += 1;
    } catch {
      // Row remains queued; the recovery scan will publish it later.
    }
  }
  if (rows.length > 0) {
    getLogger().info({
      event: 'trash.cleanup_requeued_failed',
      msg: 'requeued failed cleanup jobs for bounded retries',
      requeued_count: rows.length,
      enqueued_count: enqueued,
    });
  }
  return { requeued: rows.length, enqueued };
}
