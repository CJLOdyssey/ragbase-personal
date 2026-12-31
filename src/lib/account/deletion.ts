import 'server-only';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { normalizeEmail } from '@/lib/auth/crypto';
import { writeAuditLog } from '@/lib/auth/service';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import {
  accountDeletionCodes,
  accounts,
  backupJobs,
  chatSessions,
  cleanupJobs,
  feedbacks,
  idempotencyKeys,
  knowledgeBases,
  memories,
  memorySettings,
  modelServices,
  retrievalLogs,
  sessions,
  usageEvents,
  userRetrievalSettings,
  userSettings,
  users,
  verifications,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { createPrivateObjectStorage } from '@/lib/ingestion/storage';
import { getLogger } from '@/lib/logger';
import { enqueueCleanupJobsBestEffort } from '@/lib/trash/cleanup_queue';

export const LOGIN_OTP_IDENTIFIER_PREFIX = 'sign-in-otp-';

export interface DeleteAccountResult {
  revokedSessions: number;
  cleanupJobsQueued: number;
  backupObjectsRemoved: number;
}

/**
 * Immediately invalidates all sessions and anonymizes the account identity,
 * clears personal content, and durably queues knowledge-base cleanup jobs for
 * asynchronous OSS/vector/chunk removal. Idempotency/password envelopes and
 * backup object keys are removed; only append-only audit logs are retained.
 */
export async function deleteAccountPermanently(input: {
  userId: string;
  email: string;
  ipHash: string | null;
}): Promise<DeleteAccountResult> {
  const config = getServerConfig();
  const storage = createPrivateObjectStorage(config);
  const now = new Date();
  const oldEmail = normalizeEmail(input.email);
  const outcome = await getDb().transaction(async (tx) => {
    const [account] = await tx
      .select({ id: users.id, email: users.email, status: users.status })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1)
      .for('update');
    if (!account) {
      throw new AppError({
        code: 'UNAUTHENTICATED',
        message: '登录状态已失效',
        status: 401,
      });
    }
    if (account.status !== 'active') {
      throw new AppError({
        code: 'FORBIDDEN',
        message: '当前账号状态不可注销',
        status: 403,
      });
    }

    const backupRows = await tx
      .select({ id: backupJobs.id, ossKey: backupJobs.ossKey })
      .from(backupJobs)
      .where(eq(backupJobs.userId, input.userId))
      .for('update');
    const backupObjectKeys = Array.from(
      new Set(
        backupRows
          .map((row) => row.ossKey)
          .filter((key): key is string => typeof key === 'string' && key.length > 0),
      ),
    );
    await tx.delete(backupJobs).where(eq(backupJobs.userId, input.userId));

    const kbRows = await tx
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(eq(knowledgeBases.userId, input.userId))
      .for('update');
    const cleanupJobIds: string[] = [];
    for (const kb of kbRows) {
      await tx
        .update(knowledgeBases)
        .set({
          status: 'deleting',
          deletedAt: sql`coalesce(${knowledgeBases.deletedAt}, now())`,
          updatedAt: now,
        })
        .where(and(eq(knowledgeBases.id, kb.id), eq(knowledgeBases.userId, input.userId)));
      const [existing] = await tx
        .select()
        .from(cleanupJobs)
        .where(
          and(
            eq(cleanupJobs.resourceType, 'knowledge_base'),
            eq(cleanupJobs.resourceId, kb.id),
            inArray(cleanupJobs.status, ['queued', 'running', 'failed']),
          ),
        )
        .limit(1)
        .for('update');
      if (existing) {
        if (existing.status !== 'running') {
          await tx
            .update(cleanupJobs)
            .set({
              status: 'queued',
              retryCount: 0,
              errorCode: null,
              errorMessage: null,
              startedAt: null,
              finishedAt: null,
              updatedAt: now,
            })
            .where(eq(cleanupJobs.id, existing.id));
          cleanupJobIds.push(existing.id);
        }
      } else {
        const [created] = await tx
          .insert(cleanupJobs)
          .values({
            userId: input.userId,
            resourceType: 'knowledge_base',
            resourceId: kb.id,
            status: 'queued',
            payloadJson: {},
          })
          .returning({ id: cleanupJobs.id });
        if (created) {
          cleanupJobIds.push(created.id);
        }
      }
    }

    const deletedSessions = await tx
      .delete(sessions)
      .where(eq(sessions.userId, input.userId))
      .returning({ id: sessions.id });
    await tx.delete(accounts).where(eq(accounts.userId, input.userId));
    await tx
      .delete(verifications)
      .where(eq(verifications.identifier, `${LOGIN_OTP_IDENTIFIER_PREFIX}${oldEmail}`));
    await tx.delete(accountDeletionCodes).where(eq(accountDeletionCodes.userId, input.userId));
    await tx.delete(chatSessions).where(eq(chatSessions.userId, input.userId));
    await tx.delete(feedbacks).where(eq(feedbacks.userId, input.userId));
    await tx.delete(retrievalLogs).where(eq(retrievalLogs.userId, input.userId));
    await tx.delete(memories).where(eq(memories.userId, input.userId));
    await tx.delete(userSettings).where(eq(userSettings.userId, input.userId));
    await tx.delete(userRetrievalSettings).where(eq(userRetrievalSettings.userId, input.userId));
    await tx.delete(memorySettings).where(eq(memorySettings.userId, input.userId));
    await tx.delete(usageEvents).where(eq(usageEvents.userId, input.userId));
    await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.userId, input.userId));
    await tx.delete(modelServices).where(eq(modelServices.userId, input.userId));

    await tx
      .update(users)
      .set({
        email: `deleted+${input.userId}@deleted.invalid`,
        displayName: null,
        role: 'user',
        status: 'deleted',
        emailVerified: false,
        image: null,
        emailVerifiedAt: null,
        lastActiveAt: null,
        deletedAt: sql`coalesce(${users.deletedAt}, now())`,
        updatedAt: now,
      })
      .where(eq(users.id, input.userId));

    return {
      revokedSessions: deletedSessions.length,
      cleanupJobIds,
      backupObjectKeys,
    };
  });

  const enqueued = await enqueueCleanupJobsBestEffort(outcome.cleanupJobIds);
  let backupObjectsRemoved = 0;
  for (const key of outcome.backupObjectKeys) {
    try {
      await storage.deleteObject(key);
      backupObjectsRemoved += 1;
    } catch {
      // Best-effort cleanup; log only the count, never the object key.
      backupObjectsRemoved += 0;
    }
  }
  await writeAuditLog({
    actorUserId: input.userId,
    targetUserId: input.userId,
    action: 'account.delete',
    resourceType: 'user',
    resourceId: input.userId,
    metadata: {
      result: 'deleted',
      revoked_sessions: outcome.revokedSessions,
      cleanup_jobs: outcome.cleanupJobIds.length,
      cleanup_jobs_enqueued: enqueued,
      backup_objects_removed: backupObjectsRemoved,
    },
    ipHash: input.ipHash,
  });
  getLogger().info({
    event: 'account.deleted',
    msg: 'account deleted immediately with asynchronous data cleanup queued',
    actor_user_id: input.userId,
    revoked_sessions: outcome.revokedSessions,
    cleanup_jobs: outcome.cleanupJobIds.length,
    cleanup_jobs_enqueued: enqueued,
    backup_objects_removed: backupObjectsRemoved,
  });
  return {
    revokedSessions: outcome.revokedSessions,
    cleanupJobsQueued: outcome.cleanupJobIds.length,
    backupObjectsRemoved,
  };
}
