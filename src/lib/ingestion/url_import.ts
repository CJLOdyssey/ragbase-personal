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
import { duplicateError, type DuplicateEntry, type DuplicateReason } from './duplicates';
import { enqueueQueuedImportJobs } from './queue';
import { createPrivateObjectStorage, type PrivateObjectStorage } from './storage';
import { deriveUrlDocumentName } from './url_policy';
import type { DocumentSkippedDto, DuplicatePolicy, ImportJobDto } from './validation';
import {
  importParamsToParseConfig,
  normalizeImportParams,
  type ImportParams,
} from '@/lib/shared/import_params';

type ImportUrlTx = Parameters<Parameters<Database['transaction']>[0]>[0];
type DocumentRow = typeof documents.$inferSelect;
type ImportJobRow = typeof importJobs.$inferSelect;

export const IMPORT_URL_ENDPOINT = 'POST /api/v1/knowledge-bases/{kbId}/documents/import-url';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface ImportUrlResult {
  jobs: ImportJobDto[];
  skipped: DocumentSkippedDto[];
}

interface PersistedImportUrlResult {
  response: ImportUrlResult;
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
      event: 'document.url_import_cleanup_failed',
      msg: 'failed to remove replaced document objects',
      request_id: context.requestId,
      actor_user_id: context.userId,
      key_count: keys.length,
      failed_count: failed,
    });
  }
}

function kbNotFound(): AppError {
  return new AppError({
    code: 'KB_NOT_FOUND',
    message: '知识库不存在或已被删除',
    status: 404,
  });
}

function idempotencyConflict(): AppError {
  return new AppError({
    code: 'IDEMPOTENCY_CONFLICT',
    message: '幂等键已用于不同的请求内容',
    status: 409,
  });
}

function documentQuotaExceeded(limit: number, used: number, requested: number): AppError {
  return new AppError({
    code: 'DOCUMENT_QUOTA_EXCEEDED',
    message: `资料数量已达上限（${limit} 条）`,
    status: 409,
    details: { resource: 'documents', limit, used, requested },
  });
}

/** Stable fingerprint for Idempotency-Key replay validation on URL import requests. */
export function buildImportUrlRequestHash(input: {
  kbId: string;
  urls: string[];
  selector?: string;
  /** 幂等指纹需覆盖分块参数，否则同 URL 不同分块会被误判为重放（P02）。 */
  chunkSize?: number | null;
  chunkOverlap?: number | null;
  importParams?: ImportParams | null;
  duplicatePolicy?: DuplicatePolicy | null;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        kb_id: input.kbId,
        urls: input.urls,
        selector: input.selector ?? null,
        chunk_size: input.chunkSize ?? null,
        chunk_overlap: input.chunkOverlap ?? null,
        import_params: input.importParams ?? null,
        duplicate_policy: input.duplicatePolicy ?? 'reject',
      }),
    )
    .digest('hex');
}

async function lockUser(tx: ImportUrlTx, userId: string): Promise<void> {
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

function normalizeStoredResponse(value: unknown): ImportUrlResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const candidate = value as { jobs?: unknown; skipped?: unknown };
  if (!Array.isArray(candidate.jobs)) {
    return null;
  }
  if (candidate.skipped !== undefined && !Array.isArray(candidate.skipped)) {
    return null;
  }
  const jobs: ImportJobDto[] = [];
  for (const item of candidate.jobs) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return null;
    }
    const job = item as Partial<ImportJobDto>;
    if (typeof job.id !== 'string' || typeof job.status !== 'string') {
      return null;
    }
    jobs.push(job as ImportJobDto);
  }
  return {
    jobs,
    skipped: Array.isArray(candidate.skipped) ? (candidate.skipped as DocumentSkippedDto[]) : [],
  };
}

async function findIdempotentResponse(
  tx: ImportUrlTx,
  input: { userId: string; key: string; requestHash: string; now: Date },
): Promise<ImportUrlResult | null> {
  const [record] = await tx
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.userId, input.userId),
        eq(idempotencyKeys.endpoint, IMPORT_URL_ENDPOINT),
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
  throw idempotencyConflict();
}

function matchUrlReasons(row: DocumentRow, href: string, derivedName: string): DuplicateReason[] {
  const reasons: DuplicateReason[] = [];
  if (row.name.toLowerCase() === derivedName.toLowerCase()) {
    reasons.push('name');
  }
  if (row.source === 'url' && row.sourceRef === href) {
    reasons.push('url');
  }
  return reasons;
}

async function cancelActiveJobsForDocument(
  tx: ImportUrlTx,
  userId: string,
  documentId: string,
  now: Date,
): Promise<void> {
  await tx
    .update(importJobs)
    .set({ status: 'cancelled', finishedAt: now, errorMessage: '资料已被覆盖' })
    .where(
      and(
        eq(importJobs.userId, userId),
        eq(importJobs.documentId, documentId),
        inArray(importJobs.status, ['queued', 'running']),
        isNull(importJobs.deletedAt),
      ),
    );
}

/**
 * Creates one metadata document and one queued import job per URL in a single
 * transaction, then enqueues them after commit. Duplicate detection runs
 * server-side and honors reject / skip / overwrite / keep before writing.
 */
export async function createUrlImports(input: {
  requestId: string;
  userId: string;
  kbId: string;
  urls: string[];
  selector: string | null;
  /** 可选分块参数（P02）；缺省回落到全局 RAG 配置。 */
  chunkSize?: number;
  chunkOverlap?: number;
  importParams?: ImportParams;
  duplicatePolicy?: DuplicatePolicy;
  idempotencyKey: string | null;
  requestHash: string;
}): Promise<ImportUrlResult> {
  const config = getServerConfig();
  const now = new Date();
  const duplicatePolicy = input.duplicatePolicy ?? 'reject';
  const parseConfig = {
    ...importParamsToParseConfig(
      input.importParams ??
        normalizeImportParams({
          chunk_size: input.chunkSize ?? config.rag.chunkSize,
          chunk_overlap: input.chunkOverlap ?? config.rag.chunkOverlap,
        }),
    ),
    ...(input.selector ? { web_selector: input.selector } : {}),
  };

  const persisted = await getDb().transaction(async (tx): Promise<PersistedImportUrlResult> => {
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

    const names = input.urls.map((href) => deriveUrlDocumentName(href));
    const uniqueNames = Array.from(new Set(names.map((name) => name.toLowerCase())));
    const matchedRows =
      duplicatePolicy === 'keep'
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
                    uniqueNames.map((name) => sql`${name}`),
                    sql`, `,
                  )})`,
                  sql`(${documents.source} = 'url' AND ${documents.sourceRef} IN (${sql.join(
                    input.urls.map((href) => sql`${href}`),
                    sql`, `,
                  )}))`,
                ),
              ),
            )
            .orderBy(asc(documents.createdAt), asc(documents.id))
            .for('update');

    if (duplicatePolicy === 'reject') {
      const duplicates: DuplicateEntry[] = [];
      const previousUrls: Array<{ href: string; name: string }> = [];
      for (let index = 0; index < input.urls.length; index += 1) {
        const href = input.urls[index] ?? '';
        const derivedName = names[index] ?? deriveUrlDocumentName(href);
        for (const existing of matchedRows) {
          const reasons = matchUrlReasons(existing, href, derivedName);
          if (reasons.length > 0) {
            duplicates.push({
              file_index: index,
              name: derivedName,
              reasons,
              existing_document_id: existing.id,
              existing_name: existing.name,
            });
          }
        }
        for (const previous of previousUrls) {
          if (previous.name.toLowerCase() === derivedName.toLowerCase()) {
            duplicates.push({
              file_index: index,
              name: derivedName,
              reasons: ['name'],
              existing_document_id: null,
              existing_name: previous.name,
            });
          }
        }
        previousUrls.push({ href, name: derivedName });
      }
      if (duplicates.length > 0) {
        throw duplicateError(duplicates, '知识库中已存在同名或相同链接的资料');
      }
    }

    const [usage] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(documents)
      .where(and(eq(documents.userId, input.userId), isNull(documents.deletedAt)));
    let documentCount = Number(usage?.count ?? 0);
    const maxDocuments = config.quota.maxDocuments;
    const workingDocs: DocumentRow[] = [...matchedRows];
    const jobsByDocId = new Map<string, ImportJobRow>();
    const createdJobsByDocId = new Map<string, ImportJobDto>();
    const skipped: DocumentSkippedDto[] = [];

    async function insertUrlDocumentAndJob(href: string, derivedName: string): Promise<void> {
      if (documentCount + 1 > maxDocuments) {
        throw documentQuotaExceeded(maxDocuments, documentCount, 1);
      }
      const [document] = await tx
        .insert(documents)
        .values({
          userId: input.userId,
          kbId: input.kbId,
          collectionId: null,
          name: derivedName,
          docType: 'website',
          format: 'html',
          mimeType: 'text/html',
          sizeBytes: 0,
          source: 'url',
          sourceRef: href,
          ossKey: null,
          contentHash: null,
          rawText: null,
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
        throw new Error('URL document insert returned no row');
      }
      const [job] = await tx
        .insert(importJobs)
        .values({
          userId: input.userId,
          kbId: input.kbId,
          documentId: document.id,
          sourceType: 'url',
          status: 'queued',
          stage: 'parse',
          progress: 0,
          retryCount: 0,
        })
        .returning();
      if (!job) {
        throw new Error('URL import job insert returned no row');
      }
      documentCount += 1;
      workingDocs.push(document);
      jobsByDocId.set(document.id, job);
      createdJobsByDocId.set(document.id, toImportJobDto(job));
    }

    for (let index = 0; index < input.urls.length; index += 1) {
      const href = input.urls[index] ?? '';
      const derivedName = names[index] ?? deriveUrlDocumentName(href);
      const matches = workingDocs
        .map((row) => ({ row, reasons: matchUrlReasons(row, href, derivedName) }))
        .filter((entry) => entry.reasons.length > 0);

      if (duplicatePolicy === 'keep' || matches.length === 0) {
        await insertUrlDocumentAndJob(href, derivedName);
        continue;
      }

      if (duplicatePolicy === 'skip') {
        skipped.push({
          file_index: index,
          name: derivedName,
          reasons: Array.from(new Set(matches.flatMap((entry) => entry.reasons))),
          existing_document_ids: matches.map((entry) => entry.row.id),
          existing_names: matches.map((entry) => entry.row.name),
        });
        continue;
      }

      // overwrite: prefer same-URL existing document, then same name, then oldest match.
      const urlMatch = matches.find(
        (entry) => entry.row.source === 'url' && entry.row.sourceRef === href,
      );
      const sameNameMatch = matches.find(
        (entry) => entry.row.name.toLowerCase() === derivedName.toLowerCase(),
      );
      const primaryEntry = urlMatch ?? sameNameMatch ?? matches[0];
      if (!primaryEntry) {
        continue;
      }
      const primary = primaryEntry.row;
      const secondary = matches.map((entry) => entry.row).filter((row) => row.id !== primary.id);

      for (const duplicateRow of secondary) {
        if (jobsByDocId.has(duplicateRow.id)) {
          const batchJob = jobsByDocId.get(duplicateRow.id);
          jobsByDocId.delete(duplicateRow.id);
          createdJobsByDocId.delete(duplicateRow.id);
          if (batchJob) {
            await tx
              .delete(importJobs)
              .where(and(eq(importJobs.id, batchJob.id), eq(importJobs.userId, input.userId)));
          }
        } else {
          await cancelActiveJobsForDocument(tx, input.userId, duplicateRow.id, now);
        }
        await tx
          .delete(chunks)
          .where(and(eq(chunks.userId, input.userId), eq(chunks.documentId, duplicateRow.id)));
        await tx
          .delete(documents)
          .where(and(eq(documents.id, duplicateRow.id), eq(documents.userId, input.userId)));
        if (duplicateRow.ossKey) {
          cleanupKeys.push(duplicateRow.ossKey);
        }
        documentCount -= 1;
        const indexInWorking = workingDocs.findIndex((row) => row.id === duplicateRow.id);
        if (indexInWorking >= 0) {
          workingDocs.splice(indexInWorking, 1);
        }
      }

      const existingBatchJob = jobsByDocId.get(primary.id);
      if (existingBatchJob) {
        await tx
          .delete(importJobs)
          .where(and(eq(importJobs.id, existingBatchJob.id), eq(importJobs.userId, input.userId)));
      } else {
        await cancelActiveJobsForDocument(tx, input.userId, primary.id, now);
      }
      jobsByDocId.delete(primary.id);
      createdJobsByDocId.delete(primary.id);
      await tx
        .delete(chunks)
        .where(and(eq(chunks.userId, input.userId), eq(chunks.documentId, primary.id)));
      if (primary.ossKey) {
        cleanupKeys.push(primary.ossKey);
      }

      const updatedDocs = await tx
        .update(documents)
        .set({
          name: derivedName,
          docType: 'website',
          format: 'html',
          mimeType: 'text/html',
          sizeBytes: 0,
          source: 'url',
          sourceRef: href,
          ossKey: null,
          contentHash: null,
          rawText: null,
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
        .returning();
      const updatedDoc = updatedDocs[0];
      if (!updatedDoc) {
        throw new Error('URL document overwrite returned no row');
      }
      const [job] = await tx
        .insert(importJobs)
        .values({
          userId: input.userId,
          kbId: input.kbId,
          documentId: primary.id,
          sourceType: 'url',
          status: 'queued',
          stage: 'parse',
          progress: 0,
          retryCount: 0,
        })
        .returning();
      if (!job) {
        throw new Error('URL import job insert returned no row');
      }
      const workingIndex = workingDocs.findIndex((row) => row.id === primary.id);
      if (workingIndex >= 0) {
        workingDocs[workingIndex] = updatedDoc;
      }
      jobsByDocId.set(primary.id, job);
      createdJobsByDocId.set(primary.id, toImportJobDto(job));
    }

    const response: ImportUrlResult = {
      jobs: Array.from(createdJobsByDocId.values()),
      skipped,
    };
    if (input.idempotencyKey) {
      await tx.insert(idempotencyKeys).values({
        userId: input.userId,
        endpoint: IMPORT_URL_ENDPOINT,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        resourceType: 'import_job',
        resourceId: null,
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
  getLogger().info({
    event: persisted.replayed
      ? 'document.url_import_idempotent_replay'
      : 'document.url_import_accepted',
    msg: persisted.replayed
      ? 'URL import request replayed from idempotency ledger'
      : 'URL import jobs queued',
    request_id: input.requestId,
    actor_user_id: input.userId,
    kb_id: input.kbId,
    job_count: persisted.response.jobs.length,
    skipped_count: persisted.response.skipped.length,
  });
  return persisted.response;
}
