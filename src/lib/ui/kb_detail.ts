/**
 * Pure UI helpers for the knowledge-base detail page (UI-04). All network
 * calls stay in the page client; deterministic parsing, labels, sorting and
 * request validation live here so they can be unit tested directly.
 */

import {
  isSupplementalIndexMetadata,
  supplementalIndexKindLabel,
  supplementalIndexSourceChunk,
} from '@/lib/ingestion/chunk_layers';

export { isSupplementalIndexMetadata, supplementalIndexKindLabel, supplementalIndexSourceChunk };

import { MAX_CHUNK_INDEXES_PER_CHUNK, type ChunkIndexType } from '@/lib/shared/chunk_limits';

export type DocumentUiStatus = 'pending' | 'processing' | 'indexed' | 'failed';
/** 搜索配置里的搜索方式（对齐原型 v43：语义检索 / 全文检索 / 混合检索）。 */
export type SearchModeKey = 'local' | 'embedding' | 'mixed';
/** 检索响应里返回的实际检索模式（后端契约固定取值）。 */
export type RetrievalModeKey = 'keyword' | 'vector' | 'hybrid';

export interface DocumentItem {
  id: string;
  kb_id: string;
  collection_id: string | null;
  name: string;
  doc_type: 'document' | 'website' | 'image' | 'virtual';
  format: string;
  mime_type: string | null;
  size_bytes: number;
  source: 'upload' | 'url' | 'custom_text';
  source_ref: string | null;
  tags: string[];
  status: DocumentUiStatus;
  error_code: string | null;
  error_message: string | null;
  chunk_count: number;
  is_disabled: boolean;
  parse_config?: Record<string, unknown> | null;
  raw_text_length?: number;
  raw_text?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface CollectionItem {
  id: string;
  kb_id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface DocumentPage {
  items: DocumentItem[];
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
}

export interface KnowledgeBaseDetailItem {
  id: string;
  name: string;
  description: string;
  embedding_model_id: string | null;
  status: string;
  deleted_at: string | null;
  document_count: number;
  chunk_count: number;
  training_document_count?: number;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ModelListItem {
  id: string;
  service_id: string;
  name: string;
  model_type: 'chat' | 'embedding' | 'image' | 'rerank';
  enabled: boolean;
  capabilities: Record<string, boolean | string | number | null>;
  created_at: string;
  updated_at: string;
}

export interface SearchCitation {
  kb_id: string;
  document_id: string;
  chunk_id: string;
  document_name: string;
  chunk_index: number;
  token_count?: number | null;
  similarity: number;
  text: string;
  metadata: Record<string, unknown>;
  document_deleted: boolean;
}

export interface SearchResponse {
  answer_type: 'rag' | 'direct' | 'no_hit';
  search_mode: RetrievalModeKey;
  degraded: boolean;
  top_k: number;
  threshold: number;
  /** 本次生效的最大 token 引用上限（搜索测试请求返回时带出）。 */
  limit?: number;
  hit_count: number;
  latency_ms: number;
  citations: SearchCitation[];
  rerank_applied?: boolean;
  query_optimized?: boolean;
  rewritten_query?: string | null;
}

/** 搜索配置（对齐原型 v43 的 fgSearchParams 结构）。 */
export interface SearchConfig {
  search_mode: SearchModeKey;
  /** 最终引用上线（检索返回条数上限）。 */
  limit: number;
  /** 最低相关度 0–1。 */
  similarity: number;
  /** 引用上限（Token 数，100–20000）。 */
  quote_max: number;
  using_rerank: boolean;
  embedding_weight: number;
  using_query_optimize: boolean;
  /** 重排模型 ID；空字符串表示未指定（由服务端缺省自动选择首个启用 rerank 模型）。 */
  rerank_model: string;
  rerank_candidate_num: number;
  rerank_weight: number;
  /** 问题优化模型 ID；空字符串表示未指定（由服务端缺省自动选择对话模型）。 */
  query_optimize_model: string;
  query_optimize_bg: string;
}

export const SEARCH_MODE_OPTIONS: ReadonlyArray<{
  value: SearchModeKey;
  label: string;
  desc: string;
}> = [
  { value: 'embedding', label: '语义检索', desc: '使用向量进行文本相关性查询' },
  {
    value: 'local',
    label: '全文检索',
    desc: '使用传统的全文检索，适合查找一些关键词和主谓语特殊的数据',
  },
  {
    value: 'mixed',
    label: '混合检索',
    desc: '使用向量检索与全文检索的综合结果返回，使用 RRF 算法进行排序。',
  },
];

export const DEFAULT_SEARCH_CONFIG: SearchConfig = {
  search_mode: 'mixed',
  limit: 5,
  similarity: 0.35,
  quote_max: 5000,
  using_rerank: false,
  embedding_weight: 0.65,
  using_query_optimize: true,
  rerank_model: '',
  rerank_candidate_num: 20,
  rerank_weight: 1,
  query_optimize_model: '',
  query_optimize_bg: '',
};

function boundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === null || raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function boundedFloat(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === null || raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function pickBool(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

function pickString(raw: unknown, fallback: string): string {
  return typeof raw === 'string' ? raw : fallback;
}

/** 把 GET /api/v1/settings/retrieval 的应用级配置映射为本次搜索测试表单初值。 */
export function searchConfigFromRetrievalSettings(raw: unknown): SearchConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SEARCH_CONFIG };
  }
  const record = raw as Record<string, unknown>;
  const mode =
    record.searchMode === 'local' ||
    record.searchMode === 'embedding' ||
    record.searchMode === 'mixed'
      ? record.searchMode
      : DEFAULT_SEARCH_CONFIG.search_mode;
  return {
    search_mode: mode,
    limit: DEFAULT_SEARCH_CONFIG.limit,
    similarity: boundedFloat(record.similarity, DEFAULT_SEARCH_CONFIG.similarity, 0, 1),
    quote_max: boundedInt(record.limit, DEFAULT_SEARCH_CONFIG.quote_max, 100, 20000),
    using_rerank: pickBool(record.usingReRank, DEFAULT_SEARCH_CONFIG.using_rerank),
    embedding_weight: boundedFloat(
      record.embeddingWeight,
      DEFAULT_SEARCH_CONFIG.embedding_weight,
      0.1,
      0.9,
    ),
    using_query_optimize: pickBool(
      record.usingExtensionQuery,
      DEFAULT_SEARCH_CONFIG.using_query_optimize,
    ),
    rerank_model: pickString(record.rerankModelId, DEFAULT_SEARCH_CONFIG.rerank_model),
    rerank_candidate_num: boundedInt(
      record.rerankCandidateNum,
      DEFAULT_SEARCH_CONFIG.rerank_candidate_num,
      10,
      100,
    ),
    rerank_weight: boundedFloat(record.rerankWeight, DEFAULT_SEARCH_CONFIG.rerank_weight, 0.1, 1),
    query_optimize_model: pickString(
      record.extensionModelId,
      DEFAULT_SEARCH_CONFIG.query_optimize_model,
    ),
    query_optimize_bg: pickString(record.extensionBg, DEFAULT_SEARCH_CONFIG.query_optimize_bg),
  };
}

/** 规范化并校验本次搜索测试表单配置（仅内存态，不落库）。 */
export function validateSearchConfig(input: SearchConfig): {
  valid: boolean;
  error: string | null;
  value: SearchConfig;
} {
  if (!['local', 'embedding', 'mixed'].includes(input.search_mode)) {
    return { valid: false, error: '请选择有效的搜索方式', value: input };
  }
  const limit = Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    return { valid: false, error: '引用上限条数必须为 1 到 20 的整数', value: input };
  }
  const similarity = Number(input.similarity);
  if (!Number.isFinite(similarity) || similarity < 0 || similarity > 1) {
    return { valid: false, error: '最低相关度必须在 0 到 1 之间', value: input };
  }
  const quoteMax = Number(input.quote_max);
  if (!Number.isFinite(quoteMax) || quoteMax < 100 || quoteMax > 20000) {
    return { valid: false, error: '引用上限必须在 100 到 20000 之间', value: input };
  }
  const embeddingWeight = Number(input.embedding_weight);
  if (!Number.isFinite(embeddingWeight) || embeddingWeight < 0.1 || embeddingWeight > 0.9) {
    return { valid: false, error: '语义检索权重必须在 0.1 到 0.9 之间', value: input };
  }
  const rerankCandidateNum = Number(input.rerank_candidate_num);
  if (!Number.isFinite(rerankCandidateNum) || rerankCandidateNum < 10 || rerankCandidateNum > 100) {
    return { valid: false, error: '重排候选数必须在 10 到 100 之间', value: input };
  }
  const rerankWeight = Number(input.rerank_weight);
  if (!Number.isFinite(rerankWeight) || rerankWeight < 0.1 || rerankWeight > 1) {
    return { valid: false, error: '重排权重必须在 0.1 到 1 之间', value: input };
  }
  const round2 = (value: number) => Math.round(value * 100) / 100;
  return {
    valid: true,
    error: null,
    value: {
      search_mode: input.search_mode,
      limit,
      similarity: round2(similarity),
      quote_max: Math.round(quoteMax),
      using_rerank: Boolean(input.using_rerank),
      embedding_weight: round2(embeddingWeight),
      using_query_optimize: Boolean(input.using_query_optimize),
      rerank_model: input.using_rerank ? input.rerank_model.trim() : input.rerank_model.trim(),
      rerank_candidate_num: Math.round(rerankCandidateNum),
      rerank_weight: round2(rerankWeight),
      query_optimize_model: input.query_optimize_model.trim(),
      query_optimize_bg: input.query_optimize_bg.trim(),
    },
  };
}

export type DocumentSortKey = 'name' | 'time';
export type SortDirection = 'asc' | 'desc';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Formats an ISO timestamp exactly like the prototype `fmtDate`. */
export function formatDetailDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Formats elapsed time (ms) as the prototype test duration, e.g. `0.120s`. */
export function formatSearchDuration(latencyMs: number): string {
  const safe = Number.isFinite(latencyMs) && latencyMs >= 0 ? latencyMs : 0;
  return `${(safe / 1000).toFixed(3)}s`;
}

/** Label for the retrieval mode reported by the search API. */
export function searchModeLabel(mode: RetrievalModeKey): string {
  if (mode === 'keyword') return '全文检索';
  if (mode === 'vector') return '语义检索';
  return '混合检索';
}

/** Trims and validates the search query against the strict API limit (1–4000). */
export function normalizeSearchQuery(raw: string): {
  ok: boolean;
  query: string;
  error: string | null;
} {
  const query = raw.trim();
  if (!query) return { ok: false, query, error: '请输入测试内容' };
  if (Array.from(query).length > 4000) {
    return { ok: false, query, error: '测试内容不能超过 4000 个字符' };
  }
  return { ok: true, query, error: null };
}

/**
 * Request body for POST /knowledge-bases/{id}/search：提交本次搜索测试表单的
 * 11 项检索参数（仅影响本次请求，不写入知识库配置）。
 */
export function buildSearchRequestBody(query: string, config: SearchConfig) {
  const normalized = normalizeSearchQuery(query);
  return {
    query: normalized.query,
    searchMode: config.search_mode,
    embeddingWeight: config.embedding_weight,
    usingReRank: config.using_rerank,
    rerankModelId: config.rerank_model.trim() || null,
    rerankWeight: config.rerank_weight,
    rerankCandidateNum: config.rerank_candidate_num,
    similarity: config.similarity,
    limit: config.quote_max,
    usingExtensionQuery: config.using_query_optimize,
    extensionModelId: config.query_optimize_model.trim() || null,
    extensionBg: config.query_optimize_bg,
  };
}

/** 资料列表服务端排序参数（时间按 updated_at）。 */
export function documentServerSort(
  key: DocumentSortKey,
  dir: SortDirection,
): 'updated_desc' | 'updated_asc' | 'name_asc' | 'name_desc' {
  if (key === 'name') return dir === 'asc' ? 'name_asc' : 'name_desc';
  return dir === 'asc' ? 'updated_asc' : 'updated_desc';
}

export interface RetrievalLogItem {
  id: string;
  query: string;
  rewritten_query: string | null;
  kb_ids: string[];
  search_mode: RetrievalModeKey;
  top_k: number;
  threshold: number | null;
  hit_count: number;
  min_score: number | null;
  max_score: number | null;
  latency_ms: number;
  rerank_enabled: boolean;
  sources: SearchCitation[];
  created_at: string;
}

export interface RetrievalLogPage {
  items: RetrievalLogItem[];
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
}

/** 解析 GET /api/v1/retrieval-logs 响应。 */
export function parseRetrievalLogPage(payload: unknown): RetrievalLogPage {
  if (!payload || typeof payload !== 'object') {
    throw new Error('测试历史响应格式不正确');
  }
  const record = payload as { items?: unknown; pagination?: unknown };
  if (!Array.isArray(record.items)) {
    throw new Error('测试历史响应格式不正确');
  }
  const pagination =
    record.pagination && typeof record.pagination === 'object'
      ? (record.pagination as Record<string, unknown>)
      : {};
  return {
    items: record.items as RetrievalLogItem[],
    pagination: {
      page: typeof pagination.page === 'number' ? pagination.page : 1,
      page_size: typeof pagination.page_size === 'number' ? pagination.page_size : 8,
      total: typeof pagination.total === 'number' ? pagination.total : record.items.length,
      has_more: pagination.has_more === true,
    },
  };
}

/** 把一条检索日志转成测试历史条目（历史记录不含分块正文快照）。 */
export function retrievalLogToHistoryEntry(log: RetrievalLogItem): SearchHistoryEntry {
  const citations: SearchCitation[] = Array.isArray(log.sources)
    ? log.sources.map((source) => ({
        kb_id: source.kb_id ?? '',
        document_id: source.document_id ?? '',
        chunk_id: source.chunk_id ?? '',
        document_name: source.document_name ?? '',
        chunk_index: typeof source.chunk_index === 'number' ? source.chunk_index : 0,
        token_count: null,
        similarity: typeof source.similarity === 'number' ? source.similarity : 0,
        text: '',
        metadata: source.metadata ?? {},
        document_deleted: Boolean(source.document_deleted),
      }))
    : [];
  return {
    id: log.id,
    query: log.query,
    at: log.created_at,
    duration: formatSearchDuration(log.latency_ms),
    response: {
      answer_type: log.hit_count > 0 ? 'rag' : 'no_hit',
      search_mode: log.search_mode,
      degraded: false,
      top_k: log.top_k,
      threshold: typeof log.threshold === 'number' ? log.threshold : 0,
      hit_count: log.hit_count,
      latency_ms: log.latency_ms,
      citations,
      rerank_applied: log.rerank_enabled === true,
      query_optimized: Boolean(log.rewritten_query),
      rewritten_query: log.rewritten_query ?? null,
    },
  };
}

export function parseDocumentPage(payload: unknown): DocumentPage {
  if (!payload || typeof payload !== 'object') {
    throw new Error('资料列表响应格式不正确');
  }
  const record = payload as { items?: unknown; pagination?: unknown };
  if (!Array.isArray(record.items)) {
    throw new Error('资料列表响应格式不正确');
  }
  const pagination =
    record.pagination && typeof record.pagination === 'object'
      ? (record.pagination as Record<string, unknown>)
      : {};
  return {
    items: record.items as DocumentItem[],
    pagination: {
      page: typeof pagination.page === 'number' ? pagination.page : 1,
      page_size: typeof pagination.page_size === 'number' ? pagination.page_size : 100,
      total: typeof pagination.total === 'number' ? pagination.total : record.items.length,
      has_more: pagination.has_more === true,
    },
  };
}

export function parseCollections(payload: unknown): CollectionItem[] {
  if (!Array.isArray(payload)) {
    throw new Error('文件夹列表响应格式不正确');
  }
  return payload as CollectionItem[];
}

export function parseSearchResponse(payload: unknown): SearchResponse {
  if (!payload || typeof payload !== 'object') {
    throw new Error('检索响应格式不正确');
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.citations)) {
    throw new Error('检索响应格式不正确');
  }
  const mode = record.search_mode;
  const searchMode: RetrievalModeKey =
    mode === 'keyword' || mode === 'vector' || mode === 'hybrid' ? mode : 'hybrid';
  return {
    answer_type: record.answer_type === 'rag' ? 'rag' : 'no_hit',
    search_mode: searchMode,
    degraded: record.degraded === true,
    top_k: typeof record.top_k === 'number' ? record.top_k : 0,
    threshold: typeof record.threshold === 'number' ? record.threshold : 0,
    ...(typeof record.limit === 'number' ? { limit: record.limit } : {}),
    hit_count: typeof record.hit_count === 'number' ? record.hit_count : record.citations.length,
    latency_ms: typeof record.latency_ms === 'number' ? record.latency_ms : 0,
    citations: record.citations as SearchCitation[],
    rerank_applied: record.rerank_applied === true,
    query_optimized: record.query_optimized === true,
    rewritten_query: typeof record.rewritten_query === 'string' ? record.rewritten_query : null,
  };
}

export function documentStatusMeta(status: DocumentUiStatus): {
  cls: 'ready' | 'waiting' | 'running' | 'error';
  label: string;
  expandable: boolean;
} {
  if (status === 'failed') return { cls: 'error', label: '训练异常', expandable: true };
  if (status === 'pending') return { cls: 'waiting', label: '排队中', expandable: true };
  if (status === 'processing') return { cls: 'running', label: '索引向量化', expandable: true };
  return { cls: 'ready', label: '已就绪', expandable: false };
}

export type FileIconKind = 'pdf' | 'doc' | 'md' | 'sheet' | 'image' | 'web' | 'generic';

export function fileIconKind(format: string, name: string): FileIconKind {
  const ext = String(format || name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (/^docx?$/.test(ext)) return 'doc';
  if (ext === 'md' || ext === 'markdown') return 'md';
  if (/^xlsx?$|^csv$|^tsv$/.test(ext)) return 'sheet';
  if (/^png$|^jpe?g$|^webp$|^gif$|^bmp$/.test(ext)) return 'image';
  if (/^html?$|^url$/.test(ext)) return 'web';
  return 'generic';
}

export function hasActiveDocuments(items: readonly DocumentItem[]): boolean {
  return items.some((item) => item.status === 'pending' || item.status === 'processing');
}

/** 训练中判定同时参考服务端全库计数与当前页资料状态，避免只看单页 20 条。 */
export function kbHasTrainingDocuments(
  kb: Pick<KnowledgeBaseDetailItem, 'training_document_count'> | null | undefined,
  items: readonly Pick<DocumentItem, 'status'>[],
): boolean {
  return (
    Number(kb?.training_document_count ?? 0) > 0 ||
    items.some((item) => item.status === 'pending' || item.status === 'processing')
  );
}

export function toggleId(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

export function uniqueTags(items: readonly DocumentItem[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    for (const tag of item.tags ?? []) {
      if (!seen.has(tag)) {
        seen.add(tag);
        result.push(tag);
      }
    }
  }
  return result.sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

export function childCollections(
  collections: readonly CollectionItem[],
  parentId: string | null,
): CollectionItem[] {
  if (parentId === null) {
    const knownIds = new Set(collections.map((collection) => collection.id));
    return collections.filter(
      (collection) => collection.parent_id === null || !knownIds.has(collection.parent_id),
    );
  }
  return collections.filter((collection) => collection.parent_id === parentId);
}

export function collectionChain(
  collections: readonly CollectionItem[],
  folderId: string | null,
): CollectionItem[] {
  if (!folderId) return [];
  const chain: CollectionItem[] = [];
  let current = collections.find((collection) => collection.id === folderId) ?? null;
  const guard = new Set<string>();
  while (current && !guard.has(current.id)) {
    guard.add(current.id);
    chain.unshift(current);
    current = current.parent_id
      ? (collections.find((collection) => collection.id === current?.parent_id) ?? null)
      : null;
  }
  return chain;
}

/** Stable client-side ordering for the already server-filtered visible rows. */
export function sortDocuments(
  items: readonly DocumentItem[],
  key: DocumentSortKey,
  dir: SortDirection,
): DocumentItem[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...items].sort((left, right) => {
    let diff = 0;
    if (key === 'name') {
      diff = left.name.localeCompare(right.name, 'zh-CN');
    } else {
      diff = new Date(left.updated_at).getTime() - new Date(right.updated_at).getTime();
    }
    if (diff !== 0) return diff * sign;
    return left.id.localeCompare(right.id) * sign;
  });
}

export function tokensEstimate(text: string): number {
  const capped = text.slice(0, 280);
  return Math.max(16, Math.round(Math.min(capped.length, 280) * 1.6));
}

export function resultExcerpt(text: string): string {
  return text.slice(0, 280);
}

export interface SearchHistoryEntry {
  id: string;
  query: string;
  at: string;
  duration: string;
  response: SearchResponse;
}

export function pushSearchHistory(
  history: readonly SearchHistoryEntry[],
  entry: SearchHistoryEntry,
): SearchHistoryEntry[] {
  return [entry, ...history.filter((item) => item.id !== entry.id)].slice(0, 8);
}

/** Reads a model id stored in the free-form KB settings object. */
function settingsModelId(
  settings: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  const raw = settings?.[key];
  return typeof raw === 'string' && raw.trim() ? raw : null;
}

/**
 * Resolves the model names shown in the KB info column without any global fallback:
 * embedding must come from knowledge_bases.embedding_model_id; text understanding
 * comes from settings.dataset_text_model_id and shows 「自动选择」 when unset.
 */
export function resolveModelNames(
  kb: KnowledgeBaseDetailItem,
  models: readonly ModelListItem[],
): { embedding: string; text: string; image: string } {
  const byId = new Map(models.map((model) => [model.id, model]));
  const kbEmbedding = kb.embedding_model_id ? byId.get(kb.embedding_model_id) : null;
  const kbTextId = settingsModelId(kb.settings, 'dataset_text_model_id');
  const kbImageId = settingsModelId(kb.settings, 'dataset_image_model_id');
  const kbText = kbTextId ? byId.get(kbTextId) : null;
  return {
    embedding: kbEmbedding?.name ?? '',
    text: kbText?.name ?? '自动选择',
    image: (kbImageId ? byId.get(kbImageId) : null)?.name ?? '',
  };
}

const DEFAULT_EMBEDDING_CHUNK_LIMIT = 8000;

/**
 * F24: index chunk token limit comes from the selected embedding model's
 * capability (参考实现 getMaxIndexSize = embeddingModel.config.maxToken).
 */
export function resolveEmbeddingChunkLimit(
  embeddingModel: ModelListItem | null | undefined,
): number {
  const caps = embeddingModel?.capabilities;
  if (caps) {
    for (const key of [
      'max_tokens',
      'maxTokens',
      'context_window',
      'context_length',
      'max_input_tokens',
    ]) {
      const raw = caps[key];
      if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
        return Math.floor(raw);
      }
    }
  }
  return DEFAULT_EMBEDDING_CHUNK_LIMIT;
}

export function resolveKbEmbeddingModelItem(
  kb: KnowledgeBaseDetailItem,
  models: readonly ModelListItem[],
): ModelListItem | null {
  const byId = new Map(models.map((model) => [model.id, model]));
  return kb.embedding_model_id ? (byId.get(kb.embedding_model_id) ?? null) : null;
}

export function buildKnowledgeBaseModelPatch(
  kind: 'embedding' | 'text' | 'image',
  modelId: string,
  settings: Record<string, unknown>,
): Record<string, unknown> {
  if (kind === 'embedding') {
    if (!modelId.trim()) throw new Error('请选择索引模型');
    return { embedding_model_id: modelId };
  }
  const next = { ...settings };
  delete next.search;
  const key = kind === 'text' ? 'dataset_text_model_id' : 'dataset_image_model_id';
  if (modelId) {
    next[key] = modelId;
  } else {
    delete next[key];
  }
  return { settings: next };
}

/* ---------- 资料详情（P11 / 原型 fgd-* 视图） ---------- */

export interface ChunkItem {
  id: string;
  document_id: string;
  chunk_index: number;
  text: string;
  enabled: boolean;
  tags: string[];
  metadata: Record<string, unknown>;
  index_status: 'pending' | 'indexed' | 'stale' | 'failed';
}

export interface ChunkPage {
  /** 主数据分块（补充索引行已被分离到 indexes）。 */
  items: ChunkItem[];
  /** 本页主数据对应的补充索引行（只读）。 */
  indexes: ChunkItem[];
  /** 全部补充索引行数；服务端未返回时为 null。 */
  indexTotal: number | null;
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
}

export function parseChunkPage(payload: unknown): ChunkPage {
  if (!payload || typeof payload !== 'object') {
    throw new Error('分块列表响应格式不正确');
  }
  const record = payload as {
    items?: unknown;
    indexes?: unknown;
    index_total?: unknown;
    pagination?: unknown;
  };
  if (!Array.isArray(record.items)) {
    throw new Error('分块列表响应格式不正确');
  }
  const rawItems = record.items as ChunkItem[];
  const rawIndexes = Array.isArray(record.indexes) ? (record.indexes as ChunkItem[]) : [];
  const mainItems: ChunkItem[] = [];
  const indexById = new Map<string, ChunkItem>();
  for (const chunk of rawItems) {
    if (isSupplementalIndexMetadata(chunk.metadata)) indexById.set(chunk.id, chunk);
    else mainItems.push(chunk);
  }
  for (const chunk of rawIndexes) {
    if (chunk && typeof chunk.id === 'string') indexById.set(chunk.id, chunk);
  }
  const pagination =
    record.pagination && typeof record.pagination === 'object'
      ? (record.pagination as Record<string, unknown>)
      : {};
  return {
    items: mainItems,
    indexes: Array.from(indexById.values()),
    indexTotal:
      typeof record.index_total === 'number' && Number.isFinite(record.index_total)
        ? Math.max(0, Math.floor(record.index_total))
        : null,
    pagination: {
      page: typeof pagination.page === 'number' ? pagination.page : 1,
      page_size: typeof pagination.page_size === 'number' ? pagination.page_size : 100,
      total: typeof pagination.total === 'number' ? pagination.total : mainItems.length,
      has_more: pagination.has_more === true,
    },
  };
}

/** 「数据 N 组 / 索引 M 组」真实计数：索引数 = 主数据默认索引 + 补充索引行。 */
export function documentLayerCounts(
  mainCount: number,
  supplementalIndexCount: number,
): { data: number; indexes: number } {
  const data = Number.isFinite(mainCount) ? Math.max(0, Math.floor(mainCount)) : 0;
  const supplemental = Number.isFinite(supplementalIndexCount)
    ? Math.max(0, Math.floor(supplementalIndexCount))
    : 0;
  return { data, indexes: data + supplemental };
}

/** 按来源分块序号把补充索引归到对应主数据卡片（key 为主数据分块 id）。 */
export function groupSupplementalIndexes(
  data: ChunkItem[],
  indexes: ChunkItem[],
): Record<string, ChunkItem[]> {
  const grouped: Record<string, ChunkItem[]> = {};
  const byChunkIndex = new Map<number, string>();
  for (const item of data) {
    if (isSupplementalIndexMetadata(item.metadata)) continue;
    byChunkIndex.set(item.chunk_index, item.id);
    grouped[item.id] = [];
  }
  for (const index of indexes) {
    if (!isSupplementalIndexMetadata(index.metadata)) continue;
    const sourceChunkIndex = supplementalIndexSourceChunk(index.metadata);
    if (sourceChunkIndex === null) continue;
    const ownerId = byChunkIndex.get(sourceChunkIndex);
    if (!ownerId) continue;
    (grouped[ownerId] ??= []).push(index);
  }
  return grouped;
}

export function chunkStatusMeta(status: ChunkItem['index_status']): {
  cls: 'ready' | 'waiting' | 'stale' | 'error';
  label: string;
} {
  if (status === 'pending') return { cls: 'waiting', label: '待索引' };
  if (status === 'stale') return { cls: 'stale', label: '待重新索引' };
  if (status === 'failed') return { cls: 'error', label: '索引失败' };
  return { cls: 'ready', label: '已索引' };
}

export type DocumentTrainingType = 'chunk' | 'qa';

/** 处理模式真实契约：parse_config.training_type（缺省为分块存储）。 */
export function documentTrainingType(
  doc: Pick<DocumentItem, 'parse_config'> | null | undefined,
): DocumentTrainingType {
  const config = doc?.parse_config;
  return config && typeof config === 'object' && config.training_type === 'qa' ? 'qa' : 'chunk';
}

export function documentProcessingModeLabel(
  doc: Pick<DocumentItem, 'parse_config'> | null | undefined,
): string {
  return documentTrainingType(doc) === 'qa' ? '问答对提取' : '分块存储';
}

export function documentRawTextLength(doc: Pick<DocumentItem, 'raw_text_length'>): number {
  const value = doc.raw_text_length;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function documentChunkCount(doc: Pick<DocumentItem, 'chunk_count'>): number {
  const value = doc.chunk_count;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function itemSourceTypeLabel(source: DocumentItem['source']): string {
  if (source === 'url') return '网页链接';
  if (source === 'custom_text') return '自定义文本';
  return '上传文件';
}

export function formatByteSize(bytes: number | null | undefined): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(size >= 100 ? 0 : 1)} ${units[index]}`;
}

/** 资料详情右侧元数据（字段与项目真实文档字段对齐）。 */
export function itemDetailMetaFields(doc: DocumentItem): Array<[string, string]> {
  const fields: Array<[string, string]> = [
    ['集合 ID', doc.id],
    ['数据来源', itemSourceTypeLabel(doc.source)],
    ['数据集名称', doc.name],
    ['来源大小', formatByteSize(doc.size_bytes)],
    ['创建时间', formatDetailDate(doc.created_at)],
    ['更新时间', formatDetailDate(doc.updated_at)],
  ];
  const rawTextLength = documentRawTextLength(doc);
  if (rawTextLength > 0) {
    fields.push(['原文长度', String(rawTextLength)]);
  }
  fields.push(['分块数', String(documentChunkCount(doc))]);
  fields.push(['处理模式', documentProcessingModeLabel(doc)]);
  return fields;
}

export interface FolderTreeItem {
  id: string;
  name: string;
  depth: number;
}

/** 移动弹窗资源树：根节点下按父子关系展开，排除被移动文件夹自身及其子树。 */
export function buildFolderTree(
  collections: readonly CollectionItem[],
  excludeId?: string | null,
): FolderTreeItem[] {
  const excluded = new Set<string>();
  if (excludeId) {
    const queue = [excludeId];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      if (excluded.has(current)) continue;
      excluded.add(current);
      for (const child of collections) {
        if (child.parent_id === current) queue.push(child.id);
      }
    }
  }
  const result: FolderTreeItem[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const child of childCollections(collections, parentId)) {
      if (excluded.has(child.id)) continue;
      result.push({ id: child.id, name: child.name, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(null, 0);
  return result;
}

/* ---------- 分块索引编辑草稿（T79：新增数据 / 索引增删改） ---------- */

export interface ChunkIndexDraft {
  /** 本地列表 key：已有索引用 id，新建索引用 local-* 唯一值。 */
  key: string;
  /** 已有补充索引行的 chunk id；新建时为 null。 */
  id: string | null;
  type: ChunkIndexType;
  text: string;
}

export interface ChunkIndexDraftPayload {
  type: ChunkIndexType;
  text: string;
}

export interface ChunkIndexDraftDiff {
  creates: ChunkIndexDraftPayload[];
  updates: Array<{ id: string; text: string }>;
  deletes: string[];
}

/** 从 metadata.auto_index_kind 读取索引类型，缺省按 custom 处理。 */
export function chunkIndexTypeOf(metadata: unknown): ChunkIndexType {
  const record =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>)
      : null;
  const kind = record?.auto_index_kind;
  if (kind === 'summary' || kind === 'question') return kind;
  return 'custom';
}

/** 把已有补充索引行转换为可编辑草稿（保持原顺序）。 */
export function buildChunkIndexDrafts(indexes: readonly ChunkItem[]): ChunkIndexDraft[] {
  return indexes.map((item) => ({
    key: item.id,
    id: item.id,
    type: chunkIndexTypeOf(item.metadata),
    text: item.text,
  }));
}

/** 新建数据弹窗提交时使用的索引载荷：忽略空白草稿。 */
export function buildNewChunkIndexPayload(
  drafts: readonly ChunkIndexDraft[],
): ChunkIndexDraftPayload[] {
  const payload: ChunkIndexDraftPayload[] = [];
  for (const draft of drafts) {
    const text = draft.text.trim();
    if (!text) continue;
    payload.push({ type: draft.type, text });
  }
  return payload;
}

/** 校验编辑草稿：已有索引不允许清空文本，生效索引总数不得超过 5 个。 */
export function validateChunkIndexDrafts(
  original: readonly ChunkItem[],
  drafts: readonly ChunkIndexDraft[],
): string | null {
  const effective = drafts.filter((draft) => draft.id !== null || draft.text.trim().length > 0);
  if (effective.length > MAX_CHUNK_INDEXES_PER_CHUNK) {
    return `每个分块最多 ${MAX_CHUNK_INDEXES_PER_CHUNK} 个自定义索引`;
  }
  for (const draft of drafts) {
    if (draft.id !== null && draft.text.trim().length === 0) {
      return '索引内容不能为空';
    }
  }
  return null;
}

/** 计算编辑保存时需要执行的索引增删改操作（增量对齐 FastGPT dataId 差异保存）。 */
export function diffChunkIndexDrafts(
  original: readonly ChunkItem[],
  drafts: readonly ChunkIndexDraft[],
): ChunkIndexDraftDiff {
  const originalById = new Map(original.map((item) => [item.id, item]));
  const keptIds = new Set<string>();
  const creates: ChunkIndexDraftPayload[] = [];
  const updates: Array<{ id: string; text: string }> = [];
  for (const draft of drafts) {
    const text = draft.text.trim();
    if (draft.id === null) {
      if (text) creates.push({ type: draft.type, text });
      continue;
    }
    keptIds.add(draft.id);
    const before = originalById.get(draft.id);
    if (!before) continue;
    if (text && text !== before.text.trim()) {
      updates.push({ id: draft.id, text });
    }
  }
  const deletes: string[] = [];
  for (const item of original) {
    if (!keptIds.has(item.id)) deletes.push(item.id);
  }
  return { creates, updates, deletes };
}
