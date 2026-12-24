import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { purgeOldAuthEmailCodes } from '@/lib/auth/email_codes';
import { closeDb } from '@/lib/db/client';
import { getLogger } from '@/lib/logger';
import { recoverQueuedCleanupJobs, requeueFailedCleanupJobs } from '@/lib/trash/cleanup_jobs';
import { closeCleanupQueue } from '@/lib/trash/cleanup_queue';
import { expireTrashItems } from '@/lib/trash/service';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const requestId = `trash_sweep_${randomUUID()}`;
const logger = getLogger();

try {
  const expiredAuthEmailCodes = await purgeOldAuthEmailCodes().catch(() => -1);
  const expiration = await expireTrashItems({ requestId });
  const failed = await requeueFailedCleanupJobs({ requestId });
  const recovered = await recoverQueuedCleanupJobs({ requestId });
  logger.info({
    event: 'trash.cleanup_sweep',
    msg: 'trash expiration and cleanup queue sweep completed',
    request_id: requestId,
    cutoff: expiration.cutoff,
    expired_count: expiration.expired.total,
    expired_knowledge_base_count: expiration.expired.knowledge_bases,
    expired_document_count: expiration.expired.documents,
    expired_chat_session_count: expiration.expired.chat_sessions,
    expired_memory_count: expiration.expired.memories,
    requeued_failed_count: failed.requeued,
    requeued_failed_enqueued_count: failed.enqueued,
    recovered_queued_count: recovered,
    purged_auth_email_codes: expiredAuthEmailCodes,
  });
} finally {
  await closeCleanupQueue();
  await closeDb();
}
