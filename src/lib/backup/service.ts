import 'server-only';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { backupJobs, idempotencyKeys, users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { buildUserDocumentObjectKey, createPrivateObjectStorage } from '@/lib/ingestion/storage';
import { getLogger } from '@/lib/logger';
import { hmacSha256Hex } from '@/lib/auth/crypto';
import {
  createBackupDownloadSignature,
  encryptBackupPassword,
  verifyBackupDownloadSignature,
} from './crypto';
import { enqueueBackupJobBestEffort } from './queue';
import {
  BACKUP_DOWNLOAD_TTL_SECONDS,
  type BackupEncryption,
  type BackupJobDto,
  type BackupJobKind,
  type BackupJobStatus,
  type CreateBackupExportInput,
} from './validation';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const EXPORT_BACKUP_ENDPOINT = '/api/v1/backups';
export const IMPORT_BACKUP_ENDPOINT = '/api/v1/backups/import';

type BackupJobRow = typeof backupJobs.$inferSelect;

function backupNotFound(): AppError {
  return new AppError({
    code: 'BACKUP_NOT_FOUND',
    message: '备份任务不存在',
    status: 404,
  });
}

function backupInProgress(): AppError {
  return new AppError({
    code: 'BACKUP_IN_PROGRESS',
    message: '当前已有进行中的备份导出或导入任务，请稍后再试',
    status: 409,
  });
}

function idempotencyConflict(): AppError {
  return new AppError({
    code: 'IDEMPOTENCY_CONFLICT',
    message: '幂等键已用于不同的请求内容',
    status: 409,
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function pgConstraint(error: unknown): { code?: string; constraint?: string } {
  const direct = error as { code?: string; constraint?: string } | null;
  if (direct?.code) {
    return { code: direct.code, ...(direct.constraint ? { constraint: direct.constraint } : {}) };
  }
  const cause = (error as { cause?: { code?: string; constraint?: string } } | null)?.cause;
  return cause?.code
    ? { code: cause.code, ...(cause.constraint ? { constraint: cause.constraint } : {}) }
    : {};
}

/** Builds a short-lived signed download URL for a completed export job. */
export function buildBackupDownloadUrl(row: {
  id: string;
  kind: string;
  status: string;
  ossKey: string | null;
}): string | null {
  if (row.kind !== 'export' || row.status !== 'succeeded' || !row.ossKey) {
    return null;
  }
  const config = getServerConfig();
  const exp = Math.floor(Date.now() / 1000) + BACKUP_DOWNLOAD_TTL_SECONDS;
  const sig = createBackupDownloadSignature({
    jobId: row.id,
    exp,
    secret: config.sessionSecret,
  });
  const base = config.publicBaseUrl.replace(/\/+$/, '');
  return `${base}/api/v1/backups/${row.id}/download?exp=${exp}&sig=${sig}`;
}

export function toBackupJobDto(row: BackupJobRow): BackupJobDto {
  return {
    id: row.id,
    kind: row.kind as BackupJobKind,
    encryption: row.encryption as BackupEncryption,
    status: row.status as BackupJobStatus,
    file_size_bytes: row.fileSizeBytes ?? null,
    error_code: row.errorCode ?? null,
    error_message: row.errorMessage ?? null,
    download_url: buildBackupDownloadUrl(row),
    created_at: row.createdAt.toISOString(),
    finished_at: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}

export function exportRequestHash(input: CreateBackupExportInput): string {
  const secret = getServerConfig().sessionSecret;
  return hmacSha256Hex(
    JSON.stringify({
      encryption: input.encryption,
      include_trash: input.include_trash,
      password: input.password ?? '',
    }),
    secret,
  );
}

export function importRequestHash(input: {
  fileBuffer: Buffer;
  overwrite: boolean;
  password: string | null;
}): string {
  const secret = getServerConfig().sessionSecret;
  const fileHash = createHash('sha256').update(input.fileBuffer).digest('hex');
  return hmacSha256Hex(
    JSON.stringify({
      file_sha256: fileHash,
      overwrite: input.overwrite,
      password: input.password ?? '',
    }),
    secret,
  );
}

async function findIdempotent(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  input: { userId: string; endpoint: string; key: string; requestHash: string; now: Date },
): Promise<{ replayed: { jobId: string } } | null> {
  const [record] = await tx
    .select({
      id: idempotencyKeys.id,
      requestHash: idempotencyKeys.requestHash,
      resourceId: idempotencyKeys.resourceId,
      responseJson: idempotencyKeys.responseJson,
      expiresAt: idempotencyKeys.expiresAt,
    })
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, input.userId),
        eq(idempotencyKeys.endpoint, input.endpoint),
        eq(idempotencyKeys.idempotencyKey, input.key),
      ),
    )
    .limit(1)
    .for('update');
  if (!record) {
    return null;
  }
  if (record.expiresAt.getTime() <= input.now.getTime()) {
    await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.id, record.id));
    return null;
  }
  if (record.requestHash !== input.requestHash) {
    throw idempotencyConflict();
  }
  const storedJob = asRecord(asRecord(record.responseJson).job);
  const jobId =
    record.resourceId ??
    (typeof storedJob.id === 'string' && /^[0-9a-f-]{36}$/i.test(storedJob.id)
      ? storedJob.id
      : null);
  if (!jobId) {
    await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.id, record.id));
    return null;
  }
  return { replayed: { jobId } };
}

async function replayJob(userId: string, jobId: string): Promise<BackupJobRow | null> {
  const [row] = await getDb()
    .select()
    .from(backupJobs)
    .where(and(eq(backupJobs.id, jobId), eq(backupJobs.userId, userId)))
    .limit(1);
  return row ?? null;
}

async function lookupIdempotencyOutsideTx(input: {
  userId: string;
  endpoint: string;
  key: string;
  requestHash: string;
}): Promise<{ job: BackupJobRow } | null> {
  const now = new Date();
  const [record] = await getDb()
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, input.userId),
        eq(idempotencyKeys.endpoint, input.endpoint),
        eq(idempotencyKeys.idempotencyKey, input.key),
      ),
    )
    .limit(1);
  if (!record) {
    return null;
  }
  if (record.expiresAt.getTime() <= now.getTime()) {
    await getDb().delete(idempotencyKeys).where(eq(idempotencyKeys.id, record.id));
    return null;
  }
  if (record.requestHash !== input.requestHash) {
    throw idempotencyConflict();
  }
  const row = record.resourceId ? await replayJob(input.userId, record.resourceId) : null;
  if (!row) {
    await getDb().delete(idempotencyKeys).where(eq(idempotencyKeys.id, record.id));
    return null;
  }
  return { job: row };
}

async function assertNoActiveJob(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  userId: string,
): Promise<void> {
  const [active] = await tx
    .select({ id: backupJobs.id })
    .from(backupJobs)
    .where(and(eq(backupJobs.userId, userId), inArray(backupJobs.status, ['queued', 'running'])))
    .limit(1)
    .for('update');
  if (active) {
    throw backupInProgress();
  }
}

async function lockUserRow(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  userId: string,
): Promise<void> {
  const rows = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .for('update');
  if (rows.length === 0) {
    throw new AppError({ code: 'UNAUTHENTICATED', message: '登录状态已失效', status: 401 });
  }
}

async function insertIdempotency(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  input: {
    userId: string;
    endpoint: string;
    key: string;
    requestHash: string;
    job: BackupJobDto;
    now: Date;
  },
): Promise<void> {
  await tx.insert(idempotencyKeys).values({
    userId: input.userId,
    endpoint: input.endpoint,
    idempotencyKey: input.key,
    requestHash: input.requestHash,
    resourceType: 'backup_job',
    resourceId: input.job.id,
    responseStatus: 202,
    responseJson: { job: input.job },
    expiresAt: new Date(input.now.getTime() + IDEMPOTENCY_TTL_MS),
  });
}

/**
 * Creates (or idempotently replays) an asynchronous export job. At most one
 * queued/running backup job exists per user, enforced by a partial unique index.
 */
export async function createBackupExportJob(input: {
  userId: string;
  request: CreateBackupExportInput;
  idempotencyKey: string | null;
  requestId: string;
}): Promise<{ job: BackupJobDto; replayed: boolean }> {
  const requestHash = exportRequestHash(input.request);
  if (input.idempotencyKey) {
    const replayed = await lookupIdempotencyOutsideTx({
      userId: input.userId,
      endpoint: EXPORT_BACKUP_ENDPOINT,
      key: input.idempotencyKey,
      requestHash,
    });
    if (replayed) {
      return { job: toBackupJobDto(replayed.job), replayed: true };
    }
  }
  const now = new Date();
  let outcome: { jobId: string; replayed: boolean };
  try {
    outcome = await getDb().transaction(async (tx) => {
      await lockUserRow(tx, input.userId);
      if (input.idempotencyKey) {
        const replay = await findIdempotent(tx, {
          userId: input.userId,
          endpoint: EXPORT_BACKUP_ENDPOINT,
          key: input.idempotencyKey,
          requestHash,
          now,
        });
        if (replay) {
          return { jobId: replay.replayed.jobId, replayed: true };
        }
      }
      await assertNoActiveJob(tx, input.userId);
      const options: Record<string, unknown> = {
        include_trash: input.request.include_trash,
      };
      if (input.request.encryption === 'aes256gcm' && input.request.password) {
        options.password_ciphertext = encryptBackupPassword(input.request.password);
      }
      const [created] = await tx
        .insert(backupJobs)
        .values({
          userId: input.userId,
          kind: 'export',
          encryption: input.request.encryption,
          status: 'queued',
          optionsJson: options,
        })
        .returning();
      if (!created) {
        throw new Error('Backup job insert returned no row');
      }
      const dto = toBackupJobDto(created);
      if (input.idempotencyKey) {
        await insertIdempotency(tx, {
          userId: input.userId,
          endpoint: EXPORT_BACKUP_ENDPOINT,
          key: input.idempotencyKey,
          requestHash,
          job: dto,
          now,
        });
      }
      return { jobId: created.id, replayed: false };
    });
  } catch (error) {
    const pg = pgConstraint(error);
    if (pg.code === '23505' && pg.constraint === 'backup_jobs_user_active_unique') {
      throw backupInProgress();
    }
    if (pg.code === '23505' && input.idempotencyKey) {
      const replayed = await lookupIdempotencyOutsideTx({
        userId: input.userId,
        endpoint: EXPORT_BACKUP_ENDPOINT,
        key: input.idempotencyKey,
        requestHash,
      });
      if (replayed) {
        return { job: toBackupJobDto(replayed.job), replayed: true };
      }
    }
    throw error;
  }
  const row = await replayJob(input.userId, outcome.jobId);
  if (!row) {
    throw new Error('Backup job disappeared after creation');
  }
  if (!outcome.replayed) {
    await enqueueBackupJobBestEffort(row.id, input.requestId);
    getLogger().info({
      event: 'backup.export_queued',
      msg: 'backup export queued',
      request_id: input.requestId,
      actor_user_id: input.userId,
      job_id: row.id,
      encryption: input.request.encryption,
      include_trash: input.request.include_trash,
    });
  }
  return { job: toBackupJobDto(row), replayed: outcome.replayed };
}

/**
 * Persists an uploaded import file privately and creates (or replays) an
 * asynchronous import job. The password is only stored encrypted for the
 * worker and is cleared when the job reaches a terminal state.
 */
export async function createBackupImportJob(input: {
  userId: string;
  fileBuffer: Buffer;
  originalFileName: string;
  encryption: BackupEncryption;
  password: string | null;
  idempotencyKey: string | null;
  requestId: string;
}): Promise<{ job: BackupJobDto; replayed: boolean }> {
  const requestHash = importRequestHash({
    fileBuffer: input.fileBuffer,
    overwrite: true,
    password: input.password,
  });
  if (input.idempotencyKey) {
    const replayed = await lookupIdempotencyOutsideTx({
      userId: input.userId,
      endpoint: IMPORT_BACKUP_ENDPOINT,
      key: input.idempotencyKey,
      requestHash,
    });
    if (replayed) {
      return { job: toBackupJobDto(replayed.job), replayed: true };
    }
  }
  const config = getServerConfig();
  const storage = createPrivateObjectStorage(config);
  const key = buildUserDocumentObjectKey({
    prefix: config.oss.prefix,
    userId: input.userId,
    extension: 'backup.json',
  }).replace('/documents/', '/backups/');
  try {
    await storage.putObject({
      key,
      body: input.fileBuffer,
      contentType: 'application/json',
    });
  } catch (error) {
    throw new AppError({
      code: 'SERVICE_UNAVAILABLE',
      message: '文件存储服务暂不可用，请稍后重试',
      status: 503,
      cause: error,
    });
  }
  let cleanupKey = true;
  const now = new Date();
  let outcome: { jobId: string; replayed: boolean };
  try {
    outcome = await getDb().transaction(async (tx) => {
      await lockUserRow(tx, input.userId);
      if (input.idempotencyKey) {
        const replay = await findIdempotent(tx, {
          userId: input.userId,
          endpoint: IMPORT_BACKUP_ENDPOINT,
          key: input.idempotencyKey,
          requestHash,
          now,
        });
        if (replay) {
          return { jobId: replay.replayed.jobId, replayed: true };
        }
      }
      await assertNoActiveJob(tx, input.userId);
      const options: Record<string, unknown> = {
        overwrite: true,
        original_file_name: input.originalFileName.slice(0, 255),
      };
      if (input.password) {
        options.password_ciphertext = encryptBackupPassword(input.password);
      }
      const [created] = await tx
        .insert(backupJobs)
        .values({
          userId: input.userId,
          kind: 'import',
          encryption: input.encryption,
          status: 'queued',
          optionsJson: options,
          ossKey: key,
          fileSizeBytes: input.fileBuffer.byteLength,
        })
        .returning();
      if (!created) {
        throw new Error('Backup job insert returned no row');
      }
      const dto = toBackupJobDto(created);
      if (input.idempotencyKey) {
        await insertIdempotency(tx, {
          userId: input.userId,
          endpoint: IMPORT_BACKUP_ENDPOINT,
          key: input.idempotencyKey,
          requestHash,
          job: dto,
          now,
        });
      }
      return { jobId: created.id, replayed: false };
    });
  } catch (error) {
    const pg = pgConstraint(error);
    if (pg.code === '23505' && input.idempotencyKey) {
      const replayed = await lookupIdempotencyOutsideTx({
        userId: input.userId,
        endpoint: IMPORT_BACKUP_ENDPOINT,
        key: input.idempotencyKey,
        requestHash,
      });
      if (replayed) {
        cleanupKey = false;
        await storage.deleteObject(key).catch(() => {});
        return { job: toBackupJobDto(replayed.job), replayed: true };
      }
    }
    if (cleanupKey) {
      await storage.deleteObject(key).catch(() => {});
    }
    if (pg.code === '23505' && pg.constraint === 'backup_jobs_user_active_unique') {
      throw backupInProgress();
    }
    throw error;
  }
  if (outcome.replayed) {
    await storage.deleteObject(key).catch(() => {});
    const row = await replayJob(input.userId, outcome.jobId);
    if (!row) {
      throw new Error('Replayed backup job disappeared');
    }
    return { job: toBackupJobDto(row), replayed: true };
  }
  const row = await replayJob(input.userId, outcome.jobId);
  if (!row) {
    throw new Error('Backup job disappeared after creation');
  }
  await enqueueBackupJobBestEffort(row.id, input.requestId);
  getLogger().info({
    event: 'backup.import_queued',
    msg: 'backup import queued',
    request_id: input.requestId,
    actor_user_id: input.userId,
    job_id: row.id,
    encryption: input.encryption,
  });
  return { job: toBackupJobDto(row), replayed: false };
}

export async function listBackupJobs(input: {
  userId: string;
  page: number;
  page_size: number;
}): Promise<{
  items: BackupJobDto[];
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
}> {
  const db = getDb();
  const where = eq(backupJobs.userId, input.userId);
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(backupJobs)
    .where(where);
  const total = countRow?.count ?? 0;
  const rows = await db
    .select()
    .from(backupJobs)
    .where(where)
    .orderBy(desc(backupJobs.createdAt), desc(backupJobs.id))
    .limit(input.page_size)
    .offset((input.page - 1) * input.page_size);
  return {
    items: rows.map(toBackupJobDto),
    pagination: {
      page: input.page,
      page_size: input.page_size,
      total,
      has_more: input.page * input.page_size < total,
    },
  };
}

export async function getBackupJob(userId: string, jobId: string): Promise<BackupJobDto> {
  const row = await replayJob(userId, jobId);
  if (!row) {
    throw backupNotFound();
  }
  return toBackupJobDto(row);
}

export async function getBackupJobForDownload(
  jobId: string,
  exp: number,
  sig: string,
): Promise<{ row: BackupJobRow; key: string }> {
  const secret = getServerConfig().sessionSecret;
  const now = Math.floor(Date.now() / 1000);
  if (
    !Number.isInteger(exp) ||
    exp < now ||
    exp > now + BACKUP_DOWNLOAD_TTL_SECONDS + 60 ||
    !/^[0-9a-f]{64}$/i.test(sig) ||
    !verifyBackupDownloadSignature({ jobId, exp, signature: sig, secret })
  ) {
    throw new AppError({
      code: 'FORBIDDEN',
      message: '下载链接无效或已过期',
      status: 403,
    });
  }
  const [row] = await getDb().select().from(backupJobs).where(eq(backupJobs.id, jobId)).limit(1);
  if (!row || row.kind !== 'export' || row.status !== 'succeeded' || !row.ossKey) {
    throw backupNotFound();
  }
  return { row, key: row.ossKey };
}

/** Expires stale idempotency ledger entries opportunistically. */
export async function deleteExpiredBackupIdempotency(now = new Date()): Promise<void> {
  await getDb()
    .delete(idempotencyKeys)
    .where(
      and(
        lte(idempotencyKeys.expiresAt, now),
        inArray(idempotencyKeys.endpoint, [EXPORT_BACKUP_ENDPOINT, IMPORT_BACKUP_ENDPOINT]),
      ),
    );
}
