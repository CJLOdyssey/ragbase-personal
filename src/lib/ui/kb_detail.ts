/**
 * Pure UI helpers for the knowledge-base detail page (UI-04). All network
 * calls stay in the page client; deterministic parsing, labels, sorting and
 * request validation live here so they can be unit tested directly.
 */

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
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ModelListItem {
  id: string;
  service_id: string;
  name: string;
  model_type: 'chat' | 'embedding' | 'image';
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
  rerank_model: string;
  rerank_candidate_num: number;
  rerank_weight: number;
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
  similarity: 0,
  quote_max: 5000,
  using_rerank: false,
  embedding_weight: 0.5,
  using_query_optimize: false,
  rerank_model: '',
  rerank_candidate_num: 100,
  rerank_weight: 0.5,
  query_optimize_model: '',
  query_optimize_bg: '',
};

function parseSearchMode(raw: unknown): SearchModeKey {
  if (raw === 'embedding' || raw === 'vector') return 'embedding';
  if (raw === 'local' || raw === 'keyword') return 'local';
  if (raw === 'mixed' || raw === 'hybrid') return 'mixed';
  return 'mixed';
}

function boundedInt(raw: unknown, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function boundedFloat(raw: unknown, fallback: number, min: number, max: number): number {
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

/** Reads the persisted KB search settings or falls back to prototype defaults. */
export function effectiveSearchConfig(
  settings: Record<string, unknown> | null | undefined,
): SearchConfig {
  const raw = settings && typeof settings.search === 'object' ? settings.search : null;
  if (!raw) return { ...DEFAULT_SEARCH_CONFIG };
  const record = raw as Record<string, unknown>;
  return {
    search_mode: parseSearchMode(record.search_mode ?? record.searchMode),
    limit: boundedInt(record.limit ?? record.top_k, DEFAULT_SEARCH_CONFIG.limit, 1, 20),
    similarity: boundedFloat(
      record.similarity ?? record.threshold,
      DEFAULT_SEARCH_CONFIG.similarity,
      0,
      1,
    ),
    quote_max: boundedInt(
      record.quote_max ?? record.quoteMax,
      DEFAULT_SEARCH_CONFIG.quote_max,
      100,
      20000,
    ),
    using_rerank: pickBool(
      record.using_rerank ?? record.usingReRank,
      DEFAULT_SEARCH_CONFIG.using_rerank,
    ),
    embedding_weight: boundedFloat(
      record.embedding_weight ?? record.embeddingWeight,
      DEFAULT_SEARCH_CONFIG.embedding_weight,
      0.1,
      0.9,
    ),
    using_query_optimize: pickBool(
      record.using_query_optimize ?? record.usingQueryOptimize,
      DEFAULT_SEARCH_CONFIG.using_query_optimize,
    ),
    rerank_model: pickString(
      record.rerank_model ?? record.rerankModel,
      DEFAULT_SEARCH_CONFIG.rerank_model,
    ),
    rerank_candidate_num: boundedInt(
      record.rerank_candidate_num ?? record.rerankCandidateNum,
      DEFAULT_SEARCH_CONFIG.rerank_candidate_num,
      10,
      100,
    ),
    rerank_weight: boundedFloat(
      record.rerank_weight ?? record.rerankWeight,
      DEFAULT_SEARCH_CONFIG.rerank_weight,
      0.1,
      1,
    ),
    query_optimize_model: pickString(
      record.query_optimize_model ?? record.queryOptimizeModel,
      DEFAULT_SEARCH_CONFIG.query_optimize_model,
    ),
    query_optimize_bg: pickString(
      record.query_optimize_bg ?? record.queryOptimizeBg,
      DEFAULT_SEARCH_CONFIG.query_optimize_bg,
    ),
  };
}

/** 规范化的搜索配置（写入 settings.search，字段名对齐原型）。 */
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
  if (input.using_rerank && !input.rerank_model) {
    return { valid: false, error: '请选择重排模型', value: input };
  }
  if (input.using_query_optimize && !input.query_optimize_model) {
    return { valid: false, error: '未配置[问题优化]模型', value: input };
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

/** Throws the validated config into the settings.search JSON shape (原型同名字段)。 */
export function serializeSearchConfig(config: SearchConfig): Record<string, unknown> {
  return {
    searchMode: config.search_mode,
    limit: config.limit,
    similarity: config.similarity,
    quoteMax: config.quote_max,
    usingReRank: config.using_rerank,
    embeddingWeight: config.embedding_weight,
    usingQueryOptimize: config.using_query_optimize,
    rerankModel: config.rerank_model,
    rerankCandidateNum: config.rerank_candidate_num,
    rerankWeight: config.rerank_weight,
    queryOptimizeModel: config.query_optimize_model,
    queryOptimizeBg: config.query_optimize_bg,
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
 * Request body for POST /knowledge-bases/{id}/search. Until the retrieval
 * contract carries rerank/query-optimize fields (P13), the new v43 config is
 * mapped onto the existing retrieval fields.
 */
/**
 * 测试检索请求体：只提交 query，让服务端按已保存的 settings.search（搜索方式、条数、最低相关度、
 * 重排、嵌入权重、问题优化）执行默认检索链路；未保存过配置时服务端回落全局 RAG 配置。
 */
export function buildSearchRequestBody(query: string) {
  const normalized = normalizeSearchQuery(query);
  return { query: normalized.query };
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
 * Resolves the effective model names for the info column:
 * index = KB 绑定 > 全局默认；文本/图片理解 = 库内设置 > 全局默认（图片无默认）。
 */
export function resolveModelNames(
  kb: KnowledgeBaseDetailItem,
  models: readonly ModelListItem[],
  bindings: { chat: string | null; embedding: string | null },
): { embedding: string; text: string; image: string } {
  const byId = new Map(models.map((model) => [model.id, model]));
  const kbEmbedding = kb.embedding_model_id ? byId.get(kb.embedding_model_id) : null;
  const globalEmbedding = bindings.embedding ? byId.get(bindings.embedding) : null;
  const kbTextId = settingsModelId(kb.settings, 'dataset_text_model_id');
  const kbImageId = settingsModelId(kb.settings, 'dataset_image_model_id');
  const kbText = kbTextId ? byId.get(kbTextId) : null;
  const globalChat = bindings.chat ? byId.get(bindings.chat) : null;
  return {
    embedding: (kbEmbedding ?? globalEmbedding)?.name ?? '',
    text: (kbText ?? globalChat)?.name ?? '',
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
  bindings: { chat: string | null; embedding: string | null },
): ModelListItem | null {
  const byId = new Map(models.map((model) => [model.id, model]));
  return (
    (kb.embedding_model_id ? byId.get(kb.embedding_model_id) : null) ??
    (bindings.embedding ? byId.get(bindings.embedding) : null) ??
    null
  );
}

export function buildKnowledgeBaseModelPatch(
  kind: 'embedding' | 'text' | 'image',
  modelId: string,
  settings: Record<string, unknown>,
): Record<string, unknown> {
  if (kind === 'embedding') {
    return { embedding_model_id: modelId || null };
  }
  const next = { ...settings };
  const key = kind === 'text' ? 'dataset_text_model_id' : 'dataset_image_model_id';
  if (modelId) {
    next[key] = modelId;
  } else {
    delete next[key];
  }
  return { settings: next };
}

export function chunkLimitFromSettings(
  settings: Record<string, unknown> | null | undefined,
  embeddingModel?: ModelListItem | null,
): number {
  if (embeddingModel !== undefined) {
    return resolveEmbeddingChunkLimit(embeddingModel);
  }
  const raw = settings && typeof settings.chunk_limit === 'number' ? settings.chunk_limit : null;
  return raw && raw > 0 ? raw : DEFAULT_EMBEDDING_CHUNK_LIMIT;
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
  items: ChunkItem[];
  pagination: { page: number; page_size: number; total: number; has_more: boolean };
}

export function parseChunkPage(payload: unknown): ChunkPage {
  if (!payload || typeof payload !== 'object') {
    throw new Error('分块列表响应格式不正确');
  }
  const record = payload as { items?: unknown; pagination?: unknown };
  if (!Array.isArray(record.items)) {
    throw new Error('分块列表响应格式不正确');
  }
  const pagination =
    record.pagination && typeof record.pagination === 'object'
      ? (record.pagination as Record<string, unknown>)
      : {};
  return {
    items: record.items as ChunkItem[],
    pagination: {
      page: typeof pagination.page === 'number' ? pagination.page : 1,
      page_size: typeof pagination.page_size === 'number' ? pagination.page_size : 100,
      total: typeof pagination.total === 'number' ? pagination.total : record.items.length,
      has_more: pagination.has_more === true,
    },
  };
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
export function itemDetailMetaFields(
  doc: DocumentItem & { raw_text?: string | null },
): Array<[string, string]> {
  const fields: Array<[string, string]> = [
    ['集合 ID', doc.id],
    ['数据来源', itemSourceTypeLabel(doc.source)],
    ['数据集名称', doc.name],
    ['来源大小', formatByteSize(doc.size_bytes)],
    ['创建时间', formatDetailDate(doc.created_at)],
    ['更新时间', formatDetailDate(doc.updated_at)],
  ];
  if (typeof doc.raw_text === 'string' && doc.raw_text.length > 0) {
    fields.push(['原文长度', String(doc.raw_text.length)]);
  }
  fields.push(['分块数', String(doc.chunk_count ?? 0)]);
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
