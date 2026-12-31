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
import type { ImportJobDto } from './validation';
import {
  importParamsToParseConfig,
  normalizeImportParams,
  type ImportParams,
} from '@/lib/shared/import_params';

type CustomTextTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export const CUSTOM_TEXT_ENDPOINT = 'POST /api/v1/knowledge-bases/{kbId}/documents/custom-text';
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/** Stable fingerprint for Idempotency-Key replay validation on custom text imports. */
export function buildCustomTextRequestHash(input: {
  kbId: string;
  name: string;
  text: string;
  /** 幂等指纹需覆盖分块参数，否则同文不同分块会被误判为重放（P02）。 */
  chunkSize?: number | null;
  chunkOverlap?: number | null;
  importParams?: ImportParams | null;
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

function duplicateError(input: {
  id: string;
  name: string;
  nameMatch: boolean;
  contentMatch: boolean;
}): AppError {
  return new AppError({
    code: 'DOCUMENT_DUPLICATE',
    message: '知识库中已存在同名或相同内容的资料',
    status: 409,
    details: {
      duplicates: [
        {
          file_index: 0,
          name: input.name,
          reasons: [
            ...(input.nameMatch ? ['name'] : []),
            ...(input.contentMatch ? ['content'] : []),
          ],
          existing_document_id: input.id,
          existing_name: input.name,
        },
      ],
    },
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

async function findIdempotentJob(
  tx: CustomTextTx,
  input: { userId: string; key: string; requestHash: string; now: Date },
): Promise<{ job: ImportJobDto; replayed: true } | null> {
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
  const stored = record.responseJson as { id?: unknown; status?: unknown } | null;
  if (!stored || typeof stored.id !== 'string' || typeof stored.status !== 'string') {
    throw idempotencyConflict();
  }
  const [job] = await tx
    .select()
    .from(importJobs)
    .where(and(eq(importJobs.id, stored.id), eq(importJobs.userId, input.userId)))
    .limit(1);
  if (!job) {
    throw idempotencyConflict();
  }
  return { job: toImportJobDto(job), replayed: true };
}

/**
 * Creates one virtual text document and one queued parse job in a single
 * transaction. Duplicate name/content checks are scoped to active documents
 * in the same knowledge base, then the job is enqueued after commit.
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
  idempotencyKey: string | null;
  requestHash: string;
}): Promise<{ job: ImportJobDto; replayed: boolean }> {
  const config = getServerConfig();
  const now = new Date();
  const contentHash = customTextContentHash(input.text);
  const sizeBytes = Buffer.byteLength(input.text, 'utf8');

  const persisted = await getDb().transaction(async (tx) => {
    await lockUser(tx, input.userId);
    if (input.idempotencyKey) {
      const replayed = await findIdempotentJob(tx, {
        userId: input.userId,
        key: input.idempotencyKey,
        requestHash: input.requestHash,
        now,
      });
      if (replayed) {
        return replayed;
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

    const [duplicate] = await tx
      .select({ id: documents.id, name: documents.name, contentHash: documents.contentHash })
      .from(documents)
      .where(
        and(
          eq(documents.kbId, input.kbId),
          eq(documents.userId, input.userId),
          isNull(documents.deletedAt),
          sql`(lower(${documents.name}) = lower(${input.name}) or ${documents.contentHash} = ${contentHash})`,
        ),
      )
      .limit(1);
    if (duplicate) {
      throw duplicateError({
        id: duplicate.id,
        name: input.name,
        nameMatch: duplicate.name.toLowerCase() === input.name.toLowerCase(),
        contentMatch: duplicate.contentHash === contentHash,
      });
    }

    const [usage] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(documents)
      .where(and(eq(documents.userId, input.userId), isNull(documents.deletedAt)));
    const used = Number(usage?.count ?? 0);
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
        parseConfigJson: importParamsToParseConfig(
          input.importParams ??
            normalizeImportParams({
              chunk_size: input.chunkSize ?? config.rag.chunkSize,
              chunk_overlap: input.chunkOverlap ?? config.rag.chunkOverlap,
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
    const dto = toImportJobDto(job);
    if (input.idempotencyKey) {
      await tx.insert(idempotencyKeys).values({
        userId: input.userId,
        endpoint: CUSTOM_TEXT_ENDPOINT,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        resourceType: 'import_job',
        resourceId: job.id,
        responseStatus: 202,
        responseJson: dto,
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      });
    }
    return { job: dto, replayed: false };
  });

  await enqueueQueuedImportJobs([persisted.job.id], input.requestId);
  getLogger().info({
    event: persisted.replayed
      ? 'document.custom_text_idempotent_replay'
      : 'document.custom_text_accepted',
    msg: persisted.replayed
      ? 'custom text import replayed from idempotency ledger'
      : 'custom text import job queued',
    request_id: input.requestId,
    actor_user_id: input.userId,
    kb_id: input.kbId,
    job_id: persisted.job.id,
    document_id: persisted.job.document_id,
  });
  return persisted;
}
