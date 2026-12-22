import 'server-only';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb, type Database } from '@/lib/db/client';
import {
  chunks as chunksTable,
  documents as documentsTable,
  importJobs as importJobsTable,
  knowledgeBases,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { ModelGateway } from '@/lib/model/gateway';
import { EMBEDDING_DIMENSION } from '@/lib/model/provider_client';
import { chunkDocument, type DocumentChunk } from './chunking';
import { parseDocument } from './document_parser';
import { MAX_CHUNK_OVERLAP, MAX_CHUNK_SIZE, MIN_CHUNK_SIZE } from './validation';
import { createPrivateObjectStorage } from './storage';
import type { ImportJobStage, ImportJobStatus } from './validation';

type ImportTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export class ImportJobCancelledError extends Error {
  constructor() {
    super('Import job cancelled');
    this.name = 'ImportJobCancelledError';
  }
}

/** Safe, already-persisted failure surfaced to the BullMQ worker for retry/finalization. */
export class ImportProcessingFailure extends Error {
  readonly retryable: boolean;
  readonly finalAttempt: boolean;
  readonly publicCode: string;
  readonly causeCode: string;

  constructor(options: {
    message: string;
    retryable: boolean;
    finalAttempt: boolean;
    causeCode: string;
  }) {
    super(options.message);
    this.name = 'ImportProcessingFailure';
    this.retryable = options.retryable;
    this.finalAttempt = options.finalAttempt;
    this.publicCode = 'IMPORT_FAILED';
    this.causeCode = options.causeCode;
  }
}

export interface ProcessImportJobInput {
  jobId: string;
  /** Zero-based BullMQ attempt number (0 = first, 2 = third/final). */
  attempt: number;
  signal: AbortSignal;
  requestId?: string;
}

export interface ProcessImportJobOutcome {
  status: 'succeeded' | 'cancelled' | 'skipped';
  chunkCount?: number;
}

interface JobSnapshot {
  id: string;
  userId: string;
  kbId: string;
  documentId: string;
  documentName: string;
  documentFormat: string;
  documentType: string;
  ossKey: string;
  documentTags: string[];
  parseConfig: unknown;
}

function cancelledError(): ImportJobCancelledError {
  return new ImportJobCancelledError();
}

async function readJobStatus(jobId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ status: importJobsTable.status })
    .from(importJobsTable)
    .where(eq(importJobsTable.id, jobId))
    .limit(1);
  return row?.status ?? null;
}

async function readJobIdentity(
  jobId: string,
): Promise<{ status: string; userId: string; documentId: string | null } | null> {
  const [row] = await getDb()
    .select({
      status: importJobsTable.status,
      userId: importJobsTable.userId,
      documentId: importJobsTable.documentId,
    })
    .from(importJobsTable)
    .where(eq(importJobsTable.id, jobId))
    .limit(1);
  return row ?? null;
}

async function assertNotCancelled(jobId: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw cancelledError();
  }
  const status = await readJobStatus(jobId);
  if (status === 'cancelled') {
    throw cancelledError();
  }
}

async function updateStage(input: {
  jobId: string;
  userId: string;
  stage: ImportJobStage;
  progress: number;
  signal: AbortSignal;
}): Promise<void> {
  await assertNotCancelled(input.jobId, input.signal);
  const updated = await getDb()
    .update(importJobsTable)
    .set({ stage: input.stage, progress: input.progress })
    .where(
      and(
        eq(importJobsTable.id, input.jobId),
        eq(importJobsTable.userId, input.userId),
        eq(importJobsTable.status, 'running'),
        isNull(importJobsTable.deletedAt),
      ),
    )
    .returning({ id: importJobsTable.id });
  if (updated.length === 0) {
    const status = await readJobStatus(input.jobId);
    if (status === 'cancelled' || input.signal.aborted) {
      throw cancelledError();
    }
    throw new Error('Import job is no longer running');
  }
}

async function startAttempt(
  input: ProcessImportJobInput,
): Promise<{ kind: 'skipped' } | { kind: 'started'; snapshot: JobSnapshot }> {
  return getDb().transaction(async (tx: ImportTx) => {
    const [job] = await tx
      .select()
      .from(importJobsTable)
      .where(and(eq(importJobsTable.id, input.jobId), isNull(importJobsTable.deletedAt)))
      .limit(1)
      .for('update');
    if (!job) {
      return { kind: 'skipped' as const };
    }
    if (job.status !== 'queued' && job.status !== 'running') {
      return { kind: 'skipped' as const };
    }
    if (input.signal.aborted) {
      throw cancelledError();
    }
    const [doc] = await tx
      .select()
      .from(documentsTable)
      .where(
        and(
          eq(documentsTable.id, job.documentId ?? ''),
          eq(documentsTable.userId, job.userId),
          isNull(documentsTable.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!doc) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '资料不存在或已被删除',
        status: 422,
        details: { reason: 'document_missing', retryable: false },
      });
    }
    const [kb] = await tx
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.id, job.kbId),
          eq(knowledgeBases.userId, job.userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      )
      .limit(1)
      .for('share');
    if (!kb) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '知识库不存在或已被删除',
        status: 422,
        details: { reason: 'kb_missing', retryable: false },
      });
    }
    const now = new Date();
    const retryCount = Math.max(0, Math.min(2, input.attempt));
    await tx
      .update(importJobsTable)
      .set({
        status: 'running',
        stage: 'parse',
        progress: 5,
        retryCount,
        errorCode: null,
        errorMessage: null,
        startedAt: job.startedAt ?? now,
        finishedAt: null,
      })
      .where(and(eq(importJobsTable.id, job.id), eq(importJobsTable.userId, job.userId)));
    await tx
      .update(documentsTable)
      .set({ status: 'processing', errorCode: null, errorMessage: null })
      .where(and(eq(documentsTable.id, doc.id), eq(documentsTable.userId, job.userId)));
    return {
      kind: 'started' as const,
      snapshot: {
        id: job.id,
        userId: job.userId,
        kbId: job.kbId,
        documentId: doc.id,
        documentName: doc.name,
        documentFormat: doc.format,
        documentType: doc.docType,
        ossKey: doc.ossKey ?? '',
        documentTags: Array.isArray(doc.tags) ? doc.tags : [],
        parseConfig: doc.parseConfigJson,
      },
    };
  });
}

function resolveChunkConfig(raw: unknown): { chunkSize: number; chunkOverlap: number } {
  const config = getServerConfig();
  let chunkSize = config.rag.chunkSize;
  let chunkOverlap = config.rag.chunkOverlap;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    if (
      typeof record.chunk_size === 'number' &&
      Number.isInteger(record.chunk_size) &&
      record.chunk_size >= MIN_CHUNK_SIZE &&
      record.chunk_size <= MAX_CHUNK_SIZE
    ) {
      chunkSize = record.chunk_size;
    }
    if (
      typeof record.chunk_overlap === 'number' &&
      Number.isInteger(record.chunk_overlap) &&
      record.chunk_overlap >= 0 &&
      record.chunk_overlap <= MAX_CHUNK_OVERLAP &&
      record.chunk_overlap < chunkSize
    ) {
      chunkOverlap = record.chunk_overlap;
    }
  }
  return { chunkSize, chunkOverlap };
}

async function commitSuccess(input: {
  jobId: string;
  userId: string;
  documentId: string;
  cleanedText: string | null;
  chunks: DocumentChunk[];
  embeddings: number[][];
}): Promise<void> {
  await getDb().transaction(async (tx: ImportTx) => {
    const [job] = await tx
      .select()
      .from(importJobsTable)
      .where(and(eq(importJobsTable.id, input.jobId), eq(importJobsTable.userId, input.userId)))
      .limit(1)
      .for('update');
    if (!job || job.deletedAt || job.status !== 'running') {
      if (job?.status === 'cancelled') {
        throw cancelledError();
      }
      throw new ImportJobCancelledError();
    }
    const [doc] = await tx
      .select()
      .from(documentsTable)
      .where(
        and(
          eq(documentsTable.id, input.documentId),
          eq(documentsTable.userId, input.userId),
          isNull(documentsTable.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!doc) {
      throw cancelledError();
    }
    const [kb] = await tx
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.id, job.kbId),
          eq(knowledgeBases.userId, input.userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      )
      .limit(1)
      .for('share');
    if (!kb) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '知识库不存在或已被删除',
        status: 422,
        details: { reason: 'kb_missing', retryable: false },
      });
    }
    if (input.chunks.length !== input.embeddings.length) {
      throw new Error('Embedding count does not match chunk count');
    }
    await tx
      .delete(chunksTable)
      .where(
        and(eq(chunksTable.userId, input.userId), eq(chunksTable.documentId, input.documentId)),
      );
    if (input.chunks.length > 0) {
      const rows = input.chunks.map((chunk, index) => {
        const embedding = input.embeddings[index];
        if (!embedding || embedding.length !== EMBEDDING_DIMENSION) {
          throw new Error('Invalid embedding vector');
        }
        return {
          userId: input.userId,
          documentId: input.documentId,
          kbId: job.kbId,
          chunkIndex: chunk.chunk_index,
          text: chunk.text,
          tokenCount: null,
          tags: doc.tags ?? [],
          metadataJson: chunk.metadata,
          enabled: true,
          contentHash: chunk.content_hash,
          embedding,
          indexStatus: 'indexed',
        };
      });
      await tx.insert(chunksTable).values(rows);
    }
    const now = new Date();
    await tx
      .update(documentsTable)
      .set({
        status: 'indexed',
        errorCode: null,
        errorMessage: null,
        chunkCount: input.chunks.length,
        rawText: input.cleanedText,
      })
      .where(and(eq(documentsTable.id, input.documentId), eq(documentsTable.userId, input.userId)));
    await tx
      .update(importJobsTable)
      .set({
        status: 'succeeded',
        stage: 'index',
        progress: 100,
        errorCode: null,
        errorMessage: null,
        finishedAt: now,
      })
      .where(and(eq(importJobsTable.id, input.jobId), eq(importJobsTable.userId, input.userId)));
  });
}

function sanitizeMessage(message: string): string {
  return (
    message
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .trim()
      .slice(0, 1000) || '导入处理失败'
  );
}

function classifyFailure(error: unknown): {
  message: string;
  retryable: boolean;
  causeCode: string;
} {
  if (error instanceof AppError) {
    const retryableDetail = error.details?.retryable;
    const cancelledDetail = error.details?.cancelled === true;
    const nonRetryableCodes = new Set(['MODEL_CONFIG_INVALID', 'MODEL_NOT_CONFIGURED']);
    let retryable = !nonRetryableCodes.has(error.code) && retryableDetail !== false;
    if (cancelledDetail) {
      retryable = false;
    }
    if (error.code === 'IMPORT_FAILED') {
      return {
        message: sanitizeMessage(error.message),
        retryable,
        causeCode: error.code,
      };
    }
    if (error.code === 'MODEL_UNAVAILABLE') {
      return {
        message: sanitizeMessage(`向量化失败：${error.message}`),
        retryable,
        causeCode: error.code,
      };
    }
    if (error.code === 'MODEL_CONFIG_INVALID' || error.code === 'MODEL_NOT_CONFIGURED') {
      return {
        message: sanitizeMessage(`向量化失败：${error.message}`),
        retryable: false,
        causeCode: error.code,
      };
    }
    if (error.code === 'SERVICE_UNAVAILABLE') {
      return {
        message: '读取原始文件失败，请稍后重试',
        retryable: true,
        causeCode: error.code,
      };
    }
    return {
      message: '导入处理失败，请稍后重试',
      retryable: true,
      causeCode: error.code,
    };
  }
  return { message: '导入处理失败，请稍后重试', retryable: true, causeCode: 'UNEXPECTED_ERROR' };
}

async function recordFailure(input: {
  jobId: string;
  userId: string;
  documentId: string | null;
  attempt: number;
  failure: { message: string; retryable: boolean; causeCode: string };
  requestId?: string;
  forceFailed?: boolean;
  fromStatuses?: readonly ImportJobStatus[];
}): Promise<ImportProcessingFailure> {
  const finalAttempt = input.forceFailed === true || !input.failure.retryable || input.attempt >= 2;
  const now = new Date();
  const retryCount = Math.min(2, finalAttempt ? input.attempt : input.attempt + 1);
  const allowedStatuses = input.fromStatuses ?? ['running'];
  await getDb()
    .update(importJobsTable)
    .set({
      ...(finalAttempt ? { status: 'failed' as ImportJobStatus, finishedAt: now } : {}),
      retryCount,
      errorCode: 'IMPORT_FAILED',
      errorMessage: input.failure.message,
    })
    .where(
      and(
        eq(importJobsTable.id, input.jobId),
        eq(importJobsTable.userId, input.userId),
        inArray(importJobsTable.status, [...allowedStatuses]),
      ),
    );
  if (finalAttempt && input.documentId) {
    await getDb()
      .update(documentsTable)
      .set({ status: 'failed', errorCode: 'IMPORT_FAILED', errorMessage: input.failure.message })
      .where(
        and(
          eq(documentsTable.id, input.documentId),
          eq(documentsTable.userId, input.userId),
          isNull(documentsTable.deletedAt),
        ),
      );
  }
  getLogger().warn({
    event: finalAttempt ? 'import.job_failed' : 'import.job_retry_scheduled',
    msg: finalAttempt ? 'import job failed after allowed attempts' : 'import attempt failed',
    request_id: input.requestId,
    job_id: input.jobId,
    attempt: input.attempt + 1,
    retry_count: retryCount,
    cause_code: input.failure.causeCode,
    error_code: 'IMPORT_FAILED',
  });
  return new ImportProcessingFailure({
    message: input.failure.message,
    retryable: input.failure.retryable,
    finalAttempt,
    causeCode: input.failure.causeCode,
  });
}

/**
 * Runs one BullMQ attempt for an import job: download, parse, clean, chunk,
 * embed through ModelGateway and atomically commit chunks/index state.
 *
 * The final index commit locks the import job row, so a concurrent cancel either
 * completes before commit (worker discards output) or observes succeeded and
 * returns IMPORT_NOT_CANCELLABLE. No chunks become visible before that commit.
 */
export async function processImportJob(
  input: ProcessImportJobInput,
): Promise<ProcessImportJobOutcome> {
  let snapshot: JobSnapshot | undefined;
  try {
    const started = await startAttempt(input);
    if (started.kind === 'skipped') {
      return { status: 'skipped' };
    }
    snapshot = started.snapshot;
    const { snapshot: job } = started;

    // Image files are archived only; OCR/image indexing is explicitly out of scope.
    if (job.documentType === 'image') {
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'index',
        progress: 90,
        signal: input.signal,
      });
      await commitSuccess({
        jobId: job.id,
        userId: job.userId,
        documentId: job.documentId,
        cleanedText: null,
        chunks: [],
        embeddings: [],
      });
      getLogger().info({
        event: 'import.job_succeeded',
        msg: 'image document archived without parsing',
        request_id: input.requestId,
        job_id: job.id,
        document_id: job.documentId,
        chunk_count: 0,
      });
      return { status: 'succeeded', chunkCount: 0 };
    }

    if (!job.ossKey) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '资料原始文件不存在',
        status: 422,
        details: { reason: 'source_missing', retryable: false },
      });
    }
    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'parse',
      progress: 10,
      signal: input.signal,
    });
    const storage = createPrivateObjectStorage(getServerConfig());
    const buffer = await storage.getObject(job.ossKey);
    await assertNotCancelled(job.id, input.signal);

    const parsed = await parseDocument({
      format: job.documentFormat as Parameters<typeof parseDocument>[0]['format'],
      buffer,
    });
    await assertNotCancelled(job.id, input.signal);

    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'clean',
      progress: 25,
      signal: input.signal,
    });
    const cleanedText = parsed.cleanedText;

    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'chunk',
      progress: 40,
      signal: input.signal,
    });
    const chunkConfig = resolveChunkConfig(job.parseConfig);
    const docChunks = chunkDocument(parsed, {
      chunk_size: chunkConfig.chunkSize,
      chunk_overlap: chunkConfig.chunkOverlap,
    });
    if (docChunks.length === 0) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '文档未生成可索引分块',
        status: 422,
        details: { reason: 'empty_content' },
      });
    }
    await assertNotCancelled(job.id, input.signal);

    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'embed',
      progress: 50,
      signal: input.signal,
    });
    const embeddings = await ModelGateway.embedTexts(
      job.userId,
      docChunks.map((chunk) => chunk.text),
      {
        signal: input.signal,
        onBatch: async ({ completed, total }) => {
          const progress = Math.min(85, 50 + Math.floor((completed / total) * 35));
          await updateStage({
            jobId: job.id,
            userId: job.userId,
            stage: 'embed',
            progress,
            signal: input.signal,
          });
        },
      },
    );
    if (embeddings.length !== docChunks.length) {
      throw new Error('Embedding count mismatch');
    }
    for (const vector of embeddings) {
      if (
        vector.length !== EMBEDDING_DIMENSION ||
        !vector.every((value) => typeof value === 'number' && Number.isFinite(value))
      ) {
        throw new AppError({
          code: 'MODEL_CONFIG_INVALID',
          message: 'Embedding 响应维度或数值不合法',
          status: 400,
          details: { retryable: false },
        });
      }
    }

    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'index',
      progress: 90,
      signal: input.signal,
    });
    await commitSuccess({
      jobId: job.id,
      userId: job.userId,
      documentId: job.documentId,
      cleanedText,
      chunks: docChunks,
      embeddings,
    });
    getLogger().info({
      event: 'import.job_succeeded',
      msg: 'import job indexed document chunks',
      request_id: input.requestId,
      job_id: job.id,
      document_id: job.documentId,
      kb_id: job.kbId,
      chunk_count: docChunks.length,
    });
    return { status: 'succeeded', chunkCount: docChunks.length };
  } catch (error) {
    if (error instanceof ImportJobCancelledError) {
      getLogger().info({
        event: 'import.job_cancelled_observed',
        msg: 'worker observed cancelled import job and discarded output',
        request_id: input.requestId,
        job_id: input.jobId,
      });
      return { status: 'cancelled' };
    }
    if (error instanceof ImportProcessingFailure) {
      throw error;
    }
    if (!snapshot) {
      // Start-of-attempt failures (missing document/KB, cancellation) are classified here.
      const current = await readJobIdentity(input.jobId).catch(() => null);
      if (!current || current.status === 'cancelled') {
        return { status: 'cancelled' };
      }
      const failure = await recordFailure({
        jobId: input.jobId,
        userId: current.userId,
        documentId: current.documentId,
        attempt: input.attempt,
        failure: classifyFailure(error),
        requestId: input.requestId,
        forceFailed: true,
        fromStatuses: ['queued', 'running'],
      });
      throw failure;
    }
    const status = await readJobStatus(input.jobId).catch(() => null);
    if (status === 'cancelled' || input.signal.aborted) {
      return { status: 'cancelled' };
    }
    const failure = await recordFailure({
      jobId: snapshot.id,
      userId: snapshot.userId,
      documentId: snapshot.documentId,
      attempt: input.attempt,
      failure: classifyFailure(error),
      requestId: input.requestId,
    });
    throw failure;
  }
}
