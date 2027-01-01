import 'server-only';
import { createHash } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import {
  chatRuns,
  chatSessions,
  chunks,
  documents,
  idempotencyKeys,
  knowledgeBases,
  modelServices,
  models,
  retrievalLogs,
} from '@/lib/db/schema';
import { AppError, type ErrorCode } from '@/lib/errors/app_error';
import { parseIdempotencyKey } from '@/lib/ingestion/validation';
import { getLogger } from '@/lib/logger';
import { loadPromptMemories } from '@/lib/memory/service';
import {
  CHAT_FIRST_CHUNK_TIMEOUT_MS,
  CHAT_FIRST_CONTENT_BUDGET_MS,
  CHAT_MAX_OUTPUT_TOKENS,
  CHAT_PHASE_BUDGET_MS,
  CHAT_PROVIDER_MAX_ATTEMPTS,
  CHAT_RETRY_DELAYS_MS,
  type ChatMessage,
  type ChatUsage,
} from '@/lib/model/chat_client';
import { resolveRerankModel } from '@/lib/model/auto_select';
import { ModelGateway } from '@/lib/model/gateway';
import { resolveModelById, type ResolvedModelConfig } from '@/lib/model/service';
import type { ReasoningEffort } from '@/lib/model/validation';
import { recordUsageEvent } from '@/lib/usage/record';
import { optimizeSearchQuery } from '@/lib/retrieval/query_optimize';
import { rewriteRetrievalQuery } from '@/lib/retrieval/query_rewrite';
import { searchKnowledgeChunks, type RetrievalCitation } from '@/lib/retrieval/service';
import { getEffectiveRetrievalSettings } from '@/lib/settings/retrieval';
import {
  buildChatPrompt,
  FALLBACK_NO_HIT_ANSWER,
  DEGRADED_NO_HIT_ANSWER,
  selectReferencedCitations,
  type PromptAttachmentExcerpt,
} from './prompts';
import {
  buildOutputComplianceLogFields,
  evaluateOutputCompliance,
  OUTPUT_COMPLIANCE_BLOCKED_MESSAGE,
  OUTPUT_COMPLIANCE_ERROR_CODE,
  type OutputComplianceResult,
} from './compliance';
import { findDanglingCitationIndexes, stripDanglingCitationMarkers } from './grounding';
import {
  computeAnswerConfidence,
  parseStoredConfidence,
  type AnswerConfidence,
} from './confidence';
import {
  hasRetrievalScope,
  normalizeAnswerType,
  resolveAnswerType,
  shouldRefuseOnMiss,
  type AnswerType,
} from './miss_gate';
import { createSseResponse, encodeSseDone, formatSseEvent } from './sse';
import {
  deriveSessionTitle,
  type ChatListQuery,
  type CreateRunInput,
  type CreateSessionInput,
} from './validation';

export const CHAT_RUNS_ENDPOINT = 'POST /api/v1/chat/sessions/{id}/runs';
export const CHAT_RETRY_ENDPOINT = 'POST /api/v1/chat/runs/{id}/retry';
const DEFAULT_SESSION_TITLE = '新对话';

/**
 * 默认会话名带上创建时刻，避免侧栏出现多个完全相同的「新对话」，
 * 首轮提问成功后仍会被问题摘要覆盖。
 */
function buildDefaultSessionTitle(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${DEFAULT_SESSION_TITLE} ${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const ACTIVE_RUN_STATUSES = ['pending', 'retrieving', 'generating'] as const;
const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'partial', 'cancelled'] as const;
const MAX_ATTACHMENT_CHUNKS = 20;

export interface ChatSessionDto {
  id: string;
  title: string;
  kb_ids: string[];
  status: 'active' | 'deleted';
  created_at: string;
  updated_at: string;
}

export interface ChatSessionPage {
  items: ChatSessionDto[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    has_more: boolean;
  };
}

export interface ChatCitationSnapshot {
  kb_id: string;
  document_id: string;
  chunk_id: string;
  document_name: string;
  chunk_index: number;
  similarity: number;
  quality_score?: number;
  matched_via?: 'chunk' | 'auto_index_question' | 'auto_index_summary' | 'auto_index_custom';
  text: string;
  metadata: Record<string, unknown>;
  document_deleted: boolean;
}

export interface ChatMemoryRef {
  id: string;
  content: string;
}

export interface ChatRunAttachmentDto {
  document_id: string;
  name: string;
  size_bytes: number | null;
}

export interface ChatRunDto {
  id: string;
  session_id: string;
  question: string;
  answer: string | null;
  thinking: string | null;
  memory_refs: ChatMemoryRef[];
  answer_type: AnswerType;
  status: string;
  citations: ChatCitationSnapshot[];
  confidence: AnswerConfidence | null;
  model_id: string | null;
  provider_fallback: boolean;
  error_code: string | null;
  latency_ms: number | null;
  created_at: string;
  attachments: ChatRunAttachmentDto[];
}

export interface ChatSessionDetail {
  session: ChatSessionDto;
  runs: ChatRunDto[];
}

export interface PreparedRunResult {
  run: ChatRunDto;
  replayed: boolean;
}

type ChatRunRow = typeof chatRuns.$inferSelect;
type ChatSessionRow = typeof chatSessions.$inferSelect;
type ChatDb = ReturnType<typeof getDb>;
type ChatTx = Parameters<Parameters<ChatDb['transaction']>[0]>[0];
type QueryExecutor = ChatDb | ChatTx;

interface ResolvedAttachment {
  id: string;
  kb_id: string;
  name: string;
}

function sessionNotFound(): AppError {
  return new AppError({
    code: 'CHAT_SESSION_NOT_FOUND',
    message: '会话不存在或已删除',
    status: 404,
  });
}

function runNotFound(): AppError {
  return new AppError({
    code: 'CHAT_RUN_NOT_FOUND',
    message: '对话运行不存在',
    status: 404,
  });
}

function runInProgress(): AppError {
  return new AppError({
    code: 'CHAT_RUN_IN_PROGRESS',
    message: '当前会话已有正在进行的回答，请等待完成或先取消',
    status: 409,
  });
}

function idempotencyConflict(): AppError {
  return new AppError({
    code: 'IDEMPOTENCY_CONFLICT',
    message: '相同幂等键对应了不同的请求内容',
    status: 409,
  });
}

function kbNotFound(): AppError {
  return new AppError({
    code: 'KB_NOT_FOUND',
    message: '知识库不存在或已删除',
    status: 404,
  });
}

function documentNotFound(): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_FOUND',
    message: '附件不存在或无权访问',
    status: 404,
  });
}

function documentNotReady(message = '附件资料尚未完成索引或已被禁用，暂时不能用于对话'): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_READY',
    message,
    status: 409,
  });
}

function toSessionDto(row: ChatSessionRow): ChatSessionDto {
  return {
    id: row.id,
    title: row.title,
    kb_ids: row.kbIds,
    status: row.status === 'deleted' ? 'deleted' : 'active',
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

function normalizeCitation(raw: unknown): ChatCitationSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (
    typeof record.kb_id !== 'string' ||
    typeof record.document_id !== 'string' ||
    typeof record.chunk_id !== 'string' ||
    typeof record.document_name !== 'string' ||
    typeof record.chunk_index !== 'number' ||
    typeof record.similarity !== 'number' ||
    typeof record.text !== 'string'
  ) {
    return null;
  }
  return {
    kb_id: record.kb_id,
    document_id: record.document_id,
    chunk_id: record.chunk_id,
    document_name: record.document_name,
    chunk_index: record.chunk_index,
    similarity: record.similarity,
    text: record.text,
    metadata:
      record.metadata && typeof record.metadata === 'object' && !Array.isArray(record.metadata)
        ? (record.metadata as Record<string, unknown>)
        : {},
    document_deleted: record.document_deleted === true,
  };
}

function parseStoredCitations(raw: unknown): ChatCitationSnapshot[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map(normalizeCitation).filter((item): item is ChatCitationSnapshot => item !== null);
}

function parseStoredMemoryRefs(raw: unknown): ChatMemoryRef[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map((item): ChatMemoryRef | null => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const record = item as { id?: unknown; content?: unknown };
      if (typeof record.id !== 'string' || typeof record.content !== 'string') {
        return null;
      }
      return { id: record.id, content: record.content };
    })
    .filter((item): item is ChatMemoryRef => item !== null);
}

function toRunDto(
  row: ChatRunRow,
  citations: ChatCitationSnapshot[],
  attachments: ChatRunAttachmentDto[] = [],
): ChatRunDto {
  return {
    id: row.id,
    session_id: row.sessionId,
    question: row.question,
    answer: row.answer,
    thinking: row.thinking,
    memory_refs: parseStoredMemoryRefs(row.memoryRefsJson),
    answer_type: normalizeAnswerType(row.answerType),
    status: row.status,
    citations,
    confidence: parseStoredConfidence(row.confidenceJson),
    model_id: row.modelId,
    provider_fallback: row.providerFallback,
    error_code: row.errorCode,
    latency_ms: row.latencyMs,
    created_at: row.createdAt.toISOString(),
    attachments,
  };
}

function snapshotCitation(citation: RetrievalCitation): ChatCitationSnapshot {
  return {
    kb_id: citation.kb_id,
    document_id: citation.document_id,
    chunk_id: citation.chunk_id,
    document_name: citation.document_name,
    chunk_index: citation.chunk_index,
    similarity: citation.similarity,
    quality_score: citation.quality_score,
    matched_via: citation.matched_via,
    text: citation.text,
    metadata: citation.metadata,
    document_deleted: false,
  };
}

async function markDeletedCitations(
  executor: QueryExecutor,
  userId: string,
  citations: ChatCitationSnapshot[],
): Promise<ChatCitationSnapshot[]> {
  if (citations.length === 0) {
    return [];
  }
  const documentIds = Array.from(new Set(citations.map((item) => item.document_id)));
  const existing = await executor
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        eq(documents.userId, userId),
        inArray(documents.id, documentIds),
        isNull(documents.deletedAt),
      ),
    );
  const existingIds = new Set(existing.map((item) => item.id));
  return citations.map((item) => ({
    ...item,
    document_deleted: !existingIds.has(item.document_id),
  }));
}

async function getActiveSessionRow(
  executor: QueryExecutor,
  userId: string,
  sessionId: string,
  lock = false,
): Promise<ChatSessionRow> {
  const query = executor
    .select()
    .from(chatSessions)
    .where(
      and(
        eq(chatSessions.id, sessionId),
        eq(chatSessions.userId, userId),
        eq(chatSessions.status, 'active'),
        isNull(chatSessions.deletedAt),
      ),
    )
    .limit(1);
  const [row] = lock ? await query.for('update') : await query;
  if (!row) {
    throw sessionNotFound();
  }
  return row;
}

async function resolveOwnedKbs(
  userId: string,
  requestedIds: string[],
  strict: boolean,
): Promise<string[]> {
  if (requestedIds.length === 0) {
    return [];
  }
  const rows = await getDb()
    .select({ id: knowledgeBases.id })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        inArray(knowledgeBases.id, requestedIds),
        eq(knowledgeBases.status, 'active'),
        isNull(knowledgeBases.deletedAt),
      ),
    );
  const found = new Set(rows.map((row) => row.id));
  if (strict && found.size !== requestedIds.length) {
    throw kbNotFound();
  }
  return requestedIds.filter((id) => found.has(id));
}

async function resolveAttachments(
  userId: string,
  requestedIds: string[],
  strict: boolean,
): Promise<ResolvedAttachment[]> {
  if (requestedIds.length === 0) {
    return [];
  }
  const rows = await getDb()
    .select({
      id: documents.id,
      kbId: documents.kbId,
      name: documents.name,
      docType: documents.docType,
      status: documents.status,
      isDisabled: documents.isDisabled,
    })
    .from(documents)
    .where(
      and(
        eq(documents.userId, userId),
        inArray(documents.id, requestedIds),
        isNull(documents.deletedAt),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (strict && byId.size !== requestedIds.length) {
    throw documentNotFound();
  }
  const kbIds = Array.from(new Set(rows.map((row) => row.kbId)));
  const activeKbs = new Set(await resolveOwnedKbs(userId, kbIds, false));
  const results: ResolvedAttachment[] = [];
  for (const id of requestedIds) {
    const row = byId.get(id);
    if (!row) {
      continue;
    }
    if (row.docType === 'image') {
      if (strict) {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          message: '请求参数校验失败',
          status: 400,
          details: {
            issues: [{ field: 'attachments', message: '当前仅支持关联已索引的文本资料作为附件' }],
          },
        });
      }
      continue;
    }
    if (row.status !== 'indexed' || row.isDisabled) {
      if (strict) {
        throw documentNotReady();
      }
      continue;
    }
    if (!activeKbs.has(row.kbId)) {
      if (strict) {
        throw documentNotReady('附件所属知识库不存在或已删除，暂时不能用于对话');
      }
      continue;
    }
    results.push({ id: row.id, kb_id: row.kbId, name: row.name });
  }
  return results;
}

async function hasActiveRun(executor: QueryExecutor, sessionId: string): Promise<boolean> {
  const [row] = await executor
    .select({ id: chatRuns.id })
    .from(chatRuns)
    .where(
      and(eq(chatRuns.sessionId, sessionId), inArray(chatRuns.status, [...ACTIVE_RUN_STATUSES])),
    )
    .limit(1);
  return Boolean(row);
}

async function lookupIdempotentRun(input: {
  executor: QueryExecutor;
  userId: string;
  endpoint: string;
  key: string;
  requestHash: string;
  now: Date;
  lock: boolean;
}): Promise<ChatRunRow | null> {
  const base = input.executor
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
  const [record] = input.lock ? await base.for('update') : await base;
  if (!record) {
    return null;
  }
  if (record.expiresAt.getTime() <= input.now.getTime()) {
    await input.executor.delete(idempotencyKeys).where(eq(idempotencyKeys.id, record.id));
    return null;
  }
  if (record.requestHash !== input.requestHash) {
    throw idempotencyConflict();
  }
  if (record.resourceType !== 'chat_run' || !record.resourceId) {
    return null;
  }
  const [run] = await input.executor
    .select()
    .from(chatRuns)
    .where(and(eq(chatRuns.id, record.resourceId), eq(chatRuns.userId, input.userId)))
    .limit(1);
  if (!run) {
    return null;
  }
  if ((ACTIVE_RUN_STATUSES as readonly string[]).includes(run.status)) {
    throw runInProgress();
  }
  const citations = await markDeletedCitations(
    input.executor,
    input.userId,
    parseStoredCitations(run.citationsJson),
  );
  return { ...run, citationsJson: citations } as ChatRunRow;
}

/** Builds a stable SHA-256 hash for idempotency request comparison. */
export function hashRequestPayload(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export async function listChatSessions(
  userId: string,
  query: ChatListQuery,
): Promise<ChatSessionPage> {
  const db = getDb();
  const where = and(
    eq(chatSessions.userId, userId),
    eq(chatSessions.status, 'active'),
    isNull(chatSessions.deletedAt),
  );
  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(chatSessions)
    .where(where);
  const rows = await db
    .select()
    .from(chatSessions)
    .where(where)
    .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.id))
    .limit(query.page_size)
    .offset((query.page - 1) * query.page_size);
  const total = Number(countRow?.count ?? 0);
  return {
    items: rows.map(toSessionDto),
    pagination: {
      page: query.page,
      page_size: query.page_size,
      total,
      has_more: query.page * query.page_size < total,
    },
  };
}

export async function createChatSession(
  userId: string,
  input: CreateSessionInput,
): Promise<ChatSessionDto> {
  const kbIds = await resolveOwnedKbs(userId, input.kb_ids, true);
  const [created] = await getDb()
    .insert(chatSessions)
    .values({
      userId,
      title: input.title ?? buildDefaultSessionTitle(),
      kbIds,
      modelId: input.model_id ?? null,
      status: 'active',
    })
    .returning();
  if (!created) {
    throw new Error('Chat session insert returned no row');
  }
  getLogger().info({
    event: 'chat.session_created',
    msg: 'chat session created',
    session_id: created.id,
    kb_count: kbIds.length,
  });
  return toSessionDto(created);
}

export async function getChatSessionDetail(
  userId: string,
  sessionId: string,
): Promise<ChatSessionDetail> {
  const db = getDb();
  const session = await getActiveSessionRow(db, userId, sessionId);
  const runRows = await db
    .select()
    .from(chatRuns)
    .where(and(eq(chatRuns.sessionId, sessionId), eq(chatRuns.userId, userId)))
    .orderBy(asc(chatRuns.createdAt), asc(chatRuns.id));
  const attachmentIds = Array.from(
    new Set(
      runRows
        .flatMap((row) =>
          Array.isArray(row.attachmentDocumentIds) ? row.attachmentDocumentIds : [],
        )
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  );
  const attachmentDocs = attachmentIds.length
    ? await db
        .select({ id: documents.id, name: documents.name, sizeBytes: documents.sizeBytes })
        .from(documents)
        .where(and(eq(documents.userId, userId), inArray(documents.id, attachmentIds)))
    : [];
  const attachmentMap = new Map(attachmentDocs.map((doc) => [doc.id, doc]));
  const runs: ChatRunDto[] = [];
  for (const row of runRows) {
    const citations = await markDeletedCitations(
      db,
      userId,
      parseStoredCitations(row.citationsJson),
    );
    const runAttachmentIds = Array.isArray(row.attachmentDocumentIds)
      ? row.attachmentDocumentIds
      : [];
    const attachments = runAttachmentIds
      .map((documentId) => attachmentMap.get(documentId))
      .filter((doc): doc is (typeof attachmentDocs)[number] => Boolean(doc && doc.name))
      .map((doc) => ({
        document_id: doc.id,
        name: doc.name,
        size_bytes: doc.sizeBytes ?? null,
      }));
    runs.push(toRunDto(row, citations, attachments));
  }
  return { session: toSessionDto(session), runs };
}

/**
 * 设置会话级模型偏好。传 null 表示清除，回到账户默认绑定。
 * 只改偏好，不改 account 绑定。
 */
export async function updateChatSessionModel(
  userId: string,
  sessionId: string,
  modelId: string | null,
): Promise<ChatSessionDto> {
  const db = getDb();
  const updated = await db.transaction(async (tx) => {
    await getActiveSessionRow(tx, userId, sessionId, true);
    const [row] = await tx
      .update(chatSessions)
      .set({ modelId, updatedAt: new Date() })
      .where(eq(chatSessions.id, sessionId))
      .returning();
    if (!row) {
      throw sessionNotFound();
    }
    return row;
  });
  getLogger().info({
    event: 'chat.session_model_updated',
    msg: 'chat session model preference updated',
    session_id: sessionId,
    has_model: Boolean(modelId),
  });
  return toSessionDto(updated);
}

export async function updateChatSessionTitle(
  userId: string,
  sessionId: string,
  title: string,
): Promise<ChatSessionDto> {
  const db = getDb();
  const updated = await db.transaction(async (tx) => {
    await getActiveSessionRow(tx, userId, sessionId, true);
    const [row] = await tx
      .update(chatSessions)
      .set({ title, updatedAt: new Date() })
      .where(eq(chatSessions.id, sessionId))
      .returning();
    if (!row) {
      throw sessionNotFound();
    }
    return row;
  });
  getLogger().info({
    event: 'chat.session_updated',
    msg: 'chat session title updated',
    session_id: sessionId,
  });
  return toSessionDto(updated);
}

export async function deleteChatSession(userId: string, sessionId: string): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    await getActiveSessionRow(tx, userId, sessionId, true);
    if (await hasActiveRun(tx, sessionId)) {
      throw runInProgress();
    }
    const now = new Date();
    await tx
      .update(chatSessions)
      .set({ status: 'deleted', deletedAt: now, updatedAt: now })
      .where(eq(chatSessions.id, sessionId));
  });
  getLogger().info({
    event: 'chat.session_deleted',
    msg: 'chat session soft deleted',
    session_id: sessionId,
  });
}

async function reserveRun(input: {
  userId: string;
  sessionId: string;
  question: string;
  kbIds: string[];
  attachmentDocumentIds: string[];
  reasoningEffort?: ReasoningEffort | null;
  /** 提问时显式选择的模型；为空表示使用账户默认绑定。 */
  modelId?: string | null;
  /** 选择来源，用于事后归因。 */
  modelSource?: string | null;
  endpoint: string;
  idempotencyKey: string | null;
  requestHash: string;
  updateTitleOnFirstRun: boolean;
}): Promise<PreparedRunResult> {
  const db = getDb();
  const now = new Date();
  if (input.idempotencyKey) {
    const precheck = await lookupIdempotentRun({
      executor: db,
      userId: input.userId,
      endpoint: input.endpoint,
      key: input.idempotencyKey,
      requestHash: input.requestHash,
      now,
      lock: false,
    });
    if (precheck) {
      return {
        run: toRunDto(precheck, parseStoredCitations(precheck.citationsJson)),
        replayed: true,
      };
    }
  }

  const result = await db.transaction(async (tx) => {
    const session = await getActiveSessionRow(tx, input.userId, input.sessionId, true);
    if (input.idempotencyKey) {
      const replay = await lookupIdempotentRun({
        executor: tx,
        userId: input.userId,
        endpoint: input.endpoint,
        key: input.idempotencyKey,
        requestHash: input.requestHash,
        now,
        lock: true,
      });
      if (replay) {
        return {
          run: toRunDto(replay, parseStoredCitations(replay.citationsJson)),
          replayed: true,
        };
      }
    }
    if (await hasActiveRun(tx, input.sessionId)) {
      throw runInProgress();
    }
    let nextTitle = session.title;
    if (input.updateTitleOnFirstRun && session.title.startsWith(DEFAULT_SESSION_TITLE)) {
      const [previous] = await tx
        .select({ id: chatRuns.id })
        .from(chatRuns)
        .where(eq(chatRuns.sessionId, input.sessionId))
        .limit(1);
      if (!previous) {
        const baseTitle = deriveSessionTitle(input.question) || DEFAULT_SESSION_TITLE;
        // 同一用户下会话标题必须可区分：重名时追加创建时刻，
        // 避免侧栏出现两条完全相同的记录而无法判断该点进哪一条。
        const [duplicate] = await tx
          .select({ id: chatSessions.id })
          .from(chatSessions)
          .where(and(eq(chatSessions.userId, session.userId), eq(chatSessions.title, baseTitle)))
          .limit(1);
        if (duplicate) {
          const pad = (value: number) => String(value).padStart(2, '0');
          nextTitle = `${baseTitle} · ${pad(now.getHours())}:${pad(now.getMinutes())}`;
        } else {
          nextTitle = baseTitle;
        }
      }
    }
    const [created] = await tx
      .insert(chatRuns)
      .values({
        userId: input.userId,
        sessionId: input.sessionId,
        question: input.question,
        answerType: 'rag',
        kbIds: input.kbIds,
        attachmentDocumentIds: input.attachmentDocumentIds,
        reasoningEffort: input.reasoningEffort ?? null,
        modelId: input.modelId ?? null,
        modelSource: input.modelSource ?? null,
        status: 'pending',
      })
      .returning();
    if (!created) {
      throw new Error('Chat run insert returned no row');
    }
    await tx
      .update(chatSessions)
      .set({ title: nextTitle, updatedAt: now })
      .where(eq(chatSessions.id, input.sessionId));
    if (input.idempotencyKey) {
      await tx.insert(idempotencyKeys).values({
        userId: input.userId,
        endpoint: input.endpoint,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        resourceType: 'chat_run',
        resourceId: created.id,
        responseStatus: 200,
        responseJson: { run_id: created.id },
        expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      });
    }
    return { run: toRunDto(created, []), replayed: false };
  });
  getLogger().info({
    event: result.replayed ? 'chat.run_replayed' : 'chat.run_created',
    msg: result.replayed ? 'chat run replayed' : 'chat run created',
    run_id: result.run.id,
    session_id: input.sessionId,
    kb_count: input.kbIds.length,
    attachment_count: input.attachmentDocumentIds.length,
  });
  return result;
}

/** Validates attachments/knowledge bases and reserves one new pending run. */
export async function createChatRun(
  userId: string,
  sessionId: string,
  input: CreateRunInput,
  rawIdempotencyKey: string | null,
): Promise<PreparedRunResult> {
  const idempotencyKey = parseIdempotencyKey(rawIdempotencyKey);
  const endpoint = CHAT_RUNS_ENDPOINT;
  const requestHash = hashRequestPayload({
    endpoint,
    session_id: sessionId,
    question: input.question,
    kb_ids: input.kb_ids ?? null,
    attachment_document_ids: input.attachment_document_ids,
    reasoning_effort: input.reasoning_effort ?? null,
  });
  const db = getDb();
  const activeSession = await getActiveSessionRow(db, userId, sessionId);
  // 选择链：本次请求 > 会话偏好 > 自动选模（首个启用服务商下首个启用对话模型）。
  const requestedModelId = input.model_id ?? null;
  const sessionModelId = (activeSession as { modelId?: string | null }).modelId ?? null;
  const resolvedModelId = requestedModelId ?? sessionModelId;
  const modelSource = requestedModelId ? 'request' : sessionModelId ? 'session' : 'auto';
  if (idempotencyKey) {
    const replay = await lookupIdempotentRun({
      executor: db,
      userId,
      endpoint,
      key: idempotencyKey,
      requestHash,
      now: new Date(),
      lock: false,
    });
    if (replay) {
      return { run: toRunDto(replay, parseStoredCitations(replay.citationsJson)), replayed: true };
    }
  }
  const kbIds =
    input.kb_ids !== undefined
      ? await resolveOwnedKbs(userId, input.kb_ids, true)
      : await resolveOwnedKbs(userId, activeSession.kbIds, false);
  // 先校验附件归属与可用性；附件内容随后通过 attachment_material 单独注入提示词，
  // 不并入知识库检索范围——挂一个附件不应等于放开它所在的整个知识库。
  await resolveAttachments(userId, input.attachment_document_ids, true);
  const effectiveKbIds = kbIds;
  return reserveRun({
    userId,
    sessionId,
    question: input.question,
    kbIds: effectiveKbIds,
    attachmentDocumentIds: input.attachment_document_ids,
    reasoningEffort: input.reasoning_effort ?? null,
    modelId: resolvedModelId,
    modelSource,
    endpoint,
    idempotencyKey,
    requestHash,
    updateTitleOnFirstRun: true,
  });
}

/** Creates a fresh run from a terminal source run without mutating the source. */
export async function retryChatRun(
  userId: string,
  sourceRunId: string,
  rawIdempotencyKey: string | null,
): Promise<PreparedRunResult> {
  const idempotencyKey = parseIdempotencyKey(rawIdempotencyKey);
  const endpoint = CHAT_RETRY_ENDPOINT;
  const db = getDb();
  const [source] = await db
    .select()
    .from(chatRuns)
    .where(and(eq(chatRuns.id, sourceRunId), eq(chatRuns.userId, userId)))
    .limit(1);
  if (!source) {
    throw runNotFound();
  }
  if ((ACTIVE_RUN_STATUSES as readonly string[]).includes(source.status)) {
    throw runInProgress();
  }
  if (!(TERMINAL_RUN_STATUSES as readonly string[]).includes(source.status)) {
    throw new AppError({
      code: 'CONFLICT',
      message: '当前对话运行状态不支持重试',
      status: 409,
    });
  }
  const requestHash = hashRequestPayload({
    endpoint,
    source_run_id: sourceRunId,
    question: source.question,
    kb_ids: source.kbIds,
    attachment_document_ids: source.attachmentDocumentIds,
  });
  if (idempotencyKey) {
    const replay = await lookupIdempotentRun({
      executor: db,
      userId,
      endpoint,
      key: idempotencyKey,
      requestHash,
      now: new Date(),
      lock: false,
    });
    if (replay) {
      return { run: toRunDto(replay, parseStoredCitations(replay.citationsJson)), replayed: true };
    }
  }
  return reserveRun({
    userId,
    sessionId: source.sessionId,
    question: source.question,
    kbIds: source.kbIds,
    attachmentDocumentIds: source.attachmentDocumentIds,
    reasoningEffort: (source.reasoningEffort as ReasoningEffort | null) ?? null,
    endpoint,
    idempotencyKey,
    requestHash,
    updateTitleOnFirstRun: false,
  }).then((result) => {
    if (!result.replayed) {
      getLogger().info({
        event: 'chat.run_retried',
        msg: 'chat run retried',
        source_run_id: sourceRunId,
        run_id: result.run.id,
        session_id: source.sessionId,
      });
    }
    return result;
  });
}

async function loadHistoricalRuns(
  executor: QueryExecutor,
  userId: string,
  sessionId: string,
  currentRunId: string,
): Promise<Array<{ question: string; answer: string }>> {
  const rows = await executor
    .select({ question: chatRuns.question, answer: chatRuns.answer })
    .from(chatRuns)
    .where(
      and(
        eq(chatRuns.sessionId, sessionId),
        eq(chatRuns.userId, userId),
        ne(chatRuns.id, currentRunId),
        inArray(chatRuns.status, ['completed', 'partial']),
        sql`${chatRuns.answer} IS NOT NULL AND btrim(${chatRuns.answer}) <> ''`,
      ),
    )
    .orderBy(desc(chatRuns.createdAt), desc(chatRuns.id))
    .limit(10);
  return rows
    .filter((row): row is { question: string; answer: string } => Boolean(row.answer))
    .reverse();
}

async function loadAttachmentExcerpts(
  executor: QueryExecutor,
  userId: string,
  attachmentIds: string[],
): Promise<PromptAttachmentExcerpt[]> {
  if (attachmentIds.length === 0) {
    return [];
  }
  const rows = await executor
    .select({
      documentName: documents.name,
      chunkIndex: chunks.chunkIndex,
      text: chunks.text,
    })
    .from(chunks)
    .innerJoin(documents, eq(chunks.documentId, documents.id))
    .where(
      and(
        eq(chunks.userId, userId),
        eq(documents.userId, userId),
        inArray(documents.id, attachmentIds),
        isNull(documents.deletedAt),
        eq(documents.isDisabled, false),
        eq(documents.status, 'indexed'),
        isNull(chunks.deletedAt),
        eq(chunks.enabled, true),
        eq(chunks.indexStatus, 'indexed'),
      ),
    )
    .orderBy(asc(documents.createdAt), asc(documents.id), asc(chunks.chunkIndex))
    .limit(MAX_ATTACHMENT_CHUNKS);
  return rows.map((row) => ({
    document_name: row.documentName,
    chunk_index: row.chunkIndex,
    text: row.text,
  }));
}

interface ChatModelSummary {
  model_id: string;
  model_name: string;
  provider_key: string;
}

function buildMetaPayload(input: {
  runId: string;
  sessionId: string;
  model: ChatModelSummary | null;
  providerFallback: boolean;
  replay?: boolean;
}): Record<string, unknown> {
  return {
    run_id: input.runId,
    session_id: input.sessionId,
    model_id: input.model?.model_id ?? null,
    model_name: input.model?.model_name ?? null,
    provider_key: input.model?.provider_key ?? null,
    provider_fallback: input.providerFallback,
    ...(input.replay ? { replay: true } : {}),
  };
}

function buildRetrievalPayload(
  runId: string,
  result: {
    answer_type: AnswerType;
    search_mode: string;
    degraded: boolean;
    top_k: number;
    threshold: number;
    hit_count: number;
    latency_ms: number;
    citations: ChatCitationSnapshot[];
  },
): Record<string, unknown> {
  return {
    run_id: runId,
    answer_type: result.answer_type,
    search_mode: result.search_mode,
    degraded: result.degraded,
    top_k: result.top_k,
    threshold: result.threshold,
    hit_count: result.hit_count,
    latency_ms: result.latency_ms,
    citations: result.citations,
  };
}

function buildDonePayload(input: {
  runId: string;
  status: 'completed' | 'cancelled';
  answerType: AnswerType;
  modelId: string | null;
  providerFallback: boolean;
  citations: ChatCitationSnapshot[];
  usage: ChatUsage;
  latencyMs: number;
  answer?: string;
  confidence?: AnswerConfidence | null;
}): Record<string, unknown> {
  const confidence =
    input.confidence !== undefined
      ? input.confidence
      : computeAnswerConfidence({
          answerType: input.answerType,
          answer: input.answer ?? '',
          citations: input.citations,
        });
  return {
    run_id: input.runId,
    status: input.status,
    answer_type: input.answerType,
    confidence,
    model_id: input.modelId,
    provider_fallback: input.providerFallback,
    citations: input.citations,
    usage: input.usage,
    latency_ms: input.latencyMs,
  };
}

function buildErrorPayload(input: {
  runId: string;
  code: ErrorCode;
  message: string;
  status: 'failed' | 'partial';
  requestId: string;
  providerFallback: boolean;
  answerType: AnswerType;
}): Record<string, unknown> {
  return {
    run_id: input.runId,
    code: input.code,
    message: input.message,
    status: input.status,
    request_id: input.requestId,
    provider_fallback: input.providerFallback,
    answer_type: input.answerType,
  };
}

function terminalSseStream(
  frames: Array<{ event: 'meta' | 'retrieval' | 'delta' | 'done' | 'error'; data: unknown }>,
): ReadableStream<Uint8Array> {
  const encoderFrames = [
    ...frames.map((frame) => formatSseEvent(frame.event, frame.data)),
    encodeSseDone(),
  ];
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of encoderFrames) {
        controller.enqueue(frame);
      }
      controller.close();
    },
  });
}

async function loadReplayModel(
  userId: string,
  modelId: string | null,
): Promise<ChatModelSummary | null> {
  if (!modelId) {
    return null;
  }
  const [row] = await getDb()
    .select({
      modelId: models.id,
      modelName: models.name,
      providerKey: modelServices.providerKey,
    })
    .from(models)
    .innerJoin(modelServices, eq(models.serviceId, modelServices.id))
    .where(and(eq(models.id, modelId), eq(models.userId, userId)))
    .limit(1);
  if (!row) {
    return { model_id: modelId, model_name: '', provider_key: '' };
  }
  return {
    model_id: row.modelId,
    model_name: row.modelName,
    provider_key: row.providerKey,
  };
}

/**
 * 解析本次提问显式指定的模型。与默认绑定不同，这里必须严格拒绝
 * 类型不符、已禁用或已软删的模型，避免把用户选中项悄悄换成别的模型。
 */
async function resolveRequestedChatModel(
  userId: string,
  modelId: string,
): Promise<ResolvedModelConfig> {
  const [row] = await getDb()
    .select({ id: models.id })
    .from(models)
    .innerJoin(
      modelServices,
      and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
    )
    .where(
      and(
        eq(models.id, modelId),
        eq(models.userId, userId),
        eq(models.modelType, 'chat'),
        eq(models.enabled, true),
        isNull(models.deletedAt),
        eq(modelServices.status, 'active'),
        isNull(modelServices.deletedAt),
      ),
    )
    .limit(1);
  if (!row) {
    throw new AppError({
      code: 'MODEL_NOT_FOUND',
      message: '所选模型不可用：可能已删除、已禁用或不是对话模型',
      status: 400,
      details: { model_id: modelId },
    });
  }
  return resolveModelById(userId, row.id, 'chat');
}

async function buildReplaySseResponse(userId: string, run: ChatRunRow): Promise<Response> {
  const db = getDb();
  const citations = await markDeletedCitations(db, userId, parseStoredCitations(run.citationsJson));
  const [log] = await db
    .select()
    .from(retrievalLogs)
    .where(and(eq(retrievalLogs.userId, userId), eq(retrievalLogs.runId, run.id)))
    .orderBy(asc(retrievalLogs.createdAt))
    .limit(1);
  const searchMode = log?.searchMode ?? 'hybrid';
  const retrieval = {
    answer_type: normalizeAnswerType(run.answerType),
    search_mode: searchMode,
    degraded: searchMode !== 'hybrid',
    top_k: log?.topK ?? getServerConfig().rag.topK,
    threshold: log?.threshold ? Number(log.threshold) : getServerConfig().rag.similarityThreshold,
    hit_count: log?.hitCount ?? citations.length,
    latency_ms: log?.latencyMs ?? 0,
    citations,
  };
  const metaModel = await loadReplayModel(userId, run.modelId);
  const frames: Array<{
    event: 'meta' | 'retrieval' | 'delta' | 'done' | 'error';
    data: unknown;
  }> = [
    {
      event: 'meta',
      data: buildMetaPayload({
        runId: run.id,
        sessionId: run.sessionId,
        model: metaModel,
        providerFallback: run.providerFallback,
        replay: true,
      }),
    },
    { event: 'retrieval', data: buildRetrievalPayload(run.id, retrieval) },
  ];
  const usage: ChatUsage = {
    prompt_tokens: run.promptTokens,
    completion_tokens: run.completionTokens,
    reasoning_tokens: run.reasoningTokens,
  };
  if (run.answer) {
    frames.push({ event: 'delta', data: { run_id: run.id, content: run.answer } });
  }
  if (run.status === 'completed' || run.status === 'cancelled') {
    frames.push({
      event: 'done',
      data: buildDonePayload({
        runId: run.id,
        status: run.status,
        answerType: normalizeAnswerType(run.answerType),
        modelId: run.modelId,
        providerFallback: run.providerFallback,
        citations,
        usage,
        latencyMs: run.latencyMs ?? 0,
        answer: run.answer ?? '',
        confidence: parseStoredConfidence(run.confidenceJson),
      }),
    });
  } else {
    const replayCode = (run.errorCode as ErrorCode | null) ?? 'MODEL_UNAVAILABLE';
    frames.push({
      event: 'error',
      data: buildErrorPayload({
        runId: run.id,
        code: replayCode,
        message:
          replayCode === OUTPUT_COMPLIANCE_ERROR_CODE
            ? OUTPUT_COMPLIANCE_BLOCKED_MESSAGE
            : run.status === 'partial'
              ? '模型生成中断，已保留部分回答'
              : '模型生成失败',
        status: run.status === 'partial' ? 'partial' : 'failed',
        requestId: 'replay',
        providerFallback: run.providerFallback,
        answerType: run.answerType === 'no_hit' ? 'no_hit' : 'rag',
      }),
    });
  }
  return createSseResponse(terminalSseStream(frames));
}

async function failRunBeforeStream(input: {
  runId: string;
  code: ErrorCode;
  latencyMs: number;
}): Promise<void> {
  await getDb()
    .update(chatRuns)
    .set({
      status: 'failed',
      errorCode: input.code,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      updatedAt: new Date(),
    })
    .where(eq(chatRuns.id, input.runId));
}

async function finalizeRun(input: {
  runId: string;
  userId: string;
  sessionId: string;
  status: 'completed' | 'partial' | 'failed' | 'cancelled';
  answer: string | null;
  thinking: string | null;
  answerType: AnswerType;
  citations: ChatCitationSnapshot[];
  modelId: string | null;
  providerFallback: boolean;
  errorCode: ErrorCode | null;
  latencyMs: number;
  usage: ChatUsage;
  confidence?: AnswerConfidence | null;
}): Promise<void> {
  const confidence =
    input.confidence !== undefined
      ? input.confidence
      : computeAnswerConfidence({
          answerType: input.answerType,
          answer: input.answer ?? '',
          citations: input.citations,
        });
  await getDb()
    .update(chatRuns)
    .set({
      status: input.status,
      answer: input.answer,
      thinking: input.thinking,
      answerType: input.answerType,
      citationsJson: input.citations,
      confidenceJson: confidence,
      modelId: input.modelId,
      providerFallback: input.providerFallback,
      errorCode: input.errorCode,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      promptTokens: input.usage.prompt_tokens,
      completionTokens: input.usage.completion_tokens,
      reasoningTokens: input.usage.reasoning_tokens,
      updatedAt: new Date(),
    })
    .where(and(eq(chatRuns.id, input.runId), eq(chatRuns.userId, input.userId)));
  await getDb()
    .update(chatSessions)
    .set({ updatedAt: new Date() })
    .where(eq(chatSessions.id, input.sessionId));
  const logPayload = {
    event:
      input.status === 'completed'
        ? 'chat.run_completed'
        : input.status === 'cancelled'
          ? 'chat.run_cancelled'
          : 'chat.run_failed',
    msg: `chat run ${input.status}`,
    run_id: input.runId,
    session_id: input.sessionId,
    status: input.status,
    answer_type: input.answerType,
    provider_fallback: input.providerFallback,
    error_code: input.errorCode,
    latency_ms: Math.max(0, Math.round(input.latencyMs)),
  };
  if (input.status === 'completed' || input.status === 'cancelled') {
    getLogger().info(logPayload);
  } else if (input.status === 'partial') {
    getLogger().warn(logPayload);
  } else {
    getLogger().error(logPayload);
  }
}

async function recordChatUsage(input: {
  userId: string;
  providerKey: string;
  modelName: string;
  status: 'success' | 'failed';
  usage: ChatUsage;
  latencyMs: number;
  requestId: string;
}): Promise<void> {
  await recordUsageEvent({
    userId: input.userId,
    providerKey: input.providerKey,
    modelName: input.modelName,
    operation: 'chat',
    status: input.status,
    promptTokens: input.usage.prompt_tokens,
    completionTokens: input.usage.completion_tokens,
    reasoningTokens: input.usage.reasoning_tokens,
    cachedTokens: input.usage.cached_tokens ?? null,
    latencyMs: input.latencyMs,
    requestId: input.requestId,
  });
}

function usageTotal(totals: ChatUsage, delta: ChatUsage): void {
  totals.prompt_tokens += delta.prompt_tokens;
  totals.completion_tokens += delta.completion_tokens;
  totals.reasoning_tokens += delta.reasoning_tokens;
}

function isRetryableModelError(error: unknown): boolean {
  if (!(error instanceof AppError)) {
    return false;
  }
  return (
    error.code === 'MODEL_UNAVAILABLE' &&
    error.details?.retryable === true &&
    error.details?.cancelled !== true
  );
}

function isCancelledError(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.code === 'MODEL_UNAVAILABLE' &&
    error.details?.cancelled === true
  );
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(
        new AppError({
          code: 'MODEL_UNAVAILABLE',
          message: '对话生成已取消',
          status: 503,
          details: { retryable: false, cancelled: true },
        }),
      );
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new AppError({
          code: 'MODEL_UNAVAILABLE',
          message: '对话生成已取消',
          status: 503,
          details: { retryable: false, cancelled: true },
        }),
      );
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Executes a reserved run: retrieves evidence, streams model output over SSE and
 * persists terminal state/citations/usage. Model calls always use the real
 * gateway; failures are persisted and surfaced without fabricating answers.
 */
export async function startPreparedRun(input: {
  userId: string;
  runId: string;
  requestId: string;
  signal: AbortSignal;
}): Promise<Response> {
  const db = getDb();
  const [run] = await db
    .select()
    .from(chatRuns)
    .where(and(eq(chatRuns.id, input.runId), eq(chatRuns.userId, input.userId)))
    .limit(1);
  if (!run) {
    throw runNotFound();
  }
  if (run.status !== 'pending') {
    if ((ACTIVE_RUN_STATUSES as readonly string[]).includes(run.status)) {
      throw runInProgress();
    }
    return buildReplaySseResponse(input.userId, run);
  }
  // 本次提问的推理强度随 run 行持久化，重试与重放沿用同一档位。
  const effortForRun = (run.reasoningEffort as ReasoningEffort | null) ?? null;
  const startedAt = performance.now();
  const config = getServerConfig();
  const retrievalSettings = await getEffectiveRetrievalSettings(input.userId);
  await db
    .update(chatRuns)
    .set({ status: 'retrieving', updatedAt: new Date() })
    .where(eq(chatRuns.id, run.id));

  const history = await loadHistoricalRuns(db, input.userId, run.sessionId, run.id);
  // 多轮改写：仅在本次有知识库检索范围且存在历史轮次时尝试；800ms 内没结果就回落原句。
  let retrievalQuery = run.question;
  let rewrittenQuery: string | null = null;
  const extensionModelId = retrievalSettings.extensionModelId;
  if (retrievalSettings.usingExtensionQuery && run.kbIds.length > 0 && history.length > 0) {
    const rewrite = await rewriteRetrievalQuery({
      userId: input.userId,
      question: run.question,
      history,
      modelId: extensionModelId,
      requestId: input.requestId,
      signal: input.signal,
    });
    if (rewrite.rewritten) {
      retrievalQuery = rewrite.query;
      rewrittenQuery = rewrite.query;
    }
    getLogger().info({
      event: 'chat.query_rewrite',
      msg: rewrite.rewritten
        ? 'multi-turn query rewritten for retrieval'
        : 'multi-turn query rewrite fell back to original question',
      run_id: run.id,
      session_id: run.sessionId,
      rewritten: rewrite.rewritten,
      reason: rewrite.reason,
      history_turns: rewrite.historyTurns,
      latency_ms: rewrite.latencyMs,
    });
  }
  if (
    retrievalSettings.usingExtensionQuery &&
    run.kbIds.length > 0 &&
    retrievalSettings.extensionBg.trim().length > 0
  ) {
    const optimized = await optimizeSearchQuery({
      userId: input.userId,
      query: retrievalQuery,
      background: retrievalSettings.extensionBg,
      modelId: extensionModelId,
      requestId: input.requestId,
      signal: input.signal,
    });
    if (optimized.optimized) {
      retrievalQuery = optimized.query;
      rewrittenQuery = optimized.query;
    }
    getLogger().info({
      event: 'chat.query_optimize',
      msg: optimized.optimized
        ? 'query optimized with retrieval background'
        : 'query optimization kept original query',
      run_id: run.id,
      session_id: run.sessionId,
      optimized: optimized.optimized,
      reason: optimized.reason,
      latency_ms: optimized.latencyMs,
    });
  }

  let rerankModel: ResolvedModelConfig | null = null;
  if (retrievalSettings.usingReRank && run.kbIds.length > 0) {
    try {
      rerankModel = await resolveRerankModel(input.userId, retrievalSettings.rerankModelId);
    } catch (error) {
      rerankModel = null;
      getLogger().warn({
        event: 'chat.rerank_model_unavailable',
        msg: 'configured rerank model is unavailable, rerank stays disabled',
        run_id: run.id,
        error_code: error instanceof AppError ? error.code : 'MODEL_UNAVAILABLE',
      });
    }
  }
  const rerankEnabled =
    retrievalSettings.usingReRank && run.kbIds.length > 0 && rerankModel !== null;

  let retrieval: Awaited<ReturnType<typeof searchKnowledgeChunks>>;
  try {
    retrieval = await searchKnowledgeChunks({
      userId: input.userId,
      kbIds: run.kbIds,
      query: retrievalQuery,
      originalQuery: run.question,
      rewrittenQuery,
      topK: config.rag.topK,
      threshold: retrievalSettings.similarity,
      searchMode:
        retrievalSettings.searchMode === 'local'
          ? 'keyword'
          : retrievalSettings.searchMode === 'embedding'
            ? 'vector'
            : 'hybrid',
      keywordWeight: 1 - retrievalSettings.embeddingWeight,
      vectorWeight: retrievalSettings.embeddingWeight,
      requestId: input.requestId,
      signal: input.signal,
      sessionId: run.sessionId,
      runId: run.id,
      rerank: {
        enabled: rerankEnabled,
        threshold: config.rag.rerankThreshold,
        timeoutMs: config.rag.rerankTimeoutMs,
        candidateLimit: retrievalSettings.rerankCandidateNum,
        weight: retrievalSettings.rerankWeight,
        modelId: retrievalSettings.rerankModelId,
        ...(rerankModel !== null ? { model: rerankModel } : {}),
      },
      queryDecomposition: { enabled: config.rag.queryDecompositionEnabled },
    });
  } catch (error) {
    const cancelled = input.signal.aborted || isCancelledError(error);
    const latencyMs = performance.now() - startedAt;
    if (cancelled) {
      await finalizeRun({
        runId: run.id,
        userId: input.userId,
        sessionId: run.sessionId,
        status: 'cancelled',
        answer: null,
        thinking: null,
        answerType: 'rag',
        citations: [],
        modelId: null,
        providerFallback: false,
        errorCode: null,
        latencyMs,
        usage: { prompt_tokens: 0, completion_tokens: 0, reasoning_tokens: 0 },
      });
      return createSseResponse(
        terminalSseStream([
          {
            event: 'meta',
            data: buildMetaPayload({
              runId: run.id,
              sessionId: run.sessionId,
              model: null,
              providerFallback: false,
            }),
          },
          {
            event: 'done',
            data: buildDonePayload({
              runId: run.id,
              status: 'cancelled',
              answerType: 'rag',
              modelId: null,
              providerFallback: false,
              citations: [],
              usage: { prompt_tokens: 0, completion_tokens: 0, reasoning_tokens: 0 },
              latencyMs: Math.max(0, Math.round(latencyMs)),
            }),
          },
        ]),
      );
    }
    const code: ErrorCode = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
    await failRunBeforeStream({ runId: run.id, code, latencyMs });
    getLogger().error({
      event: 'chat.retrieval_failed',
      msg: 'chat retrieval failed before streaming',
      run_id: run.id,
      session_id: run.sessionId,
      error_code: code,
    });
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError({ code: 'INTERNAL_ERROR', message: '检索失败，无法开始回答', status: 500 });
  }

  const citations = retrieval.citations.map(snapshotCitation);

  // 没有检索范围时，检索层同样会返回 no_hit（它没查任何表）。
  // 这不是“没找到资料”，而是“这次不需要资料”，必须继续走通用生成。
  const hasScope = hasRetrievalScope(run.kbIds, run.attachmentDocumentIds);
  const attachmentCount = run.attachmentDocumentIds.length;

  // 由检索结论与范围推导三态，避免把“无需资料”记成“未命中”。
  const retrievalAnswerType: 'rag' | 'no_hit' =
    retrieval.answer_type === 'no_hit' ? 'no_hit' : 'rag';
  const answerType: AnswerType = resolveAnswerType({
    kbCount: run.kbIds.length,
    retrievalAnswerType,
    citationCount: citations.length,
    attachmentCount,
  });

  if (!hasScope) {
    getLogger().info({
      event: 'chat.direct_reply',
      msg: 'chat run has no retrieval scope, replying without retrieval',
      run_id: run.id,
      session_id: run.sessionId,
    });
  }

  if (
    shouldRefuseOnMiss({
      hasScope,
      answerType,
      citationCount: citations.length,
      attachmentCount,
    })
  ) {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const zeroUsage: ChatUsage = { prompt_tokens: 0, completion_tokens: 0, reasoning_tokens: 0 };
    // 检索降级（向量路不可用，仅关键词兜底）时不能断言“资料里没有”，换用可归因文案。
    const refuseAnswer = retrieval.degraded ? DEGRADED_NO_HIT_ANSWER : FALLBACK_NO_HIT_ANSWER;
    await finalizeRun({
      runId: run.id,
      userId: input.userId,
      sessionId: run.sessionId,
      status: 'completed',
      answer: refuseAnswer,
      thinking: null,
      answerType: 'no_hit',
      citations: [],
      modelId: null,
      providerFallback: false,
      errorCode: null,
      latencyMs,
      usage: zeroUsage,
    });
    getLogger().info({
      event: 'chat.retrieval_no_hit',
      msg: 'chat run completed without retrieval hits',
      run_id: run.id,
      session_id: run.sessionId,
    });
    const frames: Array<{
      event: 'meta' | 'retrieval' | 'delta' | 'done';
      data: unknown;
    }> = [
      {
        event: 'meta',
        data: buildMetaPayload({
          runId: run.id,
          sessionId: run.sessionId,
          model: null,
          providerFallback: false,
        }),
      },
      { event: 'retrieval', data: buildRetrievalPayload(run.id, { ...retrieval, citations: [] }) },
      { event: 'delta', data: { run_id: run.id, content: refuseAnswer } },
      {
        event: 'done',
        data: buildDonePayload({
          runId: run.id,
          status: 'completed',
          answerType: 'no_hit',
          modelId: null,
          providerFallback: false,
          citations: [],
          usage: zeroUsage,
          latencyMs,
        }),
      },
    ];
    return createSseResponse(terminalSseStream(frames));
  }

  let primaryModel: ResolvedModelConfig;
  try {
    // 请求/会话指定了模型就严格使用；否则自动选模，不做静默换模。
    primaryModel = run.modelId
      ? await resolveRequestedChatModel(input.userId, run.modelId)
      : await ModelGateway.resolveChatModel(input.userId);
  } catch (error) {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const code: ErrorCode = error instanceof AppError ? error.code : 'MODEL_NOT_CONFIGURED';
    await failRunBeforeStream({ runId: run.id, code, latencyMs });
    getLogger().warn({
      event: 'chat.model_not_configured',
      msg: 'chat model unavailable',
      run_id: run.id,
      session_id: run.sessionId,
      error_code: code,
    });
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError({
      code: 'MODEL_NOT_CONFIGURED',
      message: '尚未配置可用的对话模型，请前往「模型服务」添加服务商并启用至少一个对话模型',
      status: 503,
    });
  }

  const memories = await loadPromptMemories(input.userId);
  await db
    .update(chatRuns)
    .set({
      status: 'generating',
      modelId: primaryModel.model_id,
      memoryRefsJson: memories,
      updatedAt: new Date(),
    })
    .where(eq(chatRuns.id, run.id));

  const attachmentExcerpts = await loadAttachmentExcerpts(
    db,
    input.userId,
    run.attachmentDocumentIds,
  );
  const prompt = buildChatPrompt({
    question: run.question,
    citations,
    history,
    attachments: attachmentExcerpts,
    memories,
    direct: answerType === 'direct',
    materialsTokenBudget: retrievalSettings.limit,
  });
  if (prompt.memoriesIncluded > 0) {
    getLogger().info({
      event: 'chat.memory_injected',
      msg: 'long-term memories injected into prompt',
      run_id: run.id,
      count: prompt.memoriesIncluded,
    });
  }

  const totalUsage: ChatUsage = { prompt_tokens: 0, completion_tokens: 0, reasoning_tokens: 0 };
  const clientAbortBridge = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let streamClosed = false;
      const send = (event: 'meta' | 'retrieval' | 'delta' | 'done' | 'error', data: unknown) => {
        if (streamClosed) {
          return;
        }
        try {
          controller.enqueue(formatSseEvent(event, data));
        } catch {
          streamClosed = true;
        }
      };
      send(
        'meta',
        buildMetaPayload({
          runId: run.id,
          sessionId: run.sessionId,
          model: primaryModel,
          providerFallback: false,
        }),
      );
      send(
        'retrieval',
        buildRetrievalPayload(run.id, { ...retrieval, answer_type: answerType, citations }),
      );

      const phaseController = new AbortController();
      let clientCancelled = false;
      let deadlineExceeded = false;
      const deadlineTimer = setTimeout(() => {
        deadlineExceeded = true;
        phaseController.abort();
      }, CHAT_PHASE_BUDGET_MS);
      const onClientAbort = () => {
        clientCancelled = true;
        phaseController.abort();
      };
      const onRequestAbort = () => {
        clientAbortBridge.abort();
      };
      clientAbortBridge.signal.addEventListener('abort', onClientAbort, { once: true });
      input.signal.addEventListener('abort', onRequestAbort, { once: true });
      if (input.signal.aborted || clientAbortBridge.signal.aborted) {
        onClientAbort();
      }

      let answer = '';
      let thinking = '';
      let hasEmittedContent = false;
      // 模型阶段起点（首个 delta 之前的预算是相对它计算的）
      let modelPhaseStartedAt = 0;
      let attemptFirstChunkTimeoutMs = CHAT_FIRST_CHUNK_TIMEOUT_MS;
      let activeModel: ResolvedModelConfig = primaryModel;
      let lastError: AppError | null = null;

      const cleanup = () => {
        clearTimeout(deadlineTimer);
        clientAbortBridge.signal.removeEventListener('abort', onClientAbort);
        input.signal.removeEventListener('abort', onRequestAbort);
      };

      const sendDoneFrame = () => {
        if (streamClosed) {
          return;
        }
        try {
          controller.enqueue(encodeSseDone());
        } catch {
          streamClosed = true;
        }
      };

      const logOutputCompliance = (result: OutputComplianceResult, phase: 'stream' | 'final') => {
        getLogger().warn({
          event: 'chat.output_compliance',
          msg: 'chat answer checked by output compliance rules',
          run_id: run.id,
          session_id: run.sessionId,
          phase,
          ...buildOutputComplianceLogFields(result),
        });
      };

      const buildComplianceBlockError = (result: OutputComplianceResult): AppError =>
        new AppError({
          code: OUTPUT_COMPLIANCE_ERROR_CODE,
          message: result.userMessage ?? OUTPUT_COMPLIANCE_BLOCKED_MESSAGE,
          status: 422,
          details: { rule_ids: [...result.ruleIds] },
        });

      const annotatePersistedAnswer = (
        raw: string,
      ): { text: string; noticeText: string | null } => {
        const result = evaluateOutputCompliance(raw);
        if (result.action === 'annotate' && result.displayText !== null) {
          logOutputCompliance(result, 'final');
          return { text: result.displayText, noticeText: result.noticeText };
        }
        return { text: raw, noticeText: null };
      };

      const runAttempt = async (
        model: ResolvedModelConfig,
        messages: ChatMessage[],
      ): Promise<'success' | 'retry' | 'partial' | 'failed' | 'cancelled'> => {
        activeModel = model;
        for (let attempt = 0; attempt < CHAT_PROVIDER_MAX_ATTEMPTS; attempt += 1) {
          if (clientCancelled || input.signal.aborted) {
            return 'cancelled';
          }
          if (deadlineExceeded) {
            return 'failed';
          }
          if (phaseController.signal.aborted) {
            return 'cancelled';
          }
          const attemptStarted = performance.now();
          // 首个 delta 之前的等待有独立预算：服务商整体变慢时，15s 首字超时会被重试 3 次，
          // 用户实际要干等约 47s 才拿到错误。这里把「一个字都没出现」的总等待收敛到
          // CHAT_FIRST_CONTENT_BUDGET_MS，并按剩余预算缩短后续尝试的首字超时。
          if (!hasEmittedContent) {
            const noContentElapsed = attemptStarted - modelPhaseStartedAt;
            const remaining = CHAT_FIRST_CONTENT_BUDGET_MS - noContentElapsed;
            if (remaining <= 1_000) {
              lastError = new AppError({
                code: 'MODEL_UNAVAILABLE',
                message: '模型服务首字响应超时',
                status: 503,
                details: { retryable: true },
              });
              return 'failed';
            }
            attemptFirstChunkTimeoutMs = Math.min(CHAT_FIRST_CHUNK_TIMEOUT_MS, remaining);
          } else {
            attemptFirstChunkTimeoutMs = CHAT_FIRST_CHUNK_TIMEOUT_MS;
          }
          let attemptContent = '';
          let attemptReasoning = '';
          let attemptUsage: ChatUsage = {
            prompt_tokens: 0,
            completion_tokens: 0,
            reasoning_tokens: 0,
          };
          let attemptFailed = false;
          try {
            const generator = ModelGateway.streamChat(model, messages, {
              signal: phaseController.signal,
              maxTokens: CHAT_MAX_OUTPUT_TOKENS,
              firstChunkTimeoutMs: attemptFirstChunkTimeoutMs,
              ...(effortForRun ? { reasoningEffort: effortForRun } : {}),
            });
            for await (const event of generator) {
              if (event.type === 'usage') {
                attemptUsage = event.usage;
              } else if (event.type === 'reasoning') {
                attemptReasoning += event.delta;
              } else {
                const nextAnswer = answer + event.delta;
                const compliance = evaluateOutputCompliance(nextAnswer);
                if (compliance.blocked) {
                  logOutputCompliance(compliance, 'stream');
                  throw buildComplianceBlockError(compliance);
                }
                attemptContent += event.delta;
                answer = nextAnswer;
                hasEmittedContent = true;
                send('delta', { run_id: run.id, content: event.delta });
              }
            }
            if (attemptContent.length === 0) {
              lastError = new AppError({
                code: 'MODEL_UNAVAILABLE',
                message: '模型返回了空回答',
                status: 503,
                details: { retryable: true },
              });
              attemptFailed = true;
            }
          } catch (error) {
            attemptFailed = true;
            lastError = error instanceof AppError ? error : null;
          }
          const attemptLatency = Math.max(0, Math.round(performance.now() - attemptStarted));
          usageTotal(totalUsage, attemptUsage);
          await recordChatUsage({
            userId: input.userId,
            providerKey: model.provider_key,
            modelName: model.model_name,
            status: attemptFailed ? 'failed' : 'success',
            usage: attemptUsage,
            latencyMs: attemptLatency,
            requestId: input.requestId,
          }).catch(() => {});

          if (!attemptFailed) {
            thinking += attemptReasoning;
            return 'success';
          }
          const failure =
            lastError ??
            new AppError({
              code: 'MODEL_UNAVAILABLE',
              message: '模型服务暂时不可用',
              status: 503,
              details: { retryable: true },
            });
          lastError = failure;
          if (failure.code === OUTPUT_COMPLIANCE_ERROR_CODE) {
            // 拦截后不得把已输出的前缀当作 partial 保留，也不交给重试。
            thinking += attemptReasoning;
            return 'failed';
          }
          if (clientCancelled || input.signal.aborted) {
            if (hasEmittedContent) {
              thinking += attemptReasoning;
            }
            return 'cancelled';
          }
          if (hasEmittedContent) {
            thinking += attemptReasoning;
            return 'partial';
          }
          if (deadlineExceeded) {
            return 'failed';
          }
          if (isCancelledError(failure)) {
            return 'cancelled';
          }
          if (!isRetryableModelError(failure)) {
            return 'failed';
          }
          if (attempt < CHAT_PROVIDER_MAX_ATTEMPTS - 1) {
            const delay = CHAT_RETRY_DELAYS_MS[attempt] ?? 1500;
            getLogger().warn({
              event: 'chat.model_retry',
              msg: 'retrying chat model request',
              run_id: run.id,
              session_id: run.sessionId,
              model_id: model.model_id,
              attempt: attempt + 1,
              delay_ms: delay,
              error_code: failure.code,
            });
            try {
              await sleepAbortable(delay, phaseController.signal);
            } catch {
              if (clientCancelled || input.signal.aborted) {
                return 'cancelled';
              }
              if (deadlineExceeded) {
                return 'failed';
              }
              return 'cancelled';
            }
          }
        }
        return 'failed';
      };

      const persistAndFinish = async () => {
        try {
          const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
          if (clientCancelled || input.signal.aborted) {
            const annotated = answer.length > 0 ? annotatePersistedAnswer(answer) : null;
            const finalAnswer = annotated ? annotated.text : null;
            const finalCitations =
              annotated !== null
                ? selectReferencedCitations(answer, citations).map((item) => ({
                    ...item,
                    document_deleted: false,
                  }))
                : [];
            await finalizeRun({
              runId: run.id,
              userId: input.userId,
              sessionId: run.sessionId,
              status: 'cancelled',
              answer: finalAnswer,
              thinking: thinking.length > 0 ? thinking : null,
              answerType,
              citations: finalCitations,
              modelId: activeModel.model_id,
              providerFallback: false,
              errorCode: null,
              latencyMs,
              usage: totalUsage,
            });
            if (annotated?.noticeText) {
              send('delta', { run_id: run.id, content: annotated.noticeText });
            }
            send(
              'done',
              buildDonePayload({
                runId: run.id,
                status: 'cancelled',
                answerType,
                modelId: activeModel.model_id,
                providerFallback: false,
                citations: finalCitations,
                usage: totalUsage,
                latencyMs,
              }),
            );
            sendDoneFrame();
            return;
          }

          modelPhaseStartedAt = performance.now();
          const outcome = await runAttempt(primaryModel, prompt.messages);

          if (outcome === 'success') {
            const finalLatency = Math.max(0, Math.round(performance.now() - startedAt));
            // 模型可能写出不存在的编号，落库前清掉，避免正文出现点开是空的引用。
            const dangling = findDanglingCitationIndexes(answer, citations.length);
            if (dangling.length > 0) {
              getLogger().warn({
                event: 'chat.dangling_citations',
                msg: 'answer referenced citation markers that do not exist',
                run_id: run.id,
                session_id: run.sessionId,
                citation_count: citations.length,
                dangling_indexes: dangling,
              });
            }
            const groundedAnswer = stripDanglingCitationMarkers(answer, citations.length);
            const finalCompliance = evaluateOutputCompliance(groundedAnswer);
            if (finalCompliance.blocked) {
              logOutputCompliance(finalCompliance, 'final');
              const failure = buildComplianceBlockError(finalCompliance);
              await finalizeRun({
                runId: run.id,
                userId: input.userId,
                sessionId: run.sessionId,
                status: 'failed',
                answer: null,
                thinking: thinking.length > 0 ? thinking : null,
                answerType,
                citations: [],
                modelId: activeModel.model_id,
                providerFallback: false,
                errorCode: failure.code,
                latencyMs: finalLatency,
                usage: totalUsage,
              });
              send(
                'error',
                buildErrorPayload({
                  runId: run.id,
                  code: failure.code,
                  message: failure.message,
                  status: 'failed',
                  requestId: input.requestId,
                  providerFallback: false,
                  answerType,
                }),
              );
              sendDoneFrame();
              return;
            }
            if (finalCompliance.action === 'annotate' && finalCompliance.displayText !== null) {
              logOutputCompliance(finalCompliance, 'final');
            }
            const displayAnswer = finalCompliance.displayText ?? groundedAnswer;
            const finalCitations = selectReferencedCitations(groundedAnswer, citations).map(
              (item) => ({ ...item, document_deleted: false }),
            );
            const confidence = computeAnswerConfidence({
              answerType,
              answer: groundedAnswer,
              citations: finalCitations,
            });
            const confidenceNotice =
              confidence.level === 'low' && confidence.notice ? confidence.notice : null;
            const finalAnswer = confidenceNotice
              ? `${displayAnswer}\n\n${confidenceNotice}`
              : displayAnswer;
            await finalizeRun({
              runId: run.id,
              userId: input.userId,
              sessionId: run.sessionId,
              status: 'completed',
              answer: finalAnswer,
              thinking: thinking.length > 0 ? thinking : null,
              answerType,
              citations: finalCitations,
              modelId: activeModel.model_id,
              providerFallback: false,
              errorCode: null,
              latencyMs: finalLatency,
              usage: totalUsage,
              confidence,
            });
            if (finalCompliance.noticeText) {
              send('delta', { run_id: run.id, content: finalCompliance.noticeText });
            }
            if (confidenceNotice) {
              send('delta', {
                run_id: run.id,
                content: `${finalCompliance.noticeText ? '\n\n' : ''}${confidenceNotice}`,
              });
            }
            send(
              'done',
              buildDonePayload({
                runId: run.id,
                status: 'completed',
                answerType,
                modelId: activeModel.model_id,
                providerFallback: false,
                citations: finalCitations,
                usage: totalUsage,
                latencyMs: finalLatency,
                answer: groundedAnswer,
                confidence,
              }),
            );
            sendDoneFrame();
            return;
          }

          if (outcome === 'cancelled') {
            const finalLatency = Math.max(0, Math.round(performance.now() - startedAt));
            const annotated = answer.length > 0 ? annotatePersistedAnswer(answer) : null;
            const finalAnswer = annotated ? annotated.text : null;
            const finalCitations =
              annotated !== null
                ? selectReferencedCitations(answer, citations).map((item) => ({
                    ...item,
                    document_deleted: false,
                  }))
                : [];
            await finalizeRun({
              runId: run.id,
              userId: input.userId,
              sessionId: run.sessionId,
              status: 'cancelled',
              answer: finalAnswer,
              thinking: thinking.length > 0 ? thinking : null,
              answerType,
              citations: finalCitations,
              modelId: activeModel.model_id,
              providerFallback: false,
              errorCode: null,
              latencyMs: finalLatency,
              usage: totalUsage,
            });
            if (annotated?.noticeText) {
              send('delta', { run_id: run.id, content: annotated.noticeText });
            }
            send(
              'done',
              buildDonePayload({
                runId: run.id,
                status: 'cancelled',
                answerType,
                modelId: activeModel.model_id,
                providerFallback: false,
                citations: finalCitations,
                usage: totalUsage,
                latencyMs: finalLatency,
              }),
            );
            sendDoneFrame();
            return;
          }

          const failure =
            lastError ??
            new AppError({
              code: deadlineExceeded ? 'MODEL_UNAVAILABLE' : 'MODEL_UNAVAILABLE',
              message: deadlineExceeded ? '对话模型阶段总预算已耗尽' : '模型生成失败',
              status: 503,
            });
          const partial = outcome === 'partial' && answer.length > 0;
          const finalLatency = Math.max(0, Math.round(performance.now() - startedAt));
          const annotated = partial ? annotatePersistedAnswer(answer) : null;
          const finalAnswer = annotated ? annotated.text : null;
          const finalCitations = annotated
            ? selectReferencedCitations(answer, citations).map((item) => ({
                ...item,
                document_deleted: false,
              }))
            : [];
          await finalizeRun({
            runId: run.id,
            userId: input.userId,
            sessionId: run.sessionId,
            status: partial ? 'partial' : 'failed',
            answer: finalAnswer,
            thinking: thinking.length > 0 ? thinking : null,
            answerType,
            citations: finalCitations,
            modelId: activeModel.model_id,
            providerFallback: false,
            errorCode: failure.code,
            latencyMs: finalLatency,
            usage: totalUsage,
          });
          if (annotated?.noticeText) {
            send('delta', { run_id: run.id, content: annotated.noticeText });
          }
          send(
            'error',
            buildErrorPayload({
              runId: run.id,
              code: failure.code,
              message: partial ? '模型生成中断，已保留部分回答' : failure.message,
              status: partial ? 'partial' : 'failed',
              requestId: input.requestId,
              providerFallback: false,
              answerType,
            }),
          );
          sendDoneFrame();
        } catch (error) {
          const failure =
            error instanceof AppError
              ? error
              : new AppError({
                  code: 'INTERNAL_ERROR',
                  message: '对话生成发生内部错误',
                  status: 500,
                });
          const annotated = hasEmittedContent ? annotatePersistedAnswer(answer) : null;
          try {
            await finalizeRun({
              runId: run.id,
              userId: input.userId,
              sessionId: run.sessionId,
              status: hasEmittedContent ? 'partial' : 'failed',
              answer: annotated ? annotated.text : null,
              thinking: thinking.length > 0 ? thinking : null,
              answerType,
              citations: annotated
                ? selectReferencedCitations(answer, citations).map((item) => ({
                    ...item,
                    document_deleted: false,
                  }))
                : [],
              modelId: activeModel.model_id,
              providerFallback: false,
              errorCode: failure.code,
              latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
              usage: totalUsage,
            });
          } catch {
            // Persistence failures must not throw out of the stream task.
          }
          if (annotated?.noticeText) {
            send('delta', { run_id: run.id, content: annotated.noticeText });
          }
          send(
            'error',
            buildErrorPayload({
              runId: run.id,
              code: failure.code,
              message: hasEmittedContent ? '模型生成中断，已保留部分回答' : failure.message,
              status: hasEmittedContent ? 'partial' : 'failed',
              requestId: input.requestId,
              providerFallback: false,
              answerType,
            }),
          );
          sendDoneFrame();
        } finally {
          cleanup();
        }
      };

      void persistAndFinish().finally(() => {
        if (!streamClosed) {
          streamClosed = true;
          try {
            controller.close();
          } catch {
            // Stream may already be cancelled by the client.
          }
        }
      });
    },
    cancel() {
      // The request signal normally fires on disconnect; aborting the shared run
      // controller here also handles runtimes that cancel streams directly.
      clientAbortBridge.abort();
    },
  });

  return createSseResponse(stream);
}
