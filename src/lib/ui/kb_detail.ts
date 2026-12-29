/**
 * Pure UI helpers for the knowledge-base detail page (UI-04). All network
 * calls stay in the page client; deterministic parsing, labels, sorting and
 * request validation live here so they can be unit tested directly.
 */

export type DocumentUiStatus = 'pending' | 'processing' | 'indexed' | 'failed';
export type SearchModeKey = 'keyword' | 'vector' | 'hybrid';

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
  search_mode: SearchModeKey;
  degraded: boolean;
  top_k: number;
  threshold: number;
  hit_count: number;
  latency_ms: number;
  citations: SearchCitation[];
}

export interface SearchConfig {
  search_mode: SearchModeKey;
  top_k: number;
  threshold: number;
}

export const SEARCH_MODE_OPTIONS: ReadonlyArray<{ value: SearchModeKey; label: string }> = [
  { value: 'hybrid', label: '混合检索' },
  { value: 'keyword', label: '全文检索' },
  { value: 'vector', label: '语义检索' },
];

export const DEFAULT_SEARCH_CONFIG: SearchConfig = {
  search_mode: 'hybrid',
  top_k: 5,
  threshold: 0,
};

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

export function searchModeLabel(mode: SearchModeKey): string {
  return SEARCH_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? '混合检索';
}

/** Reads the persisted KB search settings or falls back to prototype defaults. */
export function effectiveSearchConfig(
  settings: Record<string, unknown> | null | undefined,
): SearchConfig {
  const raw = settings && typeof settings.search === 'object' ? settings.search : null;
  if (!raw) return { ...DEFAULT_SEARCH_CONFIG };
  const record = raw as Record<string, unknown>;
  const mode = record.search_mode;
  const searchMode: SearchModeKey =
    mode === 'keyword' || mode === 'vector' || mode === 'hybrid' ? mode : 'hybrid';
  const topK = Number(record.top_k);
  const threshold = Number(record.threshold);
  return {
    search_mode: searchMode,
    top_k: Number.isInteger(topK) && topK >= 1 && topK <= 20 ? topK : 5,
    threshold: Number.isFinite(threshold) && threshold >= 0 && threshold <= 1 ? threshold : 0,
  };
}

/** Validates the editable search configuration before persisting or running. */
export function validateSearchConfig(input: SearchConfig): {
  valid: boolean;
  error: string | null;
  value: SearchConfig;
} {
  if (!['keyword', 'vector', 'hybrid'].includes(input.search_mode)) {
    return { valid: false, error: '请选择有效的搜索方式', value: input };
  }
  const topK = Number(input.top_k);
  if (!Number.isInteger(topK) || topK < 1 || topK > 20) {
    return { valid: false, error: '引用上限必须为 1 到 20 的整数', value: input };
  }
  const threshold = Number(input.threshold);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    return { valid: false, error: '最低相关度必须在 0 到 1 之间', value: input };
  }
  return {
    valid: true,
    error: null,
    value: {
      search_mode: input.search_mode,
      top_k: topK,
      threshold: Math.round(threshold * 100) / 100,
    },
  };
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

export function buildSearchRequestBody(query: string, config: SearchConfig) {
  const normalized = normalizeSearchQuery(query);
  const validated = validateSearchConfig(config);
  return {
    query: normalized.query,
    top_k: validated.value.top_k,
    threshold: validated.value.threshold,
    search_mode: validated.value.search_mode,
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
  const searchMode: SearchModeKey =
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
    return { embedding_model_id: modelId };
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
