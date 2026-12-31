import 'server-only';
import { createHash } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb, type Database } from '@/lib/db/client';
import { documents, idempotencyKeys, importJobs, knowledgeBases, users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { assertKbEmbeddingConfigured } from '@/lib/model/kb_models';
import { toImportJobDto } from './documents';
import { enqueueQueuedImportJobs } from './queue';
import { deriveUrlDocumentName } from './url_policy';
import type { ImportJobDto } from './validation';
import {
  importParamsToParseConfig,
  normalizeImportParams,
  type ImportParams,
} from '@/lib/shared/import_params';

type ImportUrlTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export const IMPORT_URL_ENDPOINT = 'POST /api/v1/knowledge-bases/{kbId}/documents/import-url';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface ImportUrlResult {
  jobs: ImportJobDto[];
}

interface PersistedImportUrlResult {
  response: ImportUrlResult;
  replayed: boolean;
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
  const candidate = value as { jobs?: unknown };
  if (!Array.isArray(candidate.jobs)) {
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
  return { jobs };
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

/**
 * Creates one metadata document and one queued import job per URL in a single
 * transaction, then enqueues them after commit. The worker validates DNS/IP
 * rules per hop and fetches the page; nothing is fetched before the 202 commit.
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
  idempotencyKey: string | null;
  requestHash: string;
}): Promise<ImportUrlResult> {
  const config = getServerConfig();
  const now = new Date();
  const persisted = await getDb().transaction(async (tx): Promise<PersistedImportUrlResult> => {
    await lockUser(tx, input.userId);
    if (input.idempotencyKey) {
      const replayed = await findIdempotentResponse(tx, {
        userId: input.userId,
        key: input.idempotencyKey,
        requestHash: input.requestHash,
        now,
      });
      if (replayed) {
        return { response: replayed, replayed: true };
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

    const [usage] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(documents)
      .where(and(eq(documents.userId, input.userId), isNull(documents.deletedAt)));
    const used = Number(usage?.count ?? 0);
    if (used + input.urls.length > config.quota.maxDocuments) {
      throw documentQuotaExceeded(config.quota.maxDocuments, used, input.urls.length);
    }

    const createdJobs: ImportJobDto[] = [];
    for (const href of input.urls) {
      const [document] = await tx
        .insert(documents)
        .values({
          userId: input.userId,
          kbId: input.kbId,
          collectionId: null,
          name: deriveUrlDocumentName(href),
          docType: 'website',
          format: 'html',
          mimeType: 'text/html',
          sizeBytes: 0,
          source: 'url',
          sourceRef: href,
          ossKey: null,
          contentHash: null,
          rawText: null,
          parseConfigJson: {
            ...importParamsToParseConfig(
              input.importParams ??
                normalizeImportParams({
                  chunk_size: input.chunkSize ?? config.rag.chunkSize,
                  chunk_overlap: input.chunkOverlap ?? config.rag.chunkOverlap,
                }),
            ),
            ...(input.selector ? { web_selector: input.selector } : {}),
          },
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
      createdJobs.push(toImportJobDto(job));
    }

    const response: ImportUrlResult = { jobs: createdJobs };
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
    return { response, replayed: false };
  });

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
  });
  return persisted.response;
}
