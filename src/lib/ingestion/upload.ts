import 'server-only';
import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb, type Database } from '@/lib/db/client';
import {
  chunks,
  collections,
  documents,
  importJobs,
  idempotencyKeys,
  knowledgeBases,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { assertKbEmbeddingConfigured } from '@/lib/model/kb_models';
import type { ValidatedUploadFile } from './file_validation';
import {
  buildUserDocumentObjectKey,
  createPrivateObjectStorage,
  type PrivateObjectStorage,
} from './storage';
import { toImportJobDto } from './documents';
import { enqueueQueuedImportJobs } from './queue';
import type { DocumentSkippedDto, DuplicatePolicy, ImportJobDto } from './validation';
import {
  importParamsToParseConfig,
  normalizeImportParams,
  type ImportParams,
} from '@/lib/shared/import_params';

type UploadTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type DocumentRow = typeof documents.$inferSelect;
type ImportJobRow = typeof importJobs.$inferSelect;

const ENDPOINT = 'POST /api/v1/knowledge-bases/{kbId}/documents/upload';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface UploadResult {
  jobs: ImportJobDto[];
  skipped: DocumentSkippedDto[];
}

interface DuplicateEntry {
  file_index: number;
  name: string;
  reasons: ('name' | 'content')[];
  existing_document_id: string | null;
  existing_name: string;
}

interface PreparedUpload {
  file: ValidatedUploadFile;
  objectKey: string;
}

interface PersistedUploadResult {
  response: UploadResult;
  cleanupKeys: string[];
  replayed: boolean;
}

function idempotencyConflict(): AppError {
  return new AppError({
    code: 'IDEMPOTENCY_CONFLICT',
    message: '幂等键已用于不同的请求内容',
    status: 409,
  });
}

function duplicateError(duplicates: DuplicateEntry[]): AppError {
  return new AppError({
    code: 'DOCUMENT_DUPLICATE',
    message: '知识库中已存在同名或相同内容的资料',
    status: 409,
    details: { duplicates },
  });
}

function kbNotFound(): AppError {
  return new AppError({
    code: 'KB_NOT_FOUND',
    message: '知识库不存在或已被删除',
    status: 404,
  });
}

function collectionNotFound(): AppError {
  return new AppError({
    code: 'COLLECTION_NOT_FOUND',
    message: '文件夹不存在或已被删除',
    status: 404,
  });
}

function quotaExceeded(
  resource: string,
  limit: number,
  used: number,
  requested?: number,
): AppError {
  return new AppError({
    code: 'DOCUMENT_QUOTA_EXCEEDED',
    message:
      resource === 'documents'
        ? `资料数量已达上限（${limit} 条）`
        : resource === 'files_per_import'
          ? `单次最多导入 ${limit} 个文件`
          : '存储空间不足',
    status: 409,
    details: {
      resource,
      limit,
      used,
      ...(requested !== undefined ? { requested } : {}),
    },
  });
}

/** Builds the stable request fingerprint used for Idempotency-Key replay checks. */
export function buildUploadRequestHash(input: {
  kbId: string;
  collectionId?: string | null;
  chunkSize: number;
  chunkOverlap: number;
  importParams?: ImportParams;
  duplicatePolicy: DuplicatePolicy;
  files: ValidatedUploadFile[];
}): string {
  const canonical = {
    kb_id: input.kbId,
    collection_id: input.collectionId ?? null,
    chunk_size: input.chunkSize,
    chunk_overlap: input.chunkOverlap,
    import_params: input.importParams ?? null,
    duplicate_policy: input.duplicatePolicy,
    files: input.files.map((file) => ({
      name: file.name,
      size_bytes: file.sizeBytes,
      content_hash: file.contentHash,
      format: file.format,
    })),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

async function lockUser(tx: UploadTransaction, userId: string): Promise<void> {
  const [user] = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .for('update');
  if (!user) {
    throw new AppError({ code: 'UNAUTHENTICATED', message: '请先登录', status: 401 });
  }
}

function matchReasons(row: DocumentRow, file: ValidatedUploadFile): ('name' | 'content')[] {
  const reasons: ('name' | 'content')[] = [];
  if (row.name.toLowerCase() === file.name.toLowerCase()) {
    reasons.push('name');
  }
  if (row.contentHash === file.contentHash) {
    reasons.push('content');
  }
  return reasons;
}

function normalizeStoredResponse(value: unknown): UploadResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const candidate = value as { jobs?: unknown; skipped?: unknown };
  if (!Array.isArray(candidate.jobs) || !Array.isArray(candidate.skipped)) {
    return null;
  }
  return {
    jobs: candidate.jobs as ImportJobDto[],
    skipped: candidate.skipped as DocumentSkippedDto[],
  };
}

async function findIdempotentResponse(
  tx: UploadTransaction,
  input: { userId: string; key: string; requestHash: string; now: Date },
): Promise<UploadResult | null> {
  const [record] = await tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, input.userId),
        eq(idempotencyKeys.endpoint, ENDPOINT),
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
  const stored = normalizeStoredResponse(record.responseJson);
  if (stored) {
    return stored;
  }
  if (record.resourceId) {
    const [job] = await tx
      .select()
      .from(importJobs)
      .where(
        and(
          eq(importJobs.id, record.resourceId),
          eq(importJobs.userId, input.userId),
          isNull(importJobs.deletedAt),
        ),
      )
      .limit(1);
    if (job) {
      return { jobs: [toImportJobDto(job)], skipped: [] };
    }
  }
  throw idempotencyConflict();
}

async function safeDeleteKeys(
  storage: PrivateObjectStorage,
  keys: string[],
  context: { requestId: string; userId: string; event: string },
): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  let failed = 0;
  for (const key of keys) {
    try {
      await storage.deleteObject(key);
    } catch {
      failed += 1;
    }
  }
  if (failed > 0) {
    getLogger().warn({
      event: context.event,
      msg: 'failed to remove replacement or temporary upload objects',
      request_id: context.requestId,
      actor_user_id: context.userId,
      key_count: keys.length,
      failed_count: failed,
    });
  }
}

async function assertCollectionExists(
  tx: UploadTransaction,
  userId: string,
  kbId: string,
  collectionId: string,
): Promise<void> {
  const [collection] = await tx
    .select({ id: collections.id })
    .from(collections)
    .where(
      and(
        eq(collections.id, collectionId),
        eq(collections.userId, userId),
        eq(collections.kbId, kbId),
        isNull(collections.deletedAt),
      ),
    )
    .limit(1)
    .for('share');
  if (!collection) {
    throw collectionNotFound();
  }
}

async function persistUploads(input: {
  userId: string;
  kbId: string;
  collectionId?: string | null;
  chunkSize: number;
  chunkOverlap: number;
  importParams?: ImportParams;
  duplicatePolicy: DuplicatePolicy;
  prepared: PreparedUpload[];
  idempotencyKey: string | null;
  requestHash: string;
  requestId: string;
}): Promise<PersistedUploadResult> {
  const config = getServerConfig();
  const now = new Date();
  return getDb().transaction(async (tx) => {
    await lockUser(tx, input.userId);
    if (input.idempotencyKey) {
      const replayed = await findIdempotentResponse(tx, {
        userId: input.userId,
        key: input.idempotencyKey,
        requestHash: input.requestHash,
        now,
      });
      if (replayed) {
        return {
          response: replayed,
          cleanupKeys: input.prepared.map((item) => item.objectKey),
          replayed: true,
        };
      }
    }

    const [kb] = await tx
      .select({ id: knowledgeBases.id, embeddingModelId: knowledgeBases.embeddingModelId })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.id, input.kbId),
          eq(knowledgeBases.userId, input.userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!kb) {
      throw kbNotFound();
    }
    assertKbEmbeddingConfigured({
      id: kb.id,
      embeddingModelId: kb.embeddingModelId,
      settingsJson: null,
    });
    if (input.collectionId) {
      await assertCollectionExists(tx, input.userId, input.kbId, input.collectionId);
    }

    const names = Array.from(new Set(input.prepared.map((item) => item.file.name.toLowerCase())));
    const hashes = Array.from(new Set(input.prepared.map((item) => item.file.contentHash)));
    const matchedRows =
      input.duplicatePolicy === 'keep'
        ? []
        : await tx
            .select()
            .from(documents)
            .where(
              and(
                eq(documents.userId, input.userId),
                eq(documents.kbId, input.kbId),
                isNull(documents.deletedAt),
                or(
                  sql`lower(${documents.name}) IN (${sql.join(
                    names.map((name) => sql`${name}`),
                    sql`, `,
                  )})`,
                  inArray(documents.contentHash, hashes),
                ),
              ),
            )
            .orderBy(asc(documents.createdAt), asc(documents.id))
            .for('update');

    if (input.duplicatePolicy === 'reject') {
      const duplicates: DuplicateEntry[] = [];
      const previousFiles: ValidatedUploadFile[] = [];
      for (let index = 0; index < input.prepared.length; index += 1) {
        const prepared = input.prepared[index];
        if (!prepared) {
          continue;
        }
        const file = prepared.file;
        for (const existing of matchedRows) {
          const reasons = matchReasons(existing, file);
          if (reasons.length > 0) {
            duplicates.push({
              file_index: index,
              name: file.name,
              reasons,
              existing_document_id: existing.id,
              existing_name: existing.name,
            });
          }
        }
        for (const previous of previousFiles) {
          const reasons: ('name' | 'content')[] = [];
          if (previous.name.toLowerCase() === file.name.toLowerCase()) {
            reasons.push('name');
          }
          if (previous.contentHash === file.contentHash) {
            reasons.push('content');
          }
          if (reasons.length > 0) {
            duplicates.push({
              file_index: index,
              name: file.name,
              reasons,
              existing_document_id: null,
              existing_name: previous.name,
            });
          }
        }
        previousFiles.push(file);
      }
      if (duplicates.length > 0) {
        throw duplicateError(duplicates);
      }
    }

    const [usageRow] = await tx
      .select({
        documentCount: sql<number>`count(*)::int`,
        storageUsed: sql<string>`coalesce(sum(${documents.sizeBytes}), 0)::bigint`,
      })
      .from(documents)
      .where(and(eq(documents.userId, input.userId), isNull(documents.deletedAt)));
    let documentCount = Number(usageRow?.documentCount ?? 0);
    let storageUsed = BigInt(usageRow?.storageUsed ?? '0');
    const maxDocuments = config.quota.maxDocuments;
    const maxStorageBytes = BigInt(config.quota.storageBytes);

    const workingDocs: DocumentRow[] = [...matchedRows];
    const jobsByDocId = new Map<string, ImportJobRow>();
    const skipped: DocumentSkippedDto[] = [];
    const cleanupKeys: string[] = [];

    function assertQuotaAfterChange(inputQuota: {
      documentCount: number;
      storageUsed: bigint;
      oldSizeBytes: bigint;
      newSizeBytes: bigint;
    }): void {
      if (inputQuota.documentCount > maxDocuments) {
        throw quotaExceeded(
          'documents',
          maxDocuments,
          Math.max(0, inputQuota.documentCount - 1),
          1,
        );
      }
      const projectedStorage =
        inputQuota.storageUsed - inputQuota.oldSizeBytes + inputQuota.newSizeBytes;
      if (projectedStorage > maxStorageBytes) {
        throw quotaExceeded(
          'storage_bytes',
          config.quota.storageBytes,
          Number(inputQuota.storageUsed - inputQuota.oldSizeBytes),
          Number(inputQuota.newSizeBytes),
        );
      }
    }

    async function insertDocumentAndJob(
      prepared: PreparedUpload,
      collectionId: string | null,
    ): Promise<void> {
      assertQuotaAfterChange({
        documentCount: documentCount + 1,
        storageUsed,
        oldSizeBytes: 0n,
        newSizeBytes: BigInt(prepared.file.sizeBytes),
      });
      const insertedDocs = await tx
        .insert(documents)
        .values({
          userId: input.userId,
          kbId: input.kbId,
          collectionId,
          name: prepared.file.name,
          docType: prepared.file.docType,
          format: prepared.file.format,
          mimeType: prepared.file.mimeType,
          sizeBytes: prepared.file.sizeBytes,
          source: 'upload',
          sourceRef: null,
          ossKey: prepared.objectKey,
          contentHash: prepared.file.contentHash,
          rawText: null,
          parseConfigJson: importParamsToParseConfig(
            input.importParams ??
              normalizeImportParams({
                chunk_size: input.chunkSize,
                chunk_overlap: input.chunkOverlap,
              }),
          ),
          status: 'pending',
          errorCode: null,
          errorMessage: null,
          chunkCount: 0,
          tags: [],
          isDisabled: false,
        })
        .returning();
      const createdDoc = insertedDocs[0];
      if (!createdDoc) {
        throw new Error('Document insert returned no row');
      }
      const insertedJobs = await tx
        .insert(importJobs)
        .values({
          userId: input.userId,
          kbId: input.kbId,
          documentId: createdDoc.id,
          sourceType: 'upload',
          status: 'queued',
          stage: 'upload',
          progress: 0,
          retryCount: 0,
        })
        .returning();
      const createdJob = insertedJobs[0];
      if (!createdJob) {
        throw new Error('Import job insert returned no row');
      }
      documentCount += 1;
      storageUsed += BigInt(prepared.file.sizeBytes);
      workingDocs.push(createdDoc);
      jobsByDocId.set(createdDoc.id, createdJob);
    }

    for (let index = 0; index < input.prepared.length; index += 1) {
      const prepared = input.prepared[index];
      if (!prepared) {
        continue;
      }
      const file = prepared.file;
      const matches = workingDocs
        .map((row) => ({ row, reasons: matchReasons(row, file) }))
        .filter((entry) => entry.reasons.length > 0);

      if (input.duplicatePolicy === 'keep') {
        await insertDocumentAndJob(prepared, input.collectionId ?? null);
        continue;
      }

      if (matches.length === 0) {
        await insertDocumentAndJob(prepared, input.collectionId ?? null);
        continue;
      }

      if (input.duplicatePolicy === 'skip') {
        skipped.push({
          file_index: index,
          name: file.name,
          reasons: Array.from(new Set(matches.flatMap((entry) => entry.reasons))),
          existing_document_ids: matches.map((entry) => entry.row.id),
          existing_names: matches.map((entry) => entry.row.name),
        });
        cleanupKeys.push(prepared.objectKey);
        continue;
      }

      // overwrite: prefer the same-name existing document, then the oldest match.
      const sameNameMatch = matches.find(
        (entry) => entry.row.name.toLowerCase() === file.name.toLowerCase(),
      );
      const primaryEntry = sameNameMatch ?? matches[0];
      if (!primaryEntry) {
        continue;
      }
      const primary = primaryEntry.row;
      const secondary = matches.map((entry) => entry.row).filter((row) => row.id !== primary.id);

      const collectionId =
        input.collectionId !== undefined ? input.collectionId : primary.collectionId;
      if (collectionId) {
        await assertCollectionExists(tx, input.userId, input.kbId, collectionId);
      }

      // Remove duplicate rows replaced by this upload and account for their storage.
      let oldBytes = BigInt(primary.sizeBytes);
      let removedCount = 0;
      for (const duplicateRow of secondary) {
        if (jobsByDocId.has(duplicateRow.id)) {
          const batchJob = jobsByDocId.get(duplicateRow.id);
          jobsByDocId.delete(duplicateRow.id);
          if (batchJob) {
            await tx
              .delete(importJobs)
              .where(and(eq(importJobs.id, batchJob.id), eq(importJobs.userId, input.userId)));
          }
        }
        await tx
          .delete(documents)
          .where(and(eq(documents.id, duplicateRow.id), eq(documents.userId, input.userId)));
        if (duplicateRow.ossKey && duplicateRow.ossKey !== prepared.objectKey) {
          cleanupKeys.push(duplicateRow.ossKey);
        }
        oldBytes += BigInt(duplicateRow.sizeBytes);
        removedCount += 1;
        const indexInWorking = workingDocs.findIndex((row) => row.id === duplicateRow.id);
        if (indexInWorking >= 0) {
          workingDocs.splice(indexInWorking, 1);
        }
      }

      assertQuotaAfterChange({
        documentCount: documentCount - removedCount,
        storageUsed,
        oldSizeBytes: oldBytes,
        newSizeBytes: BigInt(file.sizeBytes),
      });

      if (primary.ossKey && primary.ossKey !== prepared.objectKey) {
        cleanupKeys.push(primary.ossKey);
      }
      await tx
        .delete(chunks)
        .where(and(eq(chunks.userId, input.userId), eq(chunks.documentId, primary.id)));

      const existingBatchJob = jobsByDocId.get(primary.id);
      if (!existingBatchJob) {
        await tx
          .update(importJobs)
          .set({
            status: 'cancelled',
            finishedAt: now,
            errorMessage: '资料已被覆盖',
          })
          .where(
            and(
              eq(importJobs.userId, input.userId),
              eq(importJobs.documentId, primary.id),
              inArray(importJobs.status, ['queued', 'running']),
              isNull(importJobs.deletedAt),
            ),
          );
      }

      const updatedDocs = await tx
        .update(documents)
        .set({
          collectionId,
          name: file.name,
          docType: file.docType,
          format: file.format,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          source: 'upload',
          sourceRef: null,
          ossKey: prepared.objectKey,
          contentHash: file.contentHash,
          rawText: null,
          parseConfigJson: importParamsToParseConfig(
            input.importParams ??
              normalizeImportParams({
                chunk_size: input.chunkSize,
                chunk_overlap: input.chunkOverlap,
              }),
          ),
          status: 'pending',
          errorCode: null,
          errorMessage: null,
          chunkCount: 0,
        })
        .where(
          and(
            eq(documents.id, primary.id),
            eq(documents.userId, input.userId),
            isNull(documents.deletedAt),
          ),
        )
        .returning();
      const updatedDoc = updatedDocs[0];
      if (!updatedDoc) {
        throw new Error('Document overwrite returned no row');
      }

      let jobRow: ImportJobRow;
      if (existingBatchJob) {
        const updatedJobs = await tx
          .update(importJobs)
          .set({
            status: 'queued',
            stage: 'upload',
            progress: 0,
            retryCount: 0,
            errorCode: null,
            errorMessage: null,
            startedAt: null,
            finishedAt: null,
          })
          .where(and(eq(importJobs.id, existingBatchJob.id), eq(importJobs.userId, input.userId)))
          .returning();
        const updatedJob = updatedJobs[0];
        if (!updatedJob) {
          throw new Error('Import job update returned no row');
        }
        jobRow = updatedJob;
      } else {
        const createdJobs = await tx
          .insert(importJobs)
          .values({
            userId: input.userId,
            kbId: input.kbId,
            documentId: primary.id,
            sourceType: 'upload',
            status: 'queued',
            stage: 'upload',
            progress: 0,
            retryCount: 0,
          })
          .returning();
        const createdJob = createdJobs[0];
        if (!createdJob) {
          throw new Error('Import job insert returned no row');
        }
        jobRow = createdJob;
      }

      storageUsed = storageUsed - oldBytes + BigInt(file.sizeBytes);
      documentCount -= removedCount;
      const workingIndex = workingDocs.findIndex((row) => row.id === primary.id);
      if (workingIndex >= 0) {
        workingDocs[workingIndex] = updatedDoc;
      }
      jobsByDocId.set(primary.id, jobRow);
    }

    const response: UploadResult = {
      jobs: Array.from(jobsByDocId.values()).map(toImportJobDto),
      skipped,
    };
    if (input.idempotencyKey) {
      await tx.insert(idempotencyKeys).values({
        userId: input.userId,
        endpoint: ENDPOINT,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        resourceType: 'import_job',
        resourceId: response.jobs[0]?.id ?? null,
        responseStatus: 202,
        responseJson: response,
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      });
    }
    return { response, cleanupKeys, replayed: false };
  });
}

/**
 * Uploads validated files to private object storage, enforces duplicate policy
 * and quotas, and atomically persists documents plus queued import jobs.
 */
export async function createDocumentUploads(input: {
  requestId: string;
  userId: string;
  kbId: string;
  files: ValidatedUploadFile[];
  collectionId?: string | null;
  chunkSize: number;
  chunkOverlap: number;
  importParams?: ImportParams;
  duplicatePolicy: DuplicatePolicy;
  idempotencyKey: string | null;
  requestHash: string;
}): Promise<UploadResult> {
  const config = getServerConfig();
  const storage = createPrivateObjectStorage(config);
  const prepared: PreparedUpload[] = input.files.map((file) => ({
    file,
    objectKey: buildUserDocumentObjectKey({
      prefix: config.oss.prefix,
      userId: input.userId,
      extension: file.extension,
    }),
  }));
  const uploadedKeys: string[] = [];
  try {
    for (const item of prepared) {
      await storage.putObject({
        key: item.objectKey,
        body: item.file.body,
        contentType: item.file.contentType,
      });
      uploadedKeys.push(item.objectKey);
    }
  } catch (error) {
    await safeDeleteKeys(storage, uploadedKeys, {
      requestId: input.requestId,
      userId: input.userId,
      event: 'document.upload_cleanup_failed',
    });
    throw error;
  }

  let persisted: PersistedUploadResult;
  try {
    persisted = await persistUploads({
      userId: input.userId,
      kbId: input.kbId,
      collectionId: input.collectionId,
      chunkSize: input.chunkSize,
      chunkOverlap: input.chunkOverlap,
      importParams: input.importParams,
      duplicatePolicy: input.duplicatePolicy,
      prepared,
      idempotencyKey: input.idempotencyKey,
      requestHash: input.requestHash,
      requestId: input.requestId,
    });
  } catch (error) {
    await safeDeleteKeys(storage, uploadedKeys, {
      requestId: input.requestId,
      userId: input.userId,
      event: 'document.upload_cleanup_failed',
    });
    throw error;
  }

  await safeDeleteKeys(storage, persisted.cleanupKeys, {
    requestId: input.requestId,
    userId: input.userId,
    event: 'document.storage_cleanup_failed',
  });
  if (persisted.replayed) {
    getLogger().info({
      event: 'document.upload_idempotent_replay',
      msg: 'upload request replayed from idempotency ledger',
      request_id: input.requestId,
      actor_user_id: input.userId,
      kb_id: input.kbId,
      job_count: persisted.response.jobs.length,
    });
  }
  await enqueueQueuedImportJobs(
    persisted.response.jobs.map((job) => job.id),
    input.requestId,
  );
  return persisted.response;
}
