import 'server-only';
import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb, type Database } from '@/lib/db/client';
import {
  chunks,
  documents,
  idempotencyKeys,
  importJobs,
  knowledgeBases,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { assertKbEmbeddingConfigured } from '@/lib/model/kb_models';
import { toImportJobDto } from './documents';
import { duplicateError, type DuplicateReason } from './duplicates';
import { enqueueQueuedImportJobs } from './queue';
import { createPrivateObjectStorage, type PrivateObjectStorage } from './storage';
import type { DocumentSkippedDto, DuplicatePolicy, ImportJobDto } from './validation';
import {
  importParamsToParseConfig,
  normalizeImportParams,
  type ImportParams,
} from '@/lib/shared/import_params';

type CustomTextTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export const CUSTOM_TEXT_ENDPOINT = 'POST /api/v1/knowledge-bases/{kbId}/documents/custom-text';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface CustomTextResult {
  jobs: ImportJobDto[];
  skipped: DocumentSkippedDto[];
}

interface PersistedCustomTextResult {
  response: CustomTextResult;
  replayed: boolean;
  cleanupKeys: string[];
}

async function cleanupReplacedObjects(
  storage: PrivateObjectStorage,
  keys: string[],
  context: { requestId: string; userId: string },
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
      event: 'document.custom_text_cleanup_failed',
      msg: 'failed to remove replaced document objects',
      request_id: context.requestId,
      actor_user_id: context.userId,
      key_count: keys.length,
      failed_count: failed,
    });
  }
}

/** Stable fingerprint for Idempotency-Key replay validation on custom text imports. */
export function buildCustomTextRequestHash(input: {
  kbId: string;
  name: string;
  text: string;
  /** 幂等指纹需覆盖分块参数，否则同文不同分块会被误判为重放（P02）。 */
  chunkSize?: number | null;
  chunkOverlap?: number | null;
  importParams?: ImportParams | null;
  duplicatePolicy?: DuplicatePolicy | null;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        kb_id: input.kbId,
        name: input.name,
        text: input.text,
        chunk_size: input.chunkSize ?? null,
        chunk_overlap: input.chunkOverlap ?? null,
        import_params: input.importParams ?? null,
        duplicate_policy: input.duplicatePolicy ?? 'reject',
      }),
    )
    .digest('hex');
}

/** Content fingerprint uses SHA-256 over the UTF-8 custom text bytes. */
export function customTextContentHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function kbNotFound(): AppError {
  return new AppError({ code: 'KB_NOT_FOUND', message: '知识库不存在或已被删除', status: 404 });
}

function idempotencyConflict(): AppError {
  return new AppError({
    code: 'IDEMPOTENCY_CONFLICT',
    message: '幂等键已用于不同的请求内容',
    status: 409,
  });
}

function documentQuotaExceeded(limit: number, used: number): AppError {
  return new AppError({
    code: 'DOCUMENT_QUOTA_EXCEEDED',
    message: `资料数量已达上限（${limit} 条）`,
    status: 409,
    details: { resource: 'documents', limit, used, requested: 1 },
  });
}

async function lockUser(tx: CustomTextTx, userId: string): Promise<void> {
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

function parseStoredJobs(value: unknown): ImportJobDto[] | null {
  if (!Array.isArray(value)) return null;
  const jobs: ImportJobDto[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const job = item as Partial<ImportJobDto>;
    if (typeof job.id !== 'string' || typeof job.status !== 'string') return null;
    jobs.push(job as ImportJobDto);
  }
  return jobs;
}

function parseStoredSkipped(value: unknown): DocumentSkippedDto[] | null {
  if (!Array.isArray(value)) return null;
  return value as DocumentSkippedDto[];
}

async function findIdempotentResponse(
  tx: CustomTextTx,
  input: { userId: string; key: string; requestHash: string; now: Date },
): Promise<CustomTextResult | null> {
  const [record] = await tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, input.userId),
        eq(idempotencyKeys.endpoint, CUSTOM_TEXT_ENDPOINT),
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
  const stored = record.responseJson;
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    const candidate = stored as {
      jobs?: unknown;
      skipped?: unknown;
      id?: unknown;
      status?: unknown;
    };
    if (candidate.jobs !== undefined) {
      const jobs = parseStoredJobs(candidate.jobs);
      const skipped = parseStoredSkipped(candidate.skipped ?? []);
      if (jobs && skipped) {
        return { jobs, skipped };
      }
      throw idempotencyConflict();
    }
    // Legacy idempotency records stored the single job DTO directly.
    if (typeof candidate.id === 'string' && typeof candidate.status === 'string') {
      const [job] = await tx
        .select()
        .from(importJobs)
        .where(and(eq(importJobs.id, candidate.id), eq(importJobs.userId, input.userId)))
        .limit(1);
      if (!job) {
        throw idempotencyConflict();
      }
      return { jobs: [toImportJobDto(job)], skipped: [] };
    }
  }
  throw idempotencyConflict();
}

async function cancelActiveJobsForDocument(
  tx: CustomTextTx,
  userId: string,
  documentId: string,
  now: Date,
  errorMessage = '资料已被覆盖',
): Promise<void> {
  await tx
    .update(importJobs)
    .set({ status: 'cancelled', finishedAt: now, errorMessage })
    .where(
      and(
        eq(importJobs.userId, userId),
        eq(importJobs.documentId, documentId),
        inArray(importJobs.status, ['queued', 'running']),
        isNull(importJobs.deletedAt),
      ),
    );
}

async function deleteDocumentChunks(
  tx: CustomTextTx,
  userId: string,
  documentId: string,
): Promise<void> {
  await tx.delete(chunks).where(and(eq(chunks.userId, userId), eq(chunks.documentId, documentId)));
}

/**
 * Creates one virtual text document and one queued parse job in a single
 * transaction. Duplicate name/content checks run server-side and honor the
 * reject / skip / overwrite / keep policy before enqueuing after commit.
 */
export async function createCustomTextImport(input: {
  requestId: string;
  userId: string;
  kbId: string;
  name: string;
  text: string;
  /** 可选分块参数（P02）；缺省回落到全局 RAG 配置。 */
  chunkSize?: number;
  chunkOverlap?: number;
  importParams?: ImportParams;
  duplicatePolicy?: DuplicatePolicy;
  idempotencyKey: string | null;
  requestHash: string;
}): Promise<CustomTextResult> {
  const config = getServerConfig();
  const now = new Date();
  const duplicatePolicy = input.duplicatePolicy ?? 'reject';
  const contentHash = customTextContentHash(input.text);
  const sizeBytes = Buffer.byteLength(input.text, 'utf8');

  const persisted = await getDb().transaction(async (tx): Promise<PersistedCustomTextResult> => {
    const cleanupKeys: string[] = [];
    await lockUser(tx, input.userId);
    if (input.idempotencyKey) {
      const replayed = await findIdempotentResponse(tx, {
        userId: input.userId,
        key: input.idempotencyKey,
        requestHash: input.requestHash,
        now,
      });
      if (replayed) {
        return { response: replayed, replayed: true, cleanupKeys: [] };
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

    const matchedRows =
      duplicatePolicy === 'keep'
        ? []
        : await tx
            .select()
            .from(documents)
            .where(
              and(
                eq(documents.kbId, input.kbId),
                eq(documents.userId, input.userId),
                isNull(documents.deletedAt),
                or(
                  sql`lower(${documents.name}) = lower(${input.name})`,
                  eq(documents.contentHash, contentHash),
                ),
              ),
            )
            .orderBy(asc(documents.createdAt), asc(documents.id))
            .for('update');

    const reasons: DuplicateReason[] = [];
    if (matchedRows.some((row) => row.name.toLowerCase() === input.name.toLowerCase())) {
      reasons.push('name');
    }
    if (matchedRows.some((row) => row.contentHash === contentHash)) {
      reasons.push('content');
    }
    const nameMatch = matchedRows.find(
      (row) => row.name.toLowerCase() === input.name.toLowerCase(),
    );
    const primaryMatch = nameMatch ?? matchedRows[0];

    if (duplicatePolicy === 'reject' && primaryMatch) {
      throw duplicateError([
        {
          file_index: 0,
          name: input.name,
          reasons,
          existing_document_id: primaryMatch.id,
          existing_name: primaryMatch.name,
        },
      ]);
    }

    let jobRow: typeof importJobs.$inferSelect | null = null;
    let skipped: DocumentSkippedDto[] = [];

    if (duplicatePolicy === 'skip' && matchedRows.length > 0) {
      skipped = [
        {
          file_index: 0,
          name: input.name,
          reasons,
          existing_document_ids: matchedRows.map((row) => row.id),
          existing_names: matchedRows.map((row) => row.name),
        },
      ];
    } else {
      const [usage] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(documents)
        .where(and(eq(documents.userId, input.userId), isNull(documents.deletedAt)));
      const used = Number(usage?.count ?? 0);
      const parseConfig = importParamsToParseConfig(
        input.importParams ??
          normalizeImportParams({
            chunk_size: input.chunkSize ?? config.rag.chunkSize,
            chunk_overlap: input.chunkOverlap ?? config.rag.chunkOverlap,
          }),
      );

      if (duplicatePolicy === 'overwrite' && primaryMatch) {
        const primary = primaryMatch;
        const secondary = matchedRows.filter((row) => row.id !== primary.id);
        for (const duplicateRow of secondary) {
          await cancelActiveJobsForDocument(tx, input.userId, duplicateRow.id, now);
          await deleteDocumentChunks(tx, input.userId, duplicateRow.id);
          await tx
            .delete(documents)
            .where(and(eq(documents.id, duplicateRow.id), eq(documents.userId, input.userId)));
          if (duplicateRow.ossKey) {
            cleanupKeys.push(duplicateRow.ossKey);
          }
        }
        await cancelActiveJobsForDocument(tx, input.userId, primary.id, now);
        await deleteDocumentChunks(tx, input.userId, primary.id);
        if (primary.ossKey) {
          cleanupKeys.push(primary.ossKey);
        }
        const updatedDocs = await tx
          .update(documents)
          .set({
            name: input.name,
            docType: 'virtual',
            format: 'txt',
            mimeType: 'text/plain; charset=utf-8',
            sizeBytes,
            source: 'custom_text',
            sourceRef: null,
            ossKey: null,
            contentHash,
            rawText: input.text,
            parseConfigJson: parseConfig,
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
          .returning({ id: documents.id });
        if (!updatedDocs[0]) {
          throw new Error('Custom text overwrite returned no row');
        }
        const [job] = await tx
          .insert(importJobs)
          .values({
            userId: input.userId,
            kbId: input.kbId,
            documentId: primary.id,
            sourceType: 'custom_text',
            status: 'queued',
            stage: 'parse',
            progress: 0,
            retryCount: 0,
          })
          .returning();
        if (!job) {
          throw new Error('Custom text import job insert returned no row');
        }
        jobRow = job;
      } else {
        if (used + 1 > config.quota.maxDocuments) {
          throw documentQuotaExceeded(config.quota.maxDocuments, used);
        }
        const [document] = await tx
          .insert(documents)
          .values({
            userId: input.userId,
            kbId: input.kbId,
            collectionId: null,
            name: input.name,
            docType: 'virtual',
            format: 'txt',
            mimeType: 'text/plain; charset=utf-8',
            sizeBytes,
            source: 'custom_text',
            sourceRef: null,
            ossKey: null,
            contentHash,
            rawText: input.text,
            parseConfigJson: parseConfig,
            status: 'pending',
            errorCode: null,
            errorMessage: null,
            chunkCount: 0,
            tags: [],
            isDisabled: false,
          })
          .returning();
        if (!document) {
          throw new Error('Custom text document insert returned no row');
        }
        const [job] = await tx
          .insert(importJobs)
          .values({
            userId: input.userId,
            kbId: input.kbId,
            documentId: document.id,
            sourceType: 'custom_text',
            status: 'queued',
            stage: 'parse',
            progress: 0,
            retryCount: 0,
          })
          .returning();
        if (!job) {
          throw new Error('Custom text import job insert returned no row');
        }
        jobRow = job;
      }
    }

    const response: CustomTextResult = {
      jobs: jobRow ? [toImportJobDto(jobRow)] : [],
      skipped,
    };
    if (input.idempotencyKey) {
      await tx.insert(idempotencyKeys).values({
        userId: input.userId,
        endpoint: CUSTOM_TEXT_ENDPOINT,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        resourceType: 'import_job',
        resourceId: jobRow?.id ?? null,
        responseStatus: 202,
        responseJson: response,
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      });
    }
    return { response, replayed: false, cleanupKeys: [...new Set(cleanupKeys)] };
  });

  if (persisted.cleanupKeys.length > 0) {
    await cleanupReplacedObjects(createPrivateObjectStorage(config), persisted.cleanupKeys, {
      requestId: input.requestId,
      userId: input.userId,
    });
  }
  await enqueueQueuedImportJobs(
    persisted.response.jobs.map((job) => job.id),
    input.requestId,
  );
  const firstJob = persisted.response.jobs[0];
  getLogger().info({
    event: persisted.replayed
      ? 'document.custom_text_idempotent_replay'
      : 'document.custom_text_accepted',
    msg: persisted.replayed
      ? 'custom text import replayed from idempotency ledger'
      : 'custom text import processed',
    request_id: input.requestId,
    actor_user_id: input.userId,
    kb_id: input.kbId,
    ...(firstJob ? { job_id: firstJob.id, document_id: firstJob.document_id } : {}),
    job_count: persisted.response.jobs.length,
    skipped_count: persisted.response.skipped.length,
  });
  return persisted.response;
}
