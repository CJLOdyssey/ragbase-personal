import 'server-only';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { chunks, documents, knowledgeBases, retrievalLogs } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { ModelGateway } from '@/lib/model/gateway';
import { EMBEDDING_DIMENSION } from '@/lib/model/provider_client';
import { fuseScores, keywordCoverage, extractKeywordTerms, rankRetrievalCandidates } from './scoring';
import { roundThreshold, type SearchMode } from './validation';

export interface RetrievalCitation {
  kb_id: string;
  document_id: string;
  chunk_id: string;
  document_name: string;
  chunk_index: number;
  token_count: number | null;
  similarity: number;
  text: string;
  metadata: Record<string, unknown>;
  document_deleted: boolean;
}

export interface RetrievalSourceSummary {
  kb_id: string;
  document_id: string;
  chunk_id: string;
  document_name: string;
  chunk_index: number;
  similarity: number;
  metadata: Record<string, unknown>;
  document_deleted: boolean;
}

export interface SearchKnowledgeResult {
  answer_type: 'rag' | 'no_hit';
  search_mode: SearchMode;
  degraded: boolean;
  top_k: number;
  threshold: number;
  hit_count: number;
  latency_ms: number;
  citations: RetrievalCitation[];
}

export interface SearchKnowledgeInput {
  userId: string;
  kbIds: readonly string[];
  query: string;
  topK: number;
  threshold: number;
  searchMode: SearchMode;
  keywordWeight: number;
  vectorWeight: number;
  requestId: string;
  signal?: AbortSignal;
  sessionId?: string | null;
  runId?: string | null;
}

interface CandidateRow {
  chunkId: string;
  documentId: string;
  kbId: string;
  chunkIndex: number;
  tokenCount: number | null;
  text: string;
  metadata: unknown;
  documentName: string;
  keywordScore?: number;
  vectorScore?: number;
}

const MAX_CANDIDATE_POOL = 200;
const MIN_CANDIDATE_POOL = 40;

function candidatePoolSize(topK: number): number {
  return Math.min(MAX_CANDIDATE_POOL, Math.max(MIN_CANDIDATE_POOL, topK * 4));
}

function metadataObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function roundScore(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** 把外部打分夹到 [0,1]，避免 NaN 或越界值污染诊断分布。 */
function clampScore(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function retrievalScopeCondition(userId: string, kbIds: readonly string[]) {
  return and(
    eq(chunks.userId, userId),
    inArray(chunks.kbId, [...kbIds]),
    isNull(chunks.deletedAt),
    eq(chunks.enabled, true),
    eq(chunks.indexStatus, 'indexed'),
    isNull(documents.deletedAt),
    eq(documents.status, 'indexed'),
    eq(documents.isDisabled, false),
    isNull(knowledgeBases.deletedAt),
    eq(knowledgeBases.status, 'active'),
  );
}

function candidateSelection() {
  return {
    chunkId: chunks.id,
    documentId: chunks.documentId,
    kbId: chunks.kbId,
    chunkIndex: chunks.chunkIndex,
    tokenCount: chunks.tokenCount,
    text: chunks.text,
    metadata: chunks.metadataJson,
    documentName: documents.name,
  };
}

function keywordMatchExpression(terms: readonly string[]) {
  return sql`(${sql.join(
    terms.map((term) => sql`strpos(lower(${chunks.text}), ${term}) > 0`),
    sql` OR `,
  )})`;
}

function keywordScoreExpression(terms: readonly string[]) {
  const matched = sql.join(
    terms.map(
      (term) => sql`CASE WHEN strpos(lower(${chunks.text}), ${term}) > 0 THEN 1 ELSE 0 END`,
    ),
    sql` + `,
  );
  return sql<number>`(${matched})::float8 / ${terms.length}::float8`;
}

async function queryKeywordCandidates(input: {
  userId: string;
  kbIds: readonly string[];
  query: string;
  terms: readonly string[];
  limit: number;
  useFullText: boolean;
}): Promise<CandidateRow[]> {
  const scoreExpression = keywordScoreExpression(input.terms);
  const orderExpression = keywordScoreExpression(input.terms);
  const matchExpression = input.useFullText
    ? sql`to_tsvector('simple', ${chunks.text}) @@ plainto_tsquery('simple', ${input.query})`
    : keywordMatchExpression(input.terms);

  const rows = await getDb()
    .select({
      ...candidateSelection(),
      keywordScore: scoreExpression,
    })
    .from(chunks)
    .innerJoin(
      documents,
      and(eq(documents.id, chunks.documentId), eq(documents.userId, chunks.userId)),
    )
    .innerJoin(
      knowledgeBases,
      and(eq(knowledgeBases.id, chunks.kbId), eq(knowledgeBases.userId, chunks.userId)),
    )
    .where(and(retrievalScopeCondition(input.userId, input.kbIds), matchExpression))
    .orderBy(desc(orderExpression), asc(chunks.chunkIndex), asc(chunks.id))
    .limit(input.limit);

  return rows.map((row) => ({
    ...row,
    keywordScore: Number(row.keywordScore ?? 0),
  }));
}

async function queryKeywordRows(input: {
  userId: string;
  kbIds: readonly string[];
  query: string;
  terms: readonly string[];
  limit: number;
}): Promise<CandidateRow[]> {
  const fullTextRows = await queryKeywordCandidates({
    ...input,
    useFullText: true,
  });
  const fallbackThreshold = Math.min(input.limit, Math.max(10, input.limit / 2));
  if (fullTextRows.length >= fallbackThreshold) {
    return fullTextRows;
  }

  // `simple` tokenization can treat an unspaced CJK sentence as one token, so
  // when FTS finds few/no rows, bigram substring matching supplies candidates.
  // Both paths share the exact same user/active/document/chunk filters.
  const substringRows = await queryKeywordCandidates({
    ...input,
    useFullText: false,
  });
  const merged = new Map<string, CandidateRow>();
  for (const row of [...fullTextRows, ...substringRows]) {
    const existing = merged.get(row.chunkId);
    if (!existing || Number(row.keywordScore ?? 0) > Number(existing.keywordScore ?? 0)) {
      merged.set(row.chunkId, row);
    }
  }
  return [...merged.values()];
}

function halfvecLiteral(vector: readonly number[]): string {
  if (
    vector.length !== EMBEDDING_DIMENSION ||
    vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))
  ) {
    throw new AppError({
      code: 'MODEL_UNAVAILABLE',
      message: 'Embedding 响应维度不正确，暂时无法完成检索',
      status: 503,
      details: { retryable: true },
    });
  }
  return `[${vector.map((value) => value.toFixed(8)).join(',')}]`;
}

async function queryVectorRows(input: {
  userId: string;
  kbIds: readonly string[];
  vector: readonly number[];
  limit: number;
}): Promise<CandidateRow[]> {
  const vectorLiteral = halfvecLiteral(input.vector);
  const scoreExpression = sql<number>`GREATEST(0, LEAST(1, 1 - (${chunks.embedding} <=> ${vectorLiteral}::halfvec(2048))))`;

  const rows = await getDb()
    .select({
      ...candidateSelection(),
      vectorScore: scoreExpression,
    })
    .from(chunks)
    .innerJoin(
      documents,
      and(eq(documents.id, chunks.documentId), eq(documents.userId, chunks.userId)),
    )
    .innerJoin(
      knowledgeBases,
      and(eq(knowledgeBases.id, chunks.kbId), eq(knowledgeBases.userId, chunks.userId)),
    )
    .where(and(retrievalScopeCondition(input.userId, input.kbIds), isNotNull(chunks.embedding)))
    .orderBy(
      asc(sql`${chunks.embedding} <=> ${vectorLiteral}::halfvec(2048)`),
      asc(chunks.chunkIndex),
      asc(chunks.id),
    )
    .limit(input.limit);

  return rows.map((row) => ({
    ...row,
    vectorScore: Number(row.vectorScore ?? 0),
  }));
}

async function resolveActiveOwnedKbIds(
  userId: string,
  requestedKbIds: readonly string[],
): Promise<string[]> {
  const unique = Array.from(new Set(requestedKbIds.map((id) => id.toLowerCase()))).filter(Boolean);
  if (unique.length === 0) {
    return [];
  }
  const rows = await getDb()
    .select({ id: knowledgeBases.id })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        inArray(knowledgeBases.id, unique),
        eq(knowledgeBases.status, 'active'),
        isNull(knowledgeBases.deletedAt),
      ),
    );
  return rows.map((row) => row.id).sort();
}

function isFallbackableEmbeddingError(error: unknown): boolean {
  if (!(error instanceof AppError)) {
    return false;
  }
  if (error.details?.cancelled === true) {
    return false;
  }
  return (
    error.code === 'MODEL_NOT_CONFIGURED' ||
    error.code === 'MODEL_CONFIG_INVALID' ||
    error.code === 'MODEL_UNAVAILABLE' ||
    // A stored credential that cannot be opened (retired master key, tampered
    // envelope) is an operator-fixable configuration fault: hybrid retrieval
    // degrades to keyword-only instead of failing the whole search.
    error.code === 'MODEL_CREDENTIAL_UNAVAILABLE'
  );
}

async function embedQuery(userId: string, query: string, signal?: AbortSignal): Promise<number[]> {
  const vectors = await ModelGateway.embedTexts(userId, [query], signal ? { signal } : {});
  const vector = vectors[0];
  if (!vector) {
    throw new AppError({
      code: 'MODEL_UNAVAILABLE',
      message: 'Embedding 服务未返回查询向量，请稍后重试',
      status: 503,
      details: { retryable: true },
    });
  }
  return vector;
}

function normalizeMetadata(value: unknown): Record<string, unknown> {
  return metadataObject(value);
}

/**
 * Runs real keyword + pgvector retrieval for the current user's active KBs.
 *
 * All candidate SQL paths filter by owner, active KB, live indexed document and
 * enabled indexed chunk. Hybrid mode degrades to keyword-only when embedding is
 * not configured or unavailable, and records that actual mode in the log.
 * This service never calls a chat model; a no-hit result is returned as
 * `answer_type=no_hit` so the conversation layer can skip generation.
 */
export async function searchKnowledgeChunks(
  input: SearchKnowledgeInput,
): Promise<SearchKnowledgeResult> {
  const startedAt = performance.now();
  const logger = getLogger();
  const kbIds = await resolveActiveOwnedKbIds(input.userId, input.kbIds);
  const topK = Math.max(1, Math.min(20, input.topK));
  const threshold = roundThreshold(input.threshold);
  const terms = extractKeywordTerms(input.query);
  const poolSize = candidatePoolSize(topK);

  let actualMode: SearchMode = input.searchMode;
  let degraded = false;
  let queryVector: number[] | undefined;

  if (kbIds.length === 0) {
    actualMode = input.searchMode;
  } else if (input.searchMode === 'keyword') {
    actualMode = 'keyword';
  } else {
    try {
      queryVector = await embedQuery(input.userId, input.query, input.signal);
      actualMode = input.searchMode;
    } catch (error) {
      if (input.searchMode === 'hybrid' && isFallbackableEmbeddingError(error)) {
        degraded = true;
        actualMode = 'keyword';
        const code = error instanceof AppError ? error.code : 'MODEL_UNAVAILABLE';
        logger.warn({
          event: 'retrieval.embedding_fallback',
          msg: 'hybrid retrieval fell back to keyword search',
          request_id: input.requestId,
          actor_user_id: input.userId,
          requested_mode: input.searchMode,
          fallback_mode: 'keyword',
          error_code: code,
          kb_count: kbIds.length,
        });
      } else {
        const code = error instanceof AppError ? error.code : 'MODEL_UNAVAILABLE';
        logger.warn({
          event: 'retrieval.embedding_failed',
          msg: 'query embedding failed',
          request_id: input.requestId,
          actor_user_id: input.userId,
          requested_mode: input.searchMode,
          error_code: code,
          kb_count: kbIds.length,
        });
        throw error;
      }
    }
  }

  let keywordRows: CandidateRow[] = [];
  let vectorRows: CandidateRow[] = [];
  if (kbIds.length > 0) {
    const keywordPromise =
      actualMode !== 'vector' && terms.length > 0
        ? queryKeywordRows({
            userId: input.userId,
            kbIds,
            query: input.query,
            terms,
            limit: poolSize,
          })
        : Promise.resolve([] as CandidateRow[]);
    if (actualMode === 'vector') {
      vectorRows = await queryVectorRows({
        userId: input.userId,
        kbIds,
        vector: queryVector as number[],
        limit: poolSize,
      });
      keywordRows = await keywordPromise;
    } else if (actualMode === 'hybrid') {
      [keywordRows, vectorRows] = await Promise.all([
        keywordPromise,
        queryVectorRows({
          userId: input.userId,
          kbIds,
          vector: queryVector as number[],
          limit: poolSize,
        }),
      ]);
    } else {
      keywordRows = await keywordPromise;
    }
  }

  const merged = new Map<string, CandidateRow & { keywordScore: number; vectorScore: number }>();
  const mergeRow = (row: CandidateRow) => {
    const existing = merged.get(row.chunkId);
    const keywordScore =
      actualMode === 'vector' ? 0 : terms.length > 0 ? keywordCoverage(row.text, terms) : 0;
    const vectorScore = actualMode === 'keyword' ? 0 : Number(row.vectorScore ?? 0);
    if (!existing) {
      merged.set(row.chunkId, { ...row, keywordScore, vectorScore });
      return;
    }
    existing.keywordScore = Math.max(existing.keywordScore, keywordScore);
    existing.vectorScore = Math.max(existing.vectorScore, vectorScore);
  };
  for (const row of keywordRows) {
    mergeRow(row);
  }
  for (const row of vectorRows) {
    mergeRow(row);
  }

  const ranked = rankRetrievalCandidates([...merged.values()], {
    mode: actualMode,
    topK,
    threshold,
    keywordWeight: input.keywordWeight,
    vectorWeight: input.vectorWeight,
  });

  const citations: RetrievalCitation[] = ranked.map(({ candidate, score }) => ({
    kb_id: candidate.kbId,
    document_id: candidate.documentId,
    chunk_id: candidate.chunkId,
    document_name: candidate.documentName,
    chunk_index: candidate.chunkIndex,
    token_count: candidate.tokenCount,
    similarity: roundScore(score),
    text: candidate.text,
    metadata: normalizeMetadata(candidate.metadata),
    document_deleted: false,
  }));

  const sources: RetrievalSourceSummary[] = citations.map((citation) => ({
    kb_id: citation.kb_id,
    document_id: citation.document_id,
    chunk_id: citation.chunk_id,
    document_name: citation.document_name,
    chunk_index: citation.chunk_index,
    similarity: citation.similarity,
    metadata: citation.metadata,
    document_deleted: false,
  }));

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  const hitCount = citations.length;
  const orderedMinScore =
    ranked.length > 0 ? roundScore(Math.min(...ranked.map((item) => item.score))) : null;
  // 过滤前分布：用于区分“库里确实没有”和“只差分毫被阈值挡掉”。
  // 只统计过线候选的分数会让零命中时 max_score 为空，等于放弃诊断能力。
  const prefilterScores = [...merged.values()].map((candidate) => {
    const keywordScore = clampScore(candidate.keywordScore ?? 0);
    const vectorScore = clampScore(Number(candidate.vectorScore ?? 0));
    if (actualMode === 'keyword') {
      return keywordScore;
    }
    if (actualMode === 'vector') {
      return vectorScore;
    }
    return fuseScores({
      keywordScore,
      vectorScore,
      keywordWeight: input.keywordWeight ?? 0.35,
      vectorWeight: input.vectorWeight ?? 0.65,
    });
  });
  const prefilterMaxScore =
    prefilterScores.length > 0 ? roundScore(Math.max(...prefilterScores)) : null;
  const belowThresholdCount = prefilterScores.filter((score) => score < threshold).length;

  await getDb()
    .insert(retrievalLogs)
    .values({
      userId: input.userId,
      sessionId: input.sessionId ?? null,
      runId: input.runId ?? null,
      query: input.query,
      kbIds,
      searchMode: actualMode,
      topK,
      threshold: threshold.toFixed(4),
      hitCount,
      minScore: orderedMinScore === null ? null : orderedMinScore.toFixed(6),
      maxScore: prefilterMaxScore === null ? null : prefilterMaxScore.toFixed(6),
      latencyMs,
      rerankEnabled: false,
      sourcesJson: sources,
    });

  const answerType = hitCount > 0 ? 'rag' : 'no_hit';
  logger.info({
    event: 'retrieval.search',
    msg: 'knowledge retrieval completed',
    request_id: input.requestId,
    actor_user_id: input.userId,
    kb_ids: kbIds,
    search_mode: actualMode,
    requested_mode: input.searchMode,
    degraded,
    top_k: topK,
    threshold,
    hit_count: hitCount,
    min_score: orderedMinScore,
    max_score: prefilterMaxScore,
    below_threshold_count: belowThresholdCount,
    latency_ms: latencyMs,
    candidate_count: merged.size,
    answer_type: answerType,
  });

  return {
    answer_type: answerType,
    search_mode: actualMode,
    degraded,
    top_k: topK,
    threshold,
    hit_count: hitCount,
    latency_ms: latencyMs,
    citations,
  };
}
