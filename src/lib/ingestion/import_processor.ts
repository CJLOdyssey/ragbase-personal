import 'server-only';
import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb, type Database } from '@/lib/db/client';
import {
  chunks as chunksTable,
  documents as documentsTable,
  importJobs as importJobsTable,
  knowledgeBases,
} from '@/lib/db/schema';
import { AppError, type ErrorCode } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { ModelGateway } from '@/lib/model/gateway';
import { isValidEmbeddingVector, toStoredEmbedding } from '@/lib/model/embedding_dimension';
import { hashChunkText, type DocumentChunk, type ParsedTextBlock } from './chunking';
import { buildChunkIndexText, chunkWithImportParams } from './chunk_pipeline';
import { parseDocument } from './document_parser';
import {
  autoIndexesToSpecs,
  buildAutoIndexPrompt,
  buildImageCaptionPrompt,
  buildQaPrompt,
  parseAutoIndexResponse,
  parseQaResponse,
  qaPairsToChunks,
  reindexChunks,
  type ExtraIndexSpec,
} from './enrichment';
import { captureIndexVersion } from './index_versions';
import {
  normalizeImportParams,
  resolveEffectiveChunkParams,
  type ImportParams,
} from '@/lib/shared/import_params';
import {
  resolveKbEmbeddingModel,
  resolveKbImageModel,
  resolveKbTextModel,
} from '@/lib/model/kb_models';
import { createPrivateObjectStorage } from './storage';
import {
  markEditedChunkRebuildFailed,
  parseReindexSnapshot,
  restoreDocumentReindexState,
  type ChunkRebuildSnapshot,
  type DocumentReindexSnapshot,
  type ReindexSnapshot,
} from './reindex';
import type { ImportJobStage, ImportJobStatus } from './validation';
import { fetchUrlDocument, UrlFetchError, type UrlDocumentFetcher } from './url_fetcher';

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
  readonly publicCode: ErrorCode;
  readonly causeCode: string;

  constructor(options: {
    message: string;
    retryable: boolean;
    finalAttempt: boolean;
    causeCode: string;
    publicCode?: ErrorCode;
  }) {
    super(options.message);
    this.name = 'ImportProcessingFailure';
    this.retryable = options.retryable;
    this.finalAttempt = options.finalAttempt;
    this.publicCode = options.publicCode ?? 'IMPORT_FAILED';
    this.causeCode = options.causeCode;
  }
}

export interface ProcessImportJobInput {
  jobId: string;
  /** Zero-based BullMQ attempt number (0 = first, 2 = third/final). */
  attempt: number;
  signal: AbortSignal;
  requestId?: string;
  urlFetcher?: UrlDocumentFetcher;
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
  sourceType: string;
  source: string;
  sourceRef: string;
  ossKey: string;
  rawText: string;
  documentTags: string[];
  parseConfig: unknown;
  kbEmbeddingModelId: string | null;
  kbSettings: unknown;
  reindexSnapshot: ReindexSnapshot | null;
  chunkRebuild: (ChunkRebuildSnapshot & { text: string }) | null;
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
    const reindexSnapshot =
      job.sourceType === 'reindex' ? parseReindexSnapshot(job.reindexSnapshotJson) : null;
    if (job.sourceType === 'reindex' && !reindexSnapshot) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '重建任务状态快照缺失',
        status: 422,
        details: { reason: 'snapshot_missing', retryable: false },
      });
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
    if (job.sourceType === 'url' && !doc.sourceRef?.trim()) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: 'URL 资料缺少来源地址',
        status: 422,
        details: { reason: 'source_missing', retryable: false },
      });
    }
    if (job.sourceType === 'custom_text' && !(doc.rawText ?? '').trim()) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '自定义文本内容缺失',
        status: 422,
        details: { reason: 'source_missing', retryable: false },
      });
    }
    const [kb] = await tx
      .select({
        id: knowledgeBases.id,
        embeddingModelId: knowledgeBases.embeddingModelId,
        settingsJson: knowledgeBases.settingsJson,
      })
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

    if (reindexSnapshot?.mode === 'chunk') {
      const [chunk] = await tx
        .select()
        .from(chunksTable)
        .where(
          and(
            eq(chunksTable.id, reindexSnapshot.chunk_id),
            eq(chunksTable.userId, job.userId),
            eq(chunksTable.documentId, doc.id),
            isNull(chunksTable.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (
        !chunk ||
        chunk.indexStatus !== 'stale' ||
        chunk.contentHash !== reindexSnapshot.content_hash
      ) {
        await tx
          .update(importJobsTable)
          .set({
            status: 'cancelled',
            errorCode: null,
            errorMessage: '分块内容已再次变更，旧重建任务已跳过',
            finishedAt: now,
          })
          .where(and(eq(importJobsTable.id, job.id), eq(importJobsTable.userId, job.userId)));
        return { kind: 'skipped' as const };
      }
      await tx
        .update(importJobsTable)
        .set({
          status: 'running',
          stage: 'embed',
          progress: 10,
          retryCount,
          errorCode: null,
          errorMessage: null,
          startedAt: job.startedAt ?? now,
          finishedAt: null,
        })
        .where(and(eq(importJobsTable.id, job.id), eq(importJobsTable.userId, job.userId)));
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
          sourceType: job.sourceType,
          source: doc.source,
          sourceRef: doc.sourceRef ?? '',
          ossKey: doc.ossKey ?? '',
          rawText: doc.rawText ?? '',
          documentTags: Array.isArray(doc.tags) ? doc.tags : [],
          parseConfig: doc.parseConfigJson,
          kbEmbeddingModelId: kb.embeddingModelId ?? null,
          kbSettings: kb.settingsJson ?? {},
          reindexSnapshot,
          chunkRebuild: { ...reindexSnapshot, text: chunk.text },
        },
      };
    }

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
        sourceType: job.sourceType,
        source: doc.source,
        sourceRef: doc.sourceRef ?? '',
        ossKey: doc.ossKey ?? '',
        rawText: doc.rawText ?? '',
        documentTags: Array.isArray(doc.tags) ? doc.tags : [],
        parseConfig: doc.parseConfigJson,
        kbEmbeddingModelId: kb.embeddingModelId ?? null,
        kbSettings: kb.settingsJson ?? {},
        reindexSnapshot,
        chunkRebuild: null,
      },
    };
  });
}

/** 网页导入时用户填的内容选择器（落在 parse_config.web_selector，F26）。 */
function readWebSelector(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = (raw as Record<string, unknown>).web_selector;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function resolveJobImportParams(raw: unknown): ImportParams {
  const config = getServerConfig();
  const base = normalizeImportParams({
    chunk_size: config.rag.chunkSize,
    chunk_overlap: config.rag.chunkOverlap,
    ...(raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}),
  });
  const effective = resolveEffectiveChunkParams(base);
  return { ...base, chunk_size: effective.chunkSize, chunk_overlap: effective.chunkOverlap };
}

async function commitSuccess(input: {
  jobId: string;
  userId: string;
  documentId: string;
  cleanedText: string | null;
  chunks: DocumentChunk[];
  embeddings: number[][];
  extraIndexes?: Array<{
    sourceIndex: number;
    specs: ExtraIndexSpec[];
    embeddings: number[][];
  }>;
  sourceMetadata?: { sizeBytes: number; mimeType: string; contentHash: string };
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
    const rows: Array<typeof chunksTable.$inferInsert> = input.chunks.map((chunk, index) => {
      const embedding = input.embeddings[index];
      if (!embedding) {
        throw new Error('Invalid embedding vector');
      }
      const stored = toStoredEmbedding(embedding);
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
        embedding: stored.embedding,
        embeddingFlex: stored.embeddingFlex,
        embeddingDimension: stored.embeddingDimension,
        indexStatus: 'indexed',
      };
    });
    let extraSequence = 0;
    for (const extra of input.extraIndexes ?? []) {
      const source = input.chunks[extra.sourceIndex];
      if (!source) continue;
      if (extra.specs.length !== extra.embeddings.length) {
        throw new Error('Embedding count does not match auto index count');
      }
      extra.specs.forEach((spec, specIndex) => {
        const embedding = extra.embeddings[specIndex];
        if (!embedding) {
          throw new Error('Invalid embedding vector');
        }
        const stored = toStoredEmbedding(embedding);
        extraSequence += 1;
        rows.push({
          userId: input.userId,
          documentId: input.documentId,
          kbId: job.kbId,
          chunkIndex: 100000 + extraSequence,
          text: spec.indexText,
          tokenCount: null,
          tags: doc.tags ?? [],
          metadataJson: {
            ...source.metadata,
            auto_index_kind: spec.kind,
            auto_index_source_chunk: source.chunk_index,
          },
          enabled: true,
          contentHash: hashChunkText(`${spec.kind}\u0000${spec.indexText}`),
          embedding: stored.embedding,
          embeddingFlex: stored.embeddingFlex,
          embeddingDimension: stored.embeddingDimension,
          indexStatus: 'indexed',
        });
      });
    }
    if (rows.length > 0) {
      await tx.insert(chunksTable).values(rows);
    }
    const now = new Date();
    const parseConfig =
      doc.parseConfigJson &&
      typeof doc.parseConfigJson === 'object' &&
      !Array.isArray(doc.parseConfigJson)
        ? (doc.parseConfigJson as Record<string, unknown>)
        : {};
    await captureIndexVersion(tx, {
      userId: input.userId,
      documentId: input.documentId,
      kbId: job.kbId,
      parseConfigJson: parseConfig,
    });
    await tx
      .update(documentsTable)
      .set({
        status: 'indexed',
        errorCode: null,
        errorMessage: null,
        chunkCount: input.chunks.length,
        rawText: input.cleanedText,
        ...(input.sourceMetadata
          ? {
              sizeBytes: input.sourceMetadata.sizeBytes,
              mimeType: input.sourceMetadata.mimeType,
              contentHash: input.sourceMetadata.contentHash,
            }
          : {}),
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

async function commitChunkRebuildSuccess(input: {
  jobId: string;
  userId: string;
  chunkId: string;
  contentHash: string;
  embedding: number[];
}): Promise<'committed' | 'superseded'> {
  return getDb().transaction(async (tx: ImportTx) => {
    const [job] = await tx
      .select()
      .from(importJobsTable)
      .where(and(eq(importJobsTable.id, input.jobId), eq(importJobsTable.userId, input.userId)))
      .limit(1)
      .for('update');
    if (!job || job.deletedAt || job.status !== 'running') {
      throw cancelledError();
    }
    const snapshot = parseReindexSnapshot(job.reindexSnapshotJson);
    if (
      !snapshot ||
      snapshot.mode !== 'chunk' ||
      snapshot.chunk_id !== input.chunkId ||
      snapshot.content_hash !== input.contentHash
    ) {
      throw cancelledError();
    }
    const [chunk] = await tx
      .select()
      .from(chunksTable)
      .where(
        and(
          eq(chunksTable.id, input.chunkId),
          eq(chunksTable.userId, input.userId),
          isNull(chunksTable.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!chunk) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '分块不存在或已被删除',
        status: 422,
        details: { reason: 'chunk_missing', retryable: false },
      });
    }
    const now = new Date();
    if (chunk.contentHash !== input.contentHash || chunk.indexStatus !== 'stale') {
      await tx
        .update(importJobsTable)
        .set({
          status: 'cancelled',
          errorCode: null,
          errorMessage: '分块内容已再次变更，旧重建任务已跳过',
          finishedAt: now,
        })
        .where(and(eq(importJobsTable.id, input.jobId), eq(importJobsTable.userId, input.userId)));
      return 'superseded' as const;
    }
    const rebuiltEmbedding = toStoredEmbedding(input.embedding);
    await tx
      .update(chunksTable)
      .set({
        embedding: rebuiltEmbedding.embedding,
        embeddingFlex: rebuiltEmbedding.embeddingFlex,
        embeddingDimension: rebuiltEmbedding.embeddingDimension,
        indexStatus: 'indexed',
      })
      .where(and(eq(chunksTable.id, input.chunkId), eq(chunksTable.userId, input.userId)));
    const [docForVersion] = await tx
      .select({
        kbId: documentsTable.kbId,
        parseConfigJson: documentsTable.parseConfigJson,
      })
      .from(documentsTable)
      .where(and(eq(documentsTable.id, chunk.documentId), eq(documentsTable.userId, input.userId)))
      .limit(1);
    if (docForVersion) {
      await captureIndexVersion(tx, {
        userId: input.userId,
        documentId: chunk.documentId,
        kbId: docForVersion.kbId,
        parseConfigJson:
          docForVersion.parseConfigJson &&
          typeof docForVersion.parseConfigJson === 'object' &&
          !Array.isArray(docForVersion.parseConfigJson)
            ? (docForVersion.parseConfigJson as Record<string, unknown>)
            : {},
      });
    }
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
    return 'committed' as const;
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
  publicCode: ErrorCode;
} {
  if (error instanceof UrlFetchError) {
    return {
      message: sanitizeMessage(error.message),
      retryable: error.retryable,
      causeCode: error.reason,
      publicCode: error.code,
    };
  }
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
        publicCode: 'IMPORT_FAILED',
      };
    }
    if (error.code === 'MODEL_UNAVAILABLE') {
      return {
        message: sanitizeMessage(`向量化失败：${error.message}`),
        retryable,
        causeCode: error.code,
        publicCode: 'IMPORT_FAILED',
      };
    }
    if (error.code === 'MODEL_CONFIG_INVALID' || error.code === 'MODEL_NOT_CONFIGURED') {
      return {
        message: sanitizeMessage(`向量化失败：${error.message}`),
        retryable: false,
        causeCode: error.code,
        publicCode: 'IMPORT_FAILED',
      };
    }
    if (error.code === 'SERVICE_UNAVAILABLE') {
      return {
        message: '读取原始文件失败，请稍后重试',
        retryable: true,
        causeCode: error.code,
        publicCode: 'IMPORT_FAILED',
      };
    }
    return {
      message: '导入处理失败，请稍后重试',
      retryable: true,
      causeCode: error.code,
      publicCode: 'IMPORT_FAILED',
    };
  }
  return {
    message: '导入处理失败，请稍后重试',
    retryable: true,
    causeCode: 'UNEXPECTED_ERROR',
    publicCode: 'IMPORT_FAILED',
  };
}

async function recordFailure(input: {
  jobId: string;
  userId: string;
  documentId: string | null;
  attempt: number;
  failure: { message: string; retryable: boolean; causeCode: string; publicCode: ErrorCode };
  requestId?: string;
  forceFailed?: boolean;
  fromStatuses?: readonly ImportJobStatus[];
}): Promise<ImportProcessingFailure> {
  const finalAttempt = input.forceFailed === true || !input.failure.retryable || input.attempt >= 2;
  const now = new Date();
  const retryCount = Math.min(2, finalAttempt ? input.attempt : input.attempt + 1);
  const allowedStatuses = input.fromStatuses ?? ['running'];
  await getDb().transaction(async (tx: ImportTx) => {
    const [job] = await tx
      .select()
      .from(importJobsTable)
      .where(and(eq(importJobsTable.id, input.jobId), eq(importJobsTable.userId, input.userId)))
      .limit(1)
      .for('update');
    if (!job || job.deletedAt || !allowedStatuses.includes(job.status as ImportJobStatus)) {
      return;
    }
    await tx
      .update(importJobsTable)
      .set({
        ...(finalAttempt ? { status: 'failed' as ImportJobStatus, finishedAt: now } : {}),
        retryCount,
        errorCode: input.failure.publicCode,
        errorMessage: input.failure.message,
      })
      .where(and(eq(importJobsTable.id, job.id), eq(importJobsTable.userId, job.userId)));
    if (!finalAttempt || !job.documentId) {
      return;
    }
    if (job.sourceType === 'reindex') {
      const snapshot = parseReindexSnapshot(job.reindexSnapshotJson);
      if (snapshot?.mode === 'document') {
        await restoreDocumentReindexState(tx, {
          userId: job.userId,
          documentId: job.documentId,
          snapshot: snapshot as DocumentReindexSnapshot,
          jobErrorCode: input.failure.publicCode,
          jobErrorMessage: input.failure.message,
        });
      } else if (snapshot?.mode === 'chunk') {
        await markEditedChunkRebuildFailed(tx, {
          userId: job.userId,
          chunkId: snapshot.chunk_id,
          contentHash: snapshot.content_hash,
        });
      }
      return;
    }
    await tx
      .update(documentsTable)
      .set({
        status: 'failed',
        errorCode: input.failure.publicCode,
        errorMessage: input.failure.message,
      })
      .where(
        and(
          eq(documentsTable.id, job.documentId),
          eq(documentsTable.userId, job.userId),
          isNull(documentsTable.deletedAt),
        ),
      );
  });
  getLogger().warn({
    event: finalAttempt ? 'import.job_failed' : 'import.job_retry_scheduled',
    msg: finalAttempt ? 'import job failed after allowed attempts' : 'import attempt failed',
    request_id: input.requestId,
    job_id: input.jobId,
    attempt: input.attempt + 1,
    retry_count: retryCount,
    cause_code: input.failure.causeCode,
    error_code: input.failure.publicCode,
  });
  return new ImportProcessingFailure({
    message: input.failure.message,
    retryable: input.failure.retryable,
    finalAttempt,
    causeCode: input.failure.causeCode,
    publicCode: input.failure.publicCode,
  });
}

/** Persists a final safe failure state when BullMQ fails outside the worker body. */
export async function finalizeFallbackFailure(jobId: string): Promise<void> {
  try {
    await getDb().transaction(async (tx: ImportTx) => {
      const [job] = await tx
        .select()
        .from(importJobsTable)
        .where(and(eq(importJobsTable.id, jobId), isNull(importJobsTable.deletedAt)))
        .limit(1)
        .for('update');
      if (!job || (job.status !== 'queued' && job.status !== 'running')) {
        return;
      }
      const message = '导入处理失败，请稍后重试';
      await tx
        .update(importJobsTable)
        .set({
          status: 'failed',
          errorCode: 'IMPORT_FAILED',
          errorMessage: message,
          finishedAt: new Date(),
        })
        .where(and(eq(importJobsTable.id, jobId), eq(importJobsTable.userId, job.userId)));
      if (!job.documentId) {
        return;
      }
      if (job.sourceType === 'reindex') {
        const snapshot = parseReindexSnapshot(job.reindexSnapshotJson);
        if (snapshot?.mode === 'document') {
          await restoreDocumentReindexState(tx, {
            userId: job.userId,
            documentId: job.documentId,
            snapshot: snapshot as DocumentReindexSnapshot,
            jobErrorCode: 'IMPORT_FAILED',
            jobErrorMessage: message,
          });
        } else if (snapshot?.mode === 'chunk') {
          await markEditedChunkRebuildFailed(tx, {
            userId: job.userId,
            chunkId: snapshot.chunk_id,
            contentHash: snapshot.content_hash,
          });
        }
        return;
      }
      await tx
        .update(documentsTable)
        .set({ status: 'failed', errorCode: 'IMPORT_FAILED', errorMessage: message })
        .where(
          and(
            eq(documentsTable.id, job.documentId),
            eq(documentsTable.userId, job.userId),
            isNull(documentsTable.deletedAt),
          ),
        );
    });
  } catch {
    getLogger().error({
      event: 'import.failure_persist_failed',
      msg: 'failed to persist final import failure state',
      job_id: jobId,
    });
  }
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

    if (job.chunkRebuild) {
      const rebuild = job.chunkRebuild;
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'embed',
        progress: 60,
        signal: input.signal,
      });
      const embeddingModel = await resolveKbEmbeddingModel(job.userId, {
        id: job.kbId,
        embeddingModelId: job.kbEmbeddingModelId,
        settingsJson: job.kbSettings,
      });
      const embeddings = await ModelGateway.embedTextsWithModel(
        job.userId,
        embeddingModel,
        [rebuild.text],
        { signal: input.signal },
      );
      const vector = embeddings[0];
      if (embeddings.length !== 1 || !vector || !isValidEmbeddingVector(vector)) {
        throw new AppError({
          code: 'MODEL_CONFIG_INVALID',
          message: 'Embedding 响应维度或数值不合法',
          status: 400,
          details: { retryable: false },
        });
      }
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'index',
        progress: 90,
        signal: input.signal,
      });
      const committed = await commitChunkRebuildSuccess({
        jobId: job.id,
        userId: job.userId,
        chunkId: rebuild.chunk_id,
        contentHash: rebuild.content_hash,
        embedding: vector,
      });
      if (committed === 'superseded') {
        return { status: 'skipped' };
      }
      getLogger().info({
        event: 'chunk.rebuild_succeeded',
        msg: 'edited chunk re-embedded and atomically restored to indexed',
        request_id: input.requestId,
        job_id: job.id,
        document_id: job.documentId,
        chunk_id: rebuild.chunk_id,
      });
      return { status: 'succeeded', chunkCount: 1 };
    }

    if (job.documentType === 'image') {
      const imageParams = resolveJobImportParams(job.parseConfig);
      if (!imageParams.image_index) {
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
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'parse',
        progress: 15,
        signal: input.signal,
      });
      if (!job.ossKey) {
        throw new AppError({
          code: 'IMPORT_FAILED',
          message: '图片原始文件不存在',
          status: 422,
          details: { reason: 'source_missing', retryable: false },
        });
      }
      const imageModel = await resolveKbImageModel(job.userId, {
        id: job.kbId,
        embeddingModelId: job.kbEmbeddingModelId,
        settingsJson: job.kbSettings,
      });
      if (!imageModel) {
        throw new AppError({
          code: 'MODEL_NOT_CONFIGURED',
          message: '已开启图片自动索引，但知识库未配置图片理解模型',
          status: 422,
          details: { retryable: false },
        });
      }
      const storage = createPrivateObjectStorage(getServerConfig());
      const buffer = await storage.getObject(job.ossKey);
      await assertNotCancelled(job.id, input.signal);
      const mimeType =
        job.documentFormat === 'jpg' ? 'image/jpeg' : `image/${job.documentFormat || 'png'}`;
      const description = await ModelGateway.describeImageWithModel(job.userId, imageModel, {
        signal: input.signal,
        base64: buffer.toString('base64'),
        mimeType,
        prompt: buildImageCaptionPrompt(),
      });
      if (!description) {
        throw new AppError({
          code: 'IMPORT_FAILED',
          message: '图片理解模型未返回有效描述',
          status: 422,
          details: { reason: 'empty_image_caption', retryable: false },
        });
      }
      const imageChunks: DocumentChunk[] = [
        {
          chunk_index: 0,
          text: description,
          content_hash: hashChunkText(description),
          metadata: { image_caption: true } as DocumentChunk['metadata'],
        },
      ];
      const embeddingModel = await resolveKbEmbeddingModel(job.userId, {
        id: job.kbId,
        embeddingModelId: job.kbEmbeddingModelId,
        settingsJson: job.kbSettings,
      });
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'embed',
        progress: 60,
        signal: input.signal,
      });
      const imageEmbeddings = await ModelGateway.embedTextsWithModel(
        job.userId,
        embeddingModel,
        imageChunks.map((chunk) =>
          buildChunkIndexText(chunk.text, job.documentName, imageParams.index_prefix_title),
        ),
        { signal: input.signal },
      );
      if (imageEmbeddings.length !== imageChunks.length) {
        throw new Error('Embedding count mismatch');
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
        cleanedText: description,
        chunks: imageChunks,
        embeddings: imageEmbeddings,
      });
      getLogger().info({
        event: 'import.job_succeeded',
        msg: 'image document described by vision model and indexed',
        request_id: input.requestId,
        job_id: job.id,
        document_id: job.documentId,
        chunk_count: imageChunks.length,
      });
      return { status: 'succeeded', chunkCount: imageChunks.length };
    }

    let cleanedText: string;
    let parsedBlocks: ParsedTextBlock[];
    let sourceMetadata: { sizeBytes: number; mimeType: string; contentHash: string } | undefined;
    if (job.sourceType === 'custom_text') {
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'parse',
        progress: 10,
        signal: input.signal,
      });
      cleanedText = job.rawText;
      parsedBlocks = [{ text: job.rawText, metadata: {} }];
      sourceMetadata = {
        sizeBytes: Buffer.byteLength(job.rawText, 'utf8'),
        mimeType: 'text/plain; charset=utf-8',
        contentHash: createHash('sha256').update(job.rawText, 'utf8').digest('hex'),
      };
    } else if (job.sourceType === 'url') {
      const fetcher = input.urlFetcher ?? fetchUrlDocument;
      const fetched = await fetcher(job.sourceRef, input.signal);
      await assertNotCancelled(job.id, input.signal);
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'parse',
        progress: 10,
        signal: input.signal,
      });
      const parsed = await parseDocument({
        format: 'html',
        buffer: fetched.buffer,
        htmlSelector: readWebSelector(job.parseConfig),
      });
      cleanedText = parsed.cleanedText;
      parsedBlocks = parsed.blocks;
      sourceMetadata = {
        sizeBytes: fetched.sizeBytes,
        mimeType: fetched.mimeType,
        contentHash: fetched.contentHash,
      };
    } else {
      await updateStage({
        jobId: job.id,
        userId: job.userId,
        stage: 'parse',
        progress: 10,
        signal: input.signal,
      });
      if (job.reindexSnapshot?.mode === 'document' && !job.ossKey) {
        if (!job.rawText.trim()) {
          throw new AppError({
            code: 'IMPORT_FAILED',
            message: '资料原始文件不存在',
            status: 422,
            details: { reason: 'source_missing', retryable: false },
          });
        }
        cleanedText = job.rawText;
        parsedBlocks = [{ text: job.rawText, metadata: {} }];
      } else {
        if (!job.ossKey) {
          throw new AppError({
            code: 'IMPORT_FAILED',
            message: '资料原始文件不存在',
            status: 422,
            details: { reason: 'source_missing', retryable: false },
          });
        }
        const storage = createPrivateObjectStorage(getServerConfig());
        const buffer = await storage.getObject(job.ossKey);
        await assertNotCancelled(job.id, input.signal);
        const fileParams = resolveJobImportParams(job.parseConfig);
        const parsed = await parseDocument({
          format: job.documentFormat as Parameters<typeof parseDocument>[0]['format'],
          buffer,
          ...(fileParams.custom_pdf_parse && job.documentFormat === 'pdf'
            ? { enhancedPdf: true }
            : {}),
        });
        cleanedText = parsed.cleanedText;
        parsedBlocks = parsed.blocks;
      }
    }
    await assertNotCancelled(job.id, input.signal);

    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'clean',
      progress: 25,
      signal: input.signal,
    });

    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'chunk',
      progress: 40,
      signal: input.signal,
    });
    const importParams = resolveJobImportParams(job.parseConfig);
    let docChunks = chunkWithImportParams(parsedBlocks, importParams);
    if (docChunks.length === 0) {
      throw new AppError({
        code: 'IMPORT_FAILED',
        message: '文档未生成可索引分块',
        status: 422,
        details: { reason: 'empty_content' },
      });
    }

    // F01: QA extraction replaces raw chunks; failures fall back to raw chunks.
    if (importParams.training_type === 'qa') {
      const textModel = await resolveKbTextModel(job.userId, {
        id: job.kbId,
        embeddingModelId: job.kbEmbeddingModelId,
        settingsJson: job.kbSettings,
      });
      const qaChunks: DocumentChunk[] = [];
      for (const chunk of docChunks) {
        await assertNotCancelled(job.id, input.signal);
        try {
          const raw = await ModelGateway.completeTextWithModel(
            job.userId,
            textModel,
            [{ role: 'user', content: buildQaPrompt(chunk.text) }],
            { signal: input.signal },
          );
          const pairs = parseQaResponse(raw);
          if (pairs.length > 0) {
            qaChunks.push(...qaPairsToChunks(pairs, chunk));
            continue;
          }
        } catch (error) {
          if (error instanceof ImportJobCancelledError) throw error;
          getLogger().warn({
            event: 'import.qa_extraction_fallback',
            msg: 'QA extraction failed or empty; keeping raw chunk',
            job_id: job.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        qaChunks.push(chunk);
      }
      if (qaChunks.length > 0) {
        docChunks = reindexChunks(qaChunks);
      }
    }
    await assertNotCancelled(job.id, input.signal);

    await updateStage({
      jobId: job.id,
      userId: job.userId,
      stage: 'embed',
      progress: 50,
      signal: input.signal,
    });
    const embeddingModel = await resolveKbEmbeddingModel(job.userId, {
      id: job.kbId,
      embeddingModelId: job.kbEmbeddingModelId,
      settingsJson: job.kbSettings,
    });

    // 索引增强（知识增强）：为分块生成潜在问题与摘要并写入独立索引行，提升措辞不一致问题的召回。
    // 任一调用失败只降级跳过该分块并记录告警，不阻断主入库链路。
    let extraIndexes:
      | Array<{
          sourceIndex: number;
          specs: ExtraIndexSpec[];
          embeddings: number[][];
        }>
      | undefined;
    const enrichmentEnabled = getServerConfig().rag.indexEnrichmentEnabled;
    if (enrichmentEnabled && importParams.auto_indexes && importParams.training_type === 'chunk') {
      try {
        const textModel = await resolveKbTextModel(job.userId, {
          id: job.kbId,
          embeddingModelId: job.kbEmbeddingModelId,
          settingsJson: job.kbSettings,
        });
        const extras: Array<{
          sourceIndex: number;
          specs: ExtraIndexSpec[];
          embeddings: number[][];
        }> = [];
        let failedChunks = 0;
        for (let index = 0; index < docChunks.length; index += 1) {
          const chunk = docChunks[index];
          if (!chunk) continue;
          await assertNotCancelled(job.id, input.signal);
          try {
            const raw = await ModelGateway.completeTextWithModel(
              job.userId,
              textModel,
              [{ role: 'user', content: buildAutoIndexPrompt(chunk.text) }],
              { signal: input.signal, firstChunkTimeoutMs: 60_000 },
            );
            const payload = parseAutoIndexResponse(raw);
            const specs = payload ? autoIndexesToSpecs(payload) : [];
            if (specs.length === 0) continue;
            const vectors = await ModelGateway.embedTextsWithModel(
              job.userId,
              embeddingModel,
              specs.map((spec) => spec.indexText),
              { signal: input.signal },
            );
            if (vectors.length !== specs.length) {
              throw new Error('Embedding count mismatch');
            }
            extras.push({ sourceIndex: index, specs, embeddings: vectors });
          } catch (error) {
            if (error instanceof ImportJobCancelledError) throw error;
            failedChunks += 1;
            getLogger().warn({
              event: 'import.index_enrichment_failed',
              msg: 'auto index generation failed; keeping chunk without extra index',
              job_id: job.id,
              document_id: job.documentId,
              chunk_index: chunk.chunk_index,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        if (extras.length > 0) {
          extraIndexes = extras;
        }
        getLogger().info({
          event: 'import.index_enrichment',
          msg: 'auto index enrichment finished',
          job_id: job.id,
          document_id: job.documentId,
          chunk_count: docChunks.length,
          enriched_chunk_count: extras.length,
          failed_chunk_count: failedChunks,
        });
      } catch (error) {
        if (error instanceof ImportJobCancelledError) throw error;
        getLogger().warn({
          event: 'import.index_enrichment_failed',
          msg: 'auto index enrichment degraded; main import continues',
          job_id: job.id,
          document_id: job.documentId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const embeddings = await ModelGateway.embedTextsWithModel(
      job.userId,
      embeddingModel,
      docChunks.map((chunk) =>
        buildChunkIndexText(chunk.text, job.documentName, importParams.index_prefix_title),
      ),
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
      if (!isValidEmbeddingVector(vector)) {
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
      ...(extraIndexes ? { extraIndexes } : {}),
      ...(sourceMetadata ? { sourceMetadata } : {}),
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
