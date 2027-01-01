import 'server-only';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { chunks, documents, knowledgeBases, retrievalLogs } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { ModelGateway } from '@/lib/model/gateway';
import { resolveKbEmbeddingModel } from '@/lib/model/kb_models';
import {
  EMBEDDING_STORAGE_DIMENSION,
  formatVectorLiteral,
  isValidEmbeddingVector,
} from '@/lib/model/embedding_dimension';
import type { ResolvedModelConfig } from '@/lib/model/service';
import { estimateTextTokens, truncateToTokenBudget } from '@/lib/chat/prompts';
import {
  applyRankingBoost,
  computeQualityScore,
  countDuplicateCandidates,
  keywordCoverage,
  extractKeywordTerms,
  rankRetrievalCandidates,
  scoreCandidateBase,
  type RankedCandidate,
} from './scoring';
import {
  rerankCandidates,
  selectRankedWithRerank,
  type RerankFallbackReason,
  type RerankOutcome,
} from './rerank';
import {
  classifyRetrievalQuery,
  resolveRetrievalClassification,
  type RetrievalQueryPlan,
} from './query_plan';
import { roundThreshold, type SearchMode } from './validation';

export interface RetrievalCitation {
  kb_id: string;
  document_id: string;
  chunk_id: string;
  document_name: string;
  chunk_index: number;
  token_count: number | null;
  similarity: number;
  /** 检索结果质量分（0–1）：相关度、来源结构完整度与双路一致性的加权合成。 */
  quality_score: number;
  /** 命中的是源分块本身（chunk），还是其知识增强索引行回链（auto_index_question/summary）。 */
  matched_via: 'chunk' | 'auto_index_question' | 'auto_index_summary' | 'auto_index_custom';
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
  quality_score: number;
  matched_via: 'chunk' | 'auto_index_question' | 'auto_index_summary' | 'auto_index_custom';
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
  /** 本次是否实际应用了结果重排（请求开启且模型成功返回）。 */
  rerank_applied: boolean;
  /** 本次是否实际应用了问题优化并改写了检索句。 */
  query_optimized: boolean;
  /** 问题优化/多轮改写后的检索句；未生效为 null。 */
  rewritten_query: string | null;
  /** 因内容重复被折叠、未占 topK 的候选数量。 */
  deduped_count: number;
  /** 本次生效的最大 token 引用上限；仅搜索测试请求传入时返回。 */
  limit?: number;
}

export interface RetrievalRerankConfig {
  enabled: boolean;
  /** 重排分（0–1）阈值：与融合分不可比，启用重排时替代融合阈值做过滤与 no_hit 判定。 */
  threshold: number;
  timeoutMs: number;
  candidateLimit: number;
  /** 重排分与融合分混合权重（0–1，1 表示只用重排分）；缺省 1。 */
  weight?: number;
  /** 应用级检索配置里的 rerank 模型 id；缺省自动选择首个启用 rerank 模型。 */
  modelId?: string | null;
  /** 调用方已解析的 rerank 模型（null 表示没有可用 rerank 模型，应关闭重排）。 */
  model?: ResolvedModelConfig | null;
}

export interface SearchKnowledgeInput {
  userId: string;
  kbIds: readonly string[];
  /** 实际用于检索的查询：多轮改写生效时为改写句，否则为原问题。 */
  query: string;
  /** 用户原始问题；缺省时与 query 相同。检索日志的 query 列记录原句。 */
  originalQuery?: string;
  /** 多轮改写得到的检索句；仅改写生效时提供，写入检索日志 rewritten_query 列。 */
  rewrittenQuery?: string | null;
  topK: number;
  threshold: number;
  searchMode: SearchMode;
  keywordWeight: number;
  vectorWeight: number;
  requestId: string;
  signal?: AbortSignal;
  sessionId?: string | null;
  runId?: string | null;
  /** 候选池精排配置；缺省或 enabled=false 时只走融合分排序。 */
  rerank?: RetrievalRerankConfig;
  /** 复合问题拆解：开启后拆分问句并行检索并按 chunk 合并去重；缺省关闭。 */
  queryDecomposition?: { enabled: boolean };
  /** 引用文本总 token 预算；缺省不裁剪（对话链路在 prompt 组装阶段按配置裁剪）。 */
  limitTokens?: number;
}

function applyCitationTokenBudget(
  citations: RetrievalCitation[],
  limitTokens: number | undefined,
): RetrievalCitation[] {
  if (limitTokens === undefined) return citations;
  let remaining = Math.max(0, Math.floor(limitTokens));
  const trimmed: RetrievalCitation[] = [];
  for (const citation of citations) {
    if (remaining <= 0) break;
    const fullCost = estimateTextTokens(citation.text);
    if (fullCost <= remaining) {
      trimmed.push(citation);
      remaining -= fullCost;
      continue;
    }
    const text = truncateToTokenBudget(citation.text, remaining);
    if (!text) break;
    trimmed.push({ ...citation, text });
    remaining -= estimateTextTokens(text);
  }
  return trimmed;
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
  matchedVia?: 'chunk' | 'auto_index_question' | 'auto_index_summary' | 'auto_index_custom';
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

/**
 * 索引增强行（别名）的判定必须与 `autoIndexKind` 一致：只有带合法 kind 与源分块序号的
 * 行才算别名，其余（含旧数据缺失元数据）一律按源分块处理，避免历史数据被误过滤。
 * 在 SQL 内过滤，保证别名与源分块各自取 top-N 候选，不让别名占用源分块名额。
 */
function autoIndexAliasCondition() {
  return sql`(COALESCE(${chunks.metadataJson}->>'auto_index_kind', '') IN ('question', 'summary', 'custom') AND COALESCE(${chunks.metadataJson}->>'auto_index_source_chunk', '') ~ '^[0-9]+$')`;
}

function autoIndexSourceCondition() {
  return sql`(NOT ${autoIndexAliasCondition()})`;
}

function candidateScopeCondition(scope: 'source' | 'alias') {
  return scope === 'alias' ? autoIndexAliasCondition() : autoIndexSourceCondition();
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

/**
 * 把词面转成 LIKE 模式，并转义 LIKE 元字符，避免用户输入的 % 与 _ 变成通配符。
 */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function keywordMatchExpression(terms: readonly string[]) {
  return sql`(${sql.join(
    terms.map((term) => sql`${chunks.text} ILIKE ${likePattern(term)}`),
    sql` OR `,
  )})`;
}

/**
 * 词面覆盖率打分。
 *
 * 长词（尤其是多字中文 bigram 与英文整词）比短词更有区分度，因此按词长加权，
 * 而不是把它们等权相加——否则“的”“是”这类高频字命中就足以把无关分块顶上首位。
 * 用 ILIKE 而非 strpos，才能命中 chunks_text_trgm_idx 索引。
 */
function keywordScoreExpression(terms: readonly string[]) {
  const weight = (term: string) => Math.min(4, Math.max(1, Array.from(term).length));
  const total = terms.reduce((sum, term) => sum + weight(term), 0);
  const matched = sql.join(
    terms.map((term) => {
      const w = weight(term);
      return sql`CASE WHEN ${chunks.text} ILIKE ${likePattern(term)} THEN ${w}::float8 ELSE 0 END`;
    }),
    sql` + `,
  );
  return sql<number>`((${matched}) / ${total}::float8)`;
}

async function queryKeywordRows(input: {
  userId: string;
  kbIds: readonly string[];
  query: string;
  terms: readonly string[];
  limit: number;
  scope: 'source' | 'alias';
}): Promise<CandidateRow[]> {
  // 词面匹配与全文匹配合并成一次查询：PostgreSQL 可以对两个 GIN 索引做 BitmapOr，
  // 早先“先全文、不足再补子串”的两次串行查询在中文场景下等于每次都跑两遍全表扫描。
  const matchParts = [
    sql`to_tsvector('simple', ${chunks.text}) @@ plainto_tsquery('simple', ${input.query})`,
  ];
  if (input.terms.length > 0) {
    matchParts.push(keywordMatchExpression(input.terms));
  }
  const matchExpression = sql`(${sql.join(matchParts, sql` OR `)})`;
  const scoreExpression =
    input.terms.length > 0 ? keywordScoreExpression(input.terms) : sql<number>`0::float8`;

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
    .where(
      and(
        retrievalScopeCondition(input.userId, input.kbIds),
        candidateScopeCondition(input.scope),
        matchExpression,
      ),
    )
    .orderBy(desc(scoreExpression), asc(chunks.chunkIndex), asc(chunks.id))
    .limit(input.limit);

  return rows.map((row) => ({
    ...row,
    keywordScore: Number(row.keywordScore ?? 0),
  }));
}

function vectorLiteral(vector: readonly number[]): string {
  if (!isValidEmbeddingVector(vector)) {
    throw new AppError({
      code: 'MODEL_UNAVAILABLE',
      message: 'Embedding 响应维度不正确，暂时无法完成检索',
      status: 503,
      details: { retryable: true },
    });
  }
  return formatVectorLiteral(vector);
}

async function queryVectorRows(input: {
  userId: string;
  kbIds: readonly string[];
  vector: readonly number[];
  limit: number;
  scope: 'source' | 'alias';
}): Promise<CandidateRow[]> {
  const literal = vectorLiteral(input.vector);
  const dimension = input.vector.length;
  const useFlexibleStorage = dimension !== EMBEDDING_STORAGE_DIMENSION;

  const scoreExpression = useFlexibleStorage
    ? sql<number>`GREATEST(0, LEAST(1, 1 - (${sql`CASE WHEN ${chunks.embeddingDimension} = ${dimension} THEN ${chunks.embeddingFlex} <=> ${literal}::vector ELSE NULL END`})))`
    : sql<number>`GREATEST(0, LEAST(1, 1 - (${chunks.embedding} <=> ${literal}::halfvec(2048))))`;

  const orderExpression = useFlexibleStorage
    ? sql`CASE WHEN ${chunks.embeddingDimension} = ${dimension} THEN ${chunks.embeddingFlex} <=> ${literal}::vector ELSE NULL END`
    : sql`${chunks.embedding} <=> ${literal}::halfvec(2048)`;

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
    .where(
      and(
        retrievalScopeCondition(input.userId, input.kbIds),
        candidateScopeCondition(input.scope),
        useFlexibleStorage
          ? and(isNotNull(chunks.embeddingFlex), eq(chunks.embeddingDimension, dimension))
          : isNotNull(chunks.embedding),
      ),
    )
    .orderBy(asc(orderExpression), asc(chunks.chunkIndex), asc(chunks.id))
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

interface KbEmbeddingGroup {
  key: string;
  kbIds: string[];
  kbId: string;
  embeddingModelId: string | null;
  settingsJson: unknown;
}

async function loadKbEmbeddingGroups(
  userId: string,
  kbIds: readonly string[],
): Promise<KbEmbeddingGroup[]> {
  const rows = await getDb()
    .select({
      id: knowledgeBases.id,
      embeddingModelId: knowledgeBases.embeddingModelId,
      settingsJson: knowledgeBases.settingsJson,
    })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        inArray(knowledgeBases.id, [...kbIds]),
        isNull(knowledgeBases.deletedAt),
      ),
    );
  const groups = new Map<string, KbEmbeddingGroup>();
  for (const row of rows) {
    // Knowledge bases without an embedding model are isolated into their own
    // group so the repair error can name the exact KB that needs configuration.
    const key = row.embeddingModelId ?? `missing:${row.id}`;
    const existing = groups.get(key);
    if (existing) {
      existing.kbIds.push(row.id);
    } else {
      groups.set(key, {
        key,
        kbIds: [row.id],
        kbId: row.id,
        embeddingModelId: row.embeddingModelId ?? null,
        settingsJson: row.settingsJson ?? {},
      });
    }
  }
  return [...groups.values()];
}

async function embedQueries(
  userId: string,
  queries: readonly string[],
  embeddingModel: Awaited<ReturnType<typeof resolveKbEmbeddingModel>>,
  signal?: AbortSignal,
): Promise<number[][]> {
  const vectors = await ModelGateway.embedTextsWithModel(
    userId,
    embeddingModel,
    queries,
    signal ? { signal } : {},
  );
  if (
    vectors.length !== queries.length ||
    vectors.some((vector) => !Array.isArray(vector) || vector.length === 0)
  ) {
    throw new AppError({
      code: 'MODEL_UNAVAILABLE',
      message: 'Embedding 服务未返回查询向量，请稍后重试',
      status: 503,
      details: { retryable: true },
    });
  }
  return vectors;
}

function normalizeMetadata(value: unknown): Record<string, unknown> {
  return metadataObject(value);
}

export type MergedCandidateRow = CandidateRow & {
  keywordScore: number;
  vectorScore: number;
  rankingScore?: number;
  matchedVia: 'chunk' | 'auto_index_question' | 'auto_index_summary' | 'auto_index_custom';
};

function autoIndexKind(metadata: unknown): 'question' | 'summary' | 'custom' | null {
  const meta = metadataObject(metadata);
  const kind = meta.auto_index_kind;
  if (kind === 'question' || kind === 'summary' || kind === 'custom') {
    const sourceChunk = meta.auto_index_source_chunk;
    if (typeof sourceChunk === 'number' && Number.isInteger(sourceChunk) && sourceChunk >= 0) {
      return kind;
    }
  }
  return null;
}

/**
 * 知识增强索引行回链：命中的是分块生成的潜在问题/摘要行时，折算为源分块的排序增强分
 * 并移除索引行本身（引用必须指向原文分块）。
 *
 * 只有源分块自身通过阈值时才会被增强：索引行不参与阈值准入，避免生成文本把低相关
 * 分块拉进命中集而破坏无命中拒答。源分块缺失或未达阈值时丢弃该索引命中。
 */
export function resolveAutoIndexAliases(input: {
  /** 源分块候选（只含源分块，不再含别名行）。 */
  merged: Map<string, MergedCandidateRow>;
  /** 别名候选（独立配额取回的索引增强行）。 */
  aliases: Map<string, MergedCandidateRow>;
  qualifiedBaseScores: Map<string, number>;
  scoreOptions: { mode: SearchMode; keywordWeight?: number; vectorWeight?: number };
  threshold: number;
  /**
   * 是否把索引增强命中折算为排序增益。重排开启时关闭：重排候选池沿用纯基础分
   * 排序，避免生成索引改变候选准入挤占重排名额，只保留 matched_via 观测。
   */
  applyRankingBoost: boolean;
}): number {
  if (input.aliases.size === 0) return 0;

  const sourceByKey = new Map<string, MergedCandidateRow>();
  for (const row of input.merged.values()) {
    if (autoIndexKind(row.metadata)) continue;
    sourceByKey.set(`${row.documentId}:${row.chunkIndex}`, row);
  }

  let appliedCount = 0;
  for (const row of input.aliases.values()) {
    const kind = autoIndexKind(row.metadata);
    if (!kind) continue;
    const meta = metadataObject(row.metadata);
    const sourceIndex = Number(meta.auto_index_source_chunk);
    const source = sourceByKey.get(`${row.documentId}:${sourceIndex}`);
    if (!source) continue;
    const baseScore = input.qualifiedBaseScores.get(source.chunkId);
    if (baseScore === undefined) continue;
    const aliasScore = scoreCandidateBase(row, input.scoreOptions);
    if (aliasScore < input.threshold) continue;
    const existing = input.merged.get(source.chunkId);
    if (!existing) continue;
    appliedCount += 1;
    if (input.applyRankingBoost) {
      existing.rankingScore = Math.max(existing.rankingScore ?? 0, aliasScore);
    }
    if (aliasScore > baseScore) {
      existing.matchedVia =
        kind === 'summary'
          ? 'auto_index_summary'
          : kind === 'custom'
            ? 'auto_index_custom'
            : 'auto_index_question';
    }
  }
  return appliedCount;
}

/**
 * Runs real keyword + pgvector retrieval for the current user's active KBs.
 *
 * All candidate SQL paths filter by owner, active KB, live indexed document and
 * enabled indexed chunk. Hybrid mode degrades to keyword-only when embedding is
 * not configured or unavailable, and records that actual mode in the log.
 * When reranking is enabled the top of the candidate pool is rescored by the
 * user's bound chat model (zero-shot); rerank timeouts/failures fall back to the
 * fused ranking. Otherwise this service never calls a chat model. A no-hit
 * result is returned as `answer_type=no_hit` so the conversation layer can skip
 * generation.
 */
export async function searchKnowledgeChunks(
  input: SearchKnowledgeInput,
): Promise<SearchKnowledgeResult> {
  const startedAt = performance.now();
  const logger = getLogger();
  const kbIds = await resolveActiveOwnedKbIds(input.userId, input.kbIds);
  const topK = Math.max(1, Math.min(20, input.topK));
  const threshold = roundThreshold(input.threshold);
  const queryPlan: RetrievalQueryPlan = input.queryDecomposition?.enabled
    ? classifyRetrievalQuery(input.query)
    : { type: 'single_hop', subQueries: [], reason: 'single_clause' };
  const retrievalQueries =
    queryPlan.type === 'compound' ? [input.query, ...queryPlan.subQueries] : [input.query];
  const queryTermsList = retrievalQueries.map((query) => extractKeywordTerms(query));
  const poolSize = candidatePoolSize(topK);

  let actualMode: SearchMode = input.searchMode;
  let degraded = false;
  let queryVectors: number[][] = [];
  let embeddingGroups: KbEmbeddingGroup[] = [];
  const groupQueryVectors = new Map<string, number[][]>();

  if (kbIds.length === 0) {
    actualMode = input.searchMode;
  } else if (input.searchMode === 'keyword') {
    actualMode = 'keyword';
  } else {
    try {
      embeddingGroups = await loadKbEmbeddingGroups(input.userId, kbIds);
      for (const group of embeddingGroups) {
        const embeddingModel = await resolveKbEmbeddingModel(input.userId, {
          id: group.kbId,
          embeddingModelId: group.embeddingModelId,
          settingsJson: group.settingsJson,
        });
        const vectors = await embedQueries(
          input.userId,
          retrievalQueries,
          embeddingModel,
          input.signal,
        );
        groupQueryVectors.set(group.key, vectors);
        if (queryVectors.length === 0) queryVectors = vectors;
      }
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

  const merged = new Map<string, MergedCandidateRow>();
  const aliasMerged = new Map<string, MergedCandidateRow>();
  // 源分块与别名分池取候选：别名有独立配额，绝不计入源分块的 top-N 名额。
  const aliasPoolSize = poolSize;
  const mergeInto = (
    target: Map<string, MergedCandidateRow>,
    row: CandidateRow,
    armTerms: readonly string[],
  ) => {
    const existing = target.get(row.chunkId);
    const keywordScore =
      actualMode === 'vector' ? 0 : armTerms.length > 0 ? keywordCoverage(row.text, armTerms) : 0;
    const vectorScore = actualMode === 'keyword' ? 0 : Number(row.vectorScore ?? 0);
    if (!existing) {
      target.set(row.chunkId, { ...row, keywordScore, vectorScore, matchedVia: 'chunk' });
      return;
    }
    existing.keywordScore = Math.max(existing.keywordScore, keywordScore);
    existing.vectorScore = Math.max(existing.vectorScore, vectorScore);
  };
  const mergeRow = (row: CandidateRow, armTerms: readonly string[]) =>
    mergeInto(merged, row, armTerms);
  const mergeAliasRow = (row: CandidateRow, armTerms: readonly string[]) =>
    mergeInto(aliasMerged, row, armTerms);

  if (kbIds.length > 0) {
    const armResults = await Promise.all(
      retrievalQueries.map(async (armQuery, armIndex) => {
        const armTerms = queryTermsList[armIndex] ?? [];
        const keywordPromise =
          actualMode !== 'vector' && armTerms.length > 0
            ? Promise.all([
                queryKeywordRows({
                  userId: input.userId,
                  kbIds,
                  query: armQuery,
                  terms: armTerms,
                  limit: poolSize,
                  scope: 'source',
                }),
                queryKeywordRows({
                  userId: input.userId,
                  kbIds,
                  query: armQuery,
                  terms: armTerms,
                  limit: aliasPoolSize,
                  scope: 'alias',
                }),
              ])
            : Promise.resolve([[] as CandidateRow[], [] as CandidateRow[]] as const);
        const queryGroupVectors = async (): Promise<{
          sourceRows: CandidateRow[];
          aliasRows: CandidateRow[];
        }> => {
          const perGroup = await Promise.all(
            embeddingGroups.map(async (group) => {
              const vectors = groupQueryVectors.get(group.key);
              if (!vectors) {
                return { sourceRows: [] as CandidateRow[], aliasRows: [] as CandidateRow[] };
              }
              const vector = vectors[armIndex] as number[];
              const [sourceRows, aliasRows] = await Promise.all([
                queryVectorRows({
                  userId: input.userId,
                  kbIds: group.kbIds,
                  vector,
                  limit: poolSize,
                  scope: 'source',
                }),
                queryVectorRows({
                  userId: input.userId,
                  kbIds: group.kbIds,
                  vector,
                  limit: aliasPoolSize,
                  scope: 'alias',
                }),
              ]);
              return { sourceRows, aliasRows };
            }),
          );
          return {
            sourceRows: perGroup.flatMap((item) => item.sourceRows),
            aliasRows: perGroup.flatMap((item) => item.aliasRows),
          };
        };
        if (actualMode === 'vector') {
          const vectorRows = await queryGroupVectors();
          return {
            armTerms,
            keywordSourceRows: [] as CandidateRow[],
            keywordAliasRows: [] as CandidateRow[],
            vectorSourceRows: vectorRows.sourceRows,
            vectorAliasRows: vectorRows.aliasRows,
          };
        }
        if (actualMode === 'hybrid') {
          const [[keywordSourceRows, keywordAliasRows], vectorRows] = await Promise.all([
            keywordPromise,
            queryGroupVectors(),
          ]);
          return {
            armTerms,
            keywordSourceRows,
            keywordAliasRows,
            vectorSourceRows: vectorRows.sourceRows,
            vectorAliasRows: vectorRows.aliasRows,
          };
        }
        const [keywordSourceRows, keywordAliasRows] = await keywordPromise;
        return {
          armTerms,
          keywordSourceRows,
          keywordAliasRows,
          vectorSourceRows: [] as CandidateRow[],
          vectorAliasRows: [] as CandidateRow[],
        };
      }),
    );
    for (const arm of armResults) {
      for (const row of arm.keywordSourceRows) mergeRow(row, arm.armTerms);
      for (const row of arm.vectorSourceRows) mergeRow(row, arm.armTerms);
      for (const row of arm.keywordAliasRows) mergeAliasRow(row, arm.armTerms);
      for (const row of arm.vectorAliasRows) mergeAliasRow(row, arm.armTerms);
    }
  }
  const sourceCandidateCount = merged.size;
  const aliasCandidateCount = aliasMerged.size;

  const scoreOptions = {
    mode: actualMode,
    keywordWeight: input.keywordWeight,
    vectorWeight: input.vectorWeight,
  };
  const qualifiedBaseScores = new Map<string, number>();
  for (const [chunkId, row] of merged) {
    const baseScore = scoreCandidateBase(row, scoreOptions);
    if (baseScore >= threshold) qualifiedBaseScores.set(chunkId, baseScore);
  }
  const aliasAppliedCount = resolveAutoIndexAliases({
    merged,
    aliases: aliasMerged,
    qualifiedBaseScores,
    scoreOptions,
    threshold,
    applyRankingBoost: !input.rerank?.enabled,
  });
  const dedupedCount = countDuplicateCandidates([...merged.values()]);

  type MergedCandidate = MergedCandidateRow;
  const rerankRequested = Boolean(input.rerank?.enabled);
  let rerankLatencyMs = 0;
  let rerankCandidateCount = 0;
  let rerankPool: RankedCandidate<MergedCandidate>[] | null = null;
  let rerankOutcome: RerankOutcome | null = null;

  if (input.rerank?.enabled && merged.size > 0) {
    const rerankConfig = input.rerank;
    const candidateLimit = Math.max(1, Math.min(100, Math.round(rerankConfig.candidateLimit)));
    const pool = rankRetrievalCandidates([...merged.values()], {
      mode: actualMode,
      topK: candidateLimit,
      // 池子先按融合分粗排取前 N，阈值留给重排分（两者尺度不可比）。
      threshold: 0,
      keywordWeight: input.keywordWeight,
      vectorWeight: input.vectorWeight,
    });
    rerankCandidateCount = pool.length;
    rerankPool = pool;
    rerankOutcome = await rerankCandidates({
      userId: input.userId,
      query: input.query,
      candidates: pool.map((item, index) => ({
        id: index + 1,
        chunkId: item.candidate.chunkId,
        documentName: item.candidate.documentName,
        chunkIndex: item.candidate.chunkIndex,
        text: item.candidate.text,
      })),
      timeoutMs: rerankConfig.timeoutMs,
      rerankModelId: rerankConfig.modelId ?? null,
      ...(rerankConfig.model !== undefined ? { model: rerankConfig.model } : {}),
      requestId: input.requestId,
      ...(input.signal ? { signal: input.signal } : {}),
    });
    rerankLatencyMs = rerankOutcome.latencyMs;
  }

  const fallbackRanked = rankRetrievalCandidates([...merged.values()], {
    mode: actualMode,
    topK,
    threshold,
    keywordWeight: input.keywordWeight,
    vectorWeight: input.vectorWeight,
  });
  const selection = selectRankedWithRerank({
    pool: rerankPool ?? [],
    outcome: rerankOutcome,
    topK,
    fusionThreshold: threshold,
    rerankThreshold: input.rerank ? roundThreshold(input.rerank.threshold) : threshold,
    ...(input.rerank?.weight !== undefined ? { rerankWeight: input.rerank.weight } : {}),
    fallbackRanked,
  });
  const ranked = selection.ranked;
  const rerankApplied = selection.applied;
  const effectiveThreshold = selection.threshold;
  const rerankFallbackReason: RerankFallbackReason | null = selection.fallbackReason;
  const rerankScores = rerankApplied ? (rerankOutcome?.scores ?? null) : null;

  const rankedCitations: RetrievalCitation[] = ranked.map(
    ({ candidate, score, keywordScore, vectorScore }) => ({
      kb_id: candidate.kbId,
      document_id: candidate.documentId,
      chunk_id: candidate.chunkId,
      document_name: candidate.documentName,
      chunk_index: candidate.chunkIndex,
      token_count: candidate.tokenCount,
      similarity: roundScore(score),
      quality_score: computeQualityScore({
        similarity: score,
        keywordScore,
        vectorScore,
        metadata: normalizeMetadata(candidate.metadata),
        text: candidate.text,
      }),
      matched_via: candidate.matchedVia ?? 'chunk',
      text: candidate.text,
      metadata: normalizeMetadata(candidate.metadata),
      document_deleted: false,
    }),
  );
  const citations = applyCitationTokenBudget(rankedCitations, input.limitTokens);

  const sources: RetrievalSourceSummary[] = citations.map((citation) => ({
    kb_id: citation.kb_id,
    document_id: citation.document_id,
    chunk_id: citation.chunk_id,
    document_name: citation.document_name,
    chunk_index: citation.chunk_index,
    similarity: citation.similarity,
    quality_score: citation.quality_score,
    matched_via: citation.matched_via,
    metadata: citation.metadata,
    document_deleted: false,
  }));

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  const hitCount = citations.length;
  const orderedMinScore =
    citations.length > 0
      ? roundScore(Math.min(...citations.map((citation) => citation.similarity)))
      : null;
  // 过滤前分布：用于区分“库里确实没有”和“只差分毫被阈值挡掉”。
  // 只统计过线候选的分数会让零命中时 max_score 为空，等于放弃诊断能力。
  // 未重排时，候选最终分含索引增强排序增益；max_score 必须与 selected 的 min_score 同口径，
  // 否则 min_score > max_score 会触发 retrieval_logs_score_range_check。
  const prefilterBaseScores =
    rerankApplied && rerankScores
      ? [...rerankScores.values()]
      : [...merged.values()].map((candidate) =>
          scoreCandidateBase(candidate, {
            mode: actualMode,
            keywordWeight: input.keywordWeight,
            vectorWeight: input.vectorWeight,
          }),
        );
  const prefilterScores =
    rerankApplied && rerankScores
      ? [...rerankScores.values()]
      : [...merged.values()].map((candidate) => {
          const baseScore = scoreCandidateBase(candidate, {
            mode: actualMode,
            keywordWeight: input.keywordWeight,
            vectorWeight: input.vectorWeight,
          });
          return clampScore(applyRankingBoost(baseScore, candidate.rankingScore));
        });
  const prefilterMaxScore =
    prefilterScores.length > 0 ? roundScore(Math.max(...prefilterScores)) : null;
  const belowThresholdCount = prefilterBaseScores.filter(
    (score) => score < effectiveThreshold,
  ).length;

  await getDb()
    .insert(retrievalLogs)
    .values({
      userId: input.userId,
      sessionId: input.sessionId ?? null,
      runId: input.runId ?? null,
      query: input.originalQuery ?? input.query,
      rewrittenQuery: input.rewrittenQuery ?? null,
      kbIds,
      searchMode: actualMode,
      topK,
      threshold: effectiveThreshold.toFixed(4),
      hitCount,
      minScore: orderedMinScore === null ? null : orderedMinScore.toFixed(6),
      maxScore: prefilterMaxScore === null ? null : prefilterMaxScore.toFixed(6),
      latencyMs,
      rerankEnabled: rerankApplied,
      sourcesJson: sources,
    });

  const answerType = hitCount > 0 ? 'rag' : 'no_hit';
  if (rerankRequested && !rerankApplied && merged.size > 0) {
    logger.warn({
      event: 'retrieval.rerank_fallback',
      msg: 'rerank unavailable, fell back to fused ranking',
      request_id: input.requestId,
      actor_user_id: input.userId,
      reason: rerankFallbackReason,
      latency_ms: rerankLatencyMs,
      candidate_count: rerankCandidateCount,
      kb_count: kbIds.length,
    });
  }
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
    threshold: effectiveThreshold,
    threshold_mode: rerankApplied ? 'rerank' : 'fusion',
    hit_count: hitCount,
    min_score: orderedMinScore,
    max_score: prefilterMaxScore,
    below_threshold_count: belowThresholdCount,
    latency_ms: latencyMs,
    candidate_count: sourceCandidateCount,
    source_candidate_count: sourceCandidateCount,
    alias_candidate_count: aliasCandidateCount,
    alias_matched_count: aliasAppliedCount,
    answer_type: answerType,
    query_rewritten: Boolean(input.rewrittenQuery),
    rerank_requested: rerankRequested,
    rerank_applied: rerankApplied,
    rerank_fallback_reason: rerankFallbackReason,
    rerank_latency_ms: rerankLatencyMs,
    rerank_candidate_count: rerankCandidateCount,
    query_type: queryPlan.type,
    query_classification: resolveRetrievalClassification({
      complexity: queryPlan.type,
      hitCount,
      scopeCount: kbIds.length,
    }),
    sub_query_count: queryPlan.subQueries.length,
    retrieval_query_count: retrievalQueries.length,
    deduped_count: dedupedCount,
    auto_index_hit_count: citations.filter((citation) => citation.matched_via !== 'chunk').length,
  });

  return {
    answer_type: answerType,
    search_mode: actualMode,
    degraded,
    top_k: topK,
    threshold: effectiveThreshold,
    hit_count: hitCount,
    latency_ms: latencyMs,
    citations,
    rerank_applied: rerankApplied,
    query_optimized: Boolean(input.rewrittenQuery && input.rewrittenQuery !== input.query),
    rewritten_query: input.rewrittenQuery ?? null,
    deduped_count: dedupedCount,
    ...(input.limitTokens !== undefined ? { limit: input.limitTokens } : {}),
  };
}
