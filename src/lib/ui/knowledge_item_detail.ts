/**
 * Pure UI helpers for the knowledge-item detail (UI-07) and reindex (UI-07A)
 * pages. Response parsing, status labels, metadata fields and the local preview
 * splitter mirror the documented prototype and backend chunking rules.
 */
import { formatDetailDate, type DocumentItem } from '@/lib/ui/kb_detail';
import { formatItemSize } from '@/lib/ui/knowledge_items';

export interface DocumentDetail extends DocumentItem {
  parse_config: Record<string, unknown>;
  raw_text_length: number;
  raw_text: string | null;
}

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

export interface ImportJobLite {
  id: string;
  document_id: string | null;
  status: string;
  stage: string;
  progress: number;
  error_code: string | null;
  error_message: string | null;
}

export interface ChunkStatusInfo {
  label: string;
  cls: 'indexed' | 'indexing' | 'error' | 'disabled';
}

export interface DocumentStatusInfo {
  label: string;
  cls: 'ready' | 'waiting' | 'error';
}

export interface ReindexParams {
  chunk_size: number;
  chunk_overlap: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/** Parses the GET /documents/{id} detail response, rejecting malformed core fields. */
export function parseDocumentDetail(payload: unknown): DocumentDetail {
  const record = asRecord(payload);
  if (!record || typeof record.id !== 'string' || typeof record.name !== 'string') {
    throw new Error('资料详情响应格式不正确');
  }
  const status = record.status;
  const normalizedStatus =
    status === 'pending' || status === 'processing' || status === 'indexed' || status === 'failed'
      ? status
      : 'pending';
  const source = record.source;
  const normalizedSource =
    source === 'upload' || source === 'url' || source === 'custom_text' ? source : 'upload';
  const parseConfig = asRecord(record.parse_config) ?? {};
  return {
    id: record.id,
    kb_id: asString(record.kb_id),
    collection_id: typeof record.collection_id === 'string' ? record.collection_id : null,
    name: record.name,
    doc_type:
      record.doc_type === 'website' || record.doc_type === 'image' || record.doc_type === 'virtual'
        ? record.doc_type
        : 'document',
    format: asString(record.format, 'txt'),
    mime_type: typeof record.mime_type === 'string' ? record.mime_type : null,
    size_bytes: typeof record.size_bytes === 'number' ? record.size_bytes : 0,
    source: normalizedSource,
    source_ref: typeof record.source_ref === 'string' ? record.source_ref : null,
    tags: asStringArray(record.tags),
    status: normalizedStatus,
    error_code: typeof record.error_code === 'string' ? record.error_code : null,
    error_message: typeof record.error_message === 'string' ? record.error_message : null,
    chunk_count: typeof record.chunk_count === 'number' ? record.chunk_count : 0,
    is_disabled: record.is_disabled === true,
    parse_config: parseConfig,
    raw_text_length:
      typeof record.raw_text_length === 'number' && record.raw_text_length >= 0
        ? record.raw_text_length
        : 0,
    raw_text: typeof record.raw_text === 'string' ? record.raw_text : null,
    created_at: asString(record.created_at),
    updated_at: asString(record.updated_at),
    deleted_at: typeof record.deleted_at === 'string' ? record.deleted_at : null,
  };
}

/** Parses the GET /documents/{id}/chunks response. */
export function parseChunkPage(payload: unknown): ChunkPage {
  const record = asRecord(payload);
  if (!record || !Array.isArray(record.items)) {
    throw new Error('分块列表响应格式不正确');
  }
  const items: ChunkItem[] = [];
  for (const entry of record.items) {
    const row = asRecord(entry);
    if (!row || typeof row.id !== 'string' || typeof row.text !== 'string') continue;
    const indexStatus = row.index_status;
    items.push({
      id: row.id,
      document_id: asString(row.document_id),
      chunk_index: typeof row.chunk_index === 'number' ? row.chunk_index : 0,
      text: row.text,
      enabled: row.enabled !== false,
      tags: asStringArray(row.tags),
      metadata: asRecord(row.metadata) ?? {},
      index_status:
        indexStatus === 'pending' ||
        indexStatus === 'stale' ||
        indexStatus === 'failed' ||
        indexStatus === 'indexed'
          ? indexStatus
          : 'indexed',
    });
  }
  const pagination = asRecord(record.pagination) ?? {};
  return {
    items,
    pagination: {
      page: typeof pagination.page === 'number' ? pagination.page : 1,
      page_size: typeof pagination.page_size === 'number' ? pagination.page_size : 20,
      total: typeof pagination.total === 'number' ? pagination.total : items.length,
      has_more: pagination.has_more === true,
    },
  };
}

/** Parses the GET /import-jobs/{id} response used for real reindex progress. */
export function parseImportJob(payload: unknown): ImportJobLite {
  const record = asRecord(payload);
  if (!record || typeof record.id !== 'string') {
    throw new Error('任务详情响应格式不正确');
  }
  return {
    id: record.id,
    document_id: typeof record.document_id === 'string' ? record.document_id : null,
    status: asString(record.status, 'pending'),
    stage: asString(record.stage, 'queued'),
    progress: typeof record.progress === 'number' ? record.progress : 0,
    error_code: typeof record.error_code === 'string' ? record.error_code : null,
    error_message: typeof record.error_message === 'string' ? record.error_message : null,
  };
}

export function documentStatusInfo(status: DocumentItem['status']): DocumentStatusInfo {
  if (status === 'failed') return { label: '训练异常', cls: 'error' };
  if (status === 'pending') return { label: '排队中', cls: 'waiting' };
  if (status === 'processing') return { label: '索引中', cls: 'waiting' };
  return { label: '已就绪', cls: 'ready' };
}

export function chunkStatusInfo(
  chunk: Pick<ChunkItem, 'enabled' | 'index_status'>,
): ChunkStatusInfo {
  if (!chunk.enabled) return { label: '已禁用', cls: 'disabled' };
  if (chunk.index_status === 'failed') return { label: '索引失败', cls: 'error' };
  if (chunk.index_status === 'stale') return { label: '索引待重建', cls: 'indexing' };
  if (chunk.index_status === 'pending') return { label: '索引中', cls: 'indexing' };
  return { label: '已索引', cls: 'indexed' };
}

export function documentSourceLabel(source: DocumentItem['source']): string {
  if (source === 'url') return '链接';
  if (source === 'custom_text') return '空白资料';
  return '文件';
}

export function countChunkChars(text: string): number {
  return Array.from(text.replace(/\s+/g, '')).length;
}

/** Short chunk identifier shown in the prototype card chip. */
export function shortChunkId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

/** Builds metadata rows in the prototype order and only from real document fields. */
export function buildDocumentMetaFields(
  doc: DocumentDetail,
): Array<{ label: string; value: string }> {
  const cfg = doc.parse_config;
  const yn = (value: boolean): string => (value ? 'Yes' : 'No');
  const isImage =
    doc.format === 'png' ||
    doc.format === 'jpg' ||
    doc.format === 'jpeg' ||
    doc.format === 'webp' ||
    doc.format === 'gif';
  const noPdf =
    isImage || doc.source === 'custom_text' || doc.source === 'url' || doc.doc_type === 'virtual';
  const isPdf = doc.format === 'pdf' || /\.pdf$/i.test(doc.name);
  const fields: Array<{ label: string; value: string }> = [
    { label: '集合ID', value: doc.id },
    { label: '数据来源', value: documentSourceLabel(doc.source) },
    { label: '数据集名称', value: doc.name },
    { label: '来源大小', value: formatItemSize(doc.size_bytes) },
    { label: '创建时间', value: formatDetailDate(doc.created_at) },
    { label: '更新时间', value: formatDetailDate(doc.updated_at) },
  ];
  if (!noPdf) {
    const pdfEnhance = cfg.pdf_enhance !== undefined ? Boolean(cfg.pdf_enhance) : isPdf;
    fields.push({ label: 'PDF增强解析', value: yn(pdfEnhance) });
  }
  if (doc.raw_text_length > 0 && !isImage) {
    fields.push({ label: '原文长度', value: String(doc.raw_text_length) });
  }
  if (isImage) {
    fields.push({ label: '图片索引', value: 'Yes' });
  } else {
    fields.push({
      label: '处理模式',
      value: cfg.processing_mode === 'qa' ? '问答对提取' : '分块存储',
    });
    fields.push({ label: '将标题加入索引', value: yn(Boolean(cfg.include_title)) });
    fields.push({ label: '图片索引', value: yn(Boolean(cfg.index_images)) });
    fields.push({ label: '自动生成补充索引', value: yn(Boolean(cfg.auto_indexes)) });
    fields.push({
      label: '分块大小',
      value: String(Number(cfg.chunk_size) > 0 ? Number(cfg.chunk_size) : 1000),
    });
    fields.push({
      label: '索引大小',
      value: String(Number(cfg.index_size) > 0 ? Number(cfg.index_size) : 512),
    });
  }
  if (typeof cfg.web_selector === 'string' && cfg.web_selector.trim()) {
    fields.push({ label: '网站选择器', value: cfg.web_selector });
  }
  return fields;
}

export const DEFAULT_REINDEX_CHUNK_SIZE = 1000;
export const DEFAULT_REINDEX_CHUNK_OVERLAP = 64;
export const MIN_REINDEX_CHUNK_SIZE = 200;
export const MAX_REINDEX_CHUNK_SIZE = 4000;
export const MAX_REINDEX_CHUNK_OVERLAP = 400;

/** System defaults used by the "默认" reindex option; aligns with backend defaults. */
export function systemDefaultReindexParams(): ReindexParams {
  return {
    chunk_size: DEFAULT_REINDEX_CHUNK_SIZE,
    chunk_overlap: DEFAULT_REINDEX_CHUNK_OVERLAP,
  };
}

/** Reads valid reindex parameters from the document parse config. */
export function initialReindexParams(doc: Pick<DocumentDetail, 'parse_config'>): ReindexParams {
  const rawSize = Number(doc.parse_config.chunk_size);
  const rawOverlap = Number(doc.parse_config.chunk_overlap);
  const chunkSize =
    Number.isInteger(rawSize) &&
    rawSize >= MIN_REINDEX_CHUNK_SIZE &&
    rawSize <= MAX_REINDEX_CHUNK_SIZE
      ? rawSize
      : DEFAULT_REINDEX_CHUNK_SIZE;
  const maxOverlap = Math.min(MAX_REINDEX_CHUNK_OVERLAP, Math.max(0, chunkSize - 1));
  const chunkOverlap =
    Number.isInteger(rawOverlap) && rawOverlap >= 0 && rawOverlap <= maxOverlap
      ? rawOverlap
      : Math.min(DEFAULT_REINDEX_CHUNK_OVERLAP, maxOverlap);
  return { chunk_size: chunkSize, chunk_overlap: chunkOverlap };
}

/** Validates user-entered reindex parameters against backend bounds. */
export function validateReindexParams(input: ReindexParams): string | null {
  const { chunk_size: size, chunk_overlap: overlap } = input;
  if (!Number.isInteger(size) || size < MIN_REINDEX_CHUNK_SIZE || size > MAX_REINDEX_CHUNK_SIZE) {
    return `分块大小必须为 ${MIN_REINDEX_CHUNK_SIZE}–${MAX_REINDEX_CHUNK_SIZE} 的整数`;
  }
  if (!Number.isInteger(overlap) || overlap < 0 || overlap > MAX_REINDEX_CHUNK_OVERLAP) {
    return `分块重叠必须为 0–${MAX_REINDEX_CHUNK_OVERLAP} 的整数`;
  }
  if (overlap >= size) {
    return '分块重叠必须小于分块大小';
  }
  return null;
}

/** Source text for preview: saved custom text first, otherwise saved chunks. */
export function previewSourceText(
  doc: Pick<DocumentDetail, 'raw_text'>,
  chunks: ChunkItem[],
): {
  text: string;
  source: 'raw_text' | 'chunks' | 'none';
} {
  if (doc.raw_text && doc.raw_text.trim()) {
    return { text: doc.raw_text, source: 'raw_text' };
  }
  const joined = chunks
    .map((chunk) => chunk.text.trim())
    .filter(Boolean)
    .join('\n\n');
  if (joined) {
    return { text: joined, source: 'chunks' };
  }
  return { text: '', source: 'none' };
}

function adjustEndForSurrogate(text: string, end: number): number {
  if (end > 0 && end < text.length) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) return end + 1;
  }
  return end;
}

function adjustStartForSurrogate(text: string, start: number): number {
  if (start > 0 && start < text.length) {
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) return start - 1;
  }
  return start;
}

function tailForOverlap(text: string, maxLength: number): string {
  if (maxLength <= 0 || text.length === 0) return '';
  if (text.length <= maxLength) return text;
  const start = adjustStartForSurrogate(text, text.length - maxLength);
  return text.slice(start);
}

/**
 * Client-side preview mirroring backend `chunkDocument` for a single text
 * block. Used only for preview; the real reindex job always re-parses source.
 */
export function previewReindexChunks(rawText: string, params: ReindexParams): string[] {
  if (!rawText.trim()) return [];
  const chunkSize = params.chunk_size;
  const chunkOverlap = params.chunk_overlap;
  const chunks: string[] = [];
  const emit = (raw: string): string => {
    const text = raw.trim();
    if (!text) return '';
    const stored =
      text.length > chunkSize ? text.slice(0, adjustEndForSurrogate(text, chunkSize)).trim() : text;
    chunks.push(stored);
    return stored;
  };
  const paragraphs = rawText
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  let current = '';
  let overlapSeed = '';
  const flush = () => {
    if (!current.trim()) {
      current = '';
      return;
    }
    const emitted = emit(current);
    overlapSeed = tailForOverlap(emitted, chunkOverlap);
    current = '';
  };
  const startParagraph = (paragraph: string) => {
    if (overlapSeed && chunkOverlap > 0) {
      const maxPrefixLength = chunkSize - paragraph.length - 2;
      if (maxPrefixLength >= 1) {
        const prefixTail = tailForOverlap(overlapSeed, Math.min(chunkOverlap, maxPrefixLength));
        if (prefixTail.length <= maxPrefixLength) {
          current = `${prefixTail}\n\n${paragraph}`;
          overlapSeed = '';
          return;
        }
      }
    }
    overlapSeed = '';
    current = paragraph;
  };
  for (const paragraph of paragraphs) {
    if (paragraph.length > chunkSize) {
      flush();
      let start = 0;
      let lastEmitted = '';
      while (start < paragraph.length) {
        let end = Math.min(start + chunkSize, paragraph.length);
        end = adjustEndForSurrogate(paragraph, end);
        const emitted = emit(paragraph.slice(start, end));
        if (emitted) lastEmitted = emitted;
        if (end >= paragraph.length) break;
        let nextStart = end - chunkOverlap;
        nextStart = adjustStartForSurrogate(paragraph, nextStart);
        if (nextStart <= start) nextStart = end;
        start = nextStart;
      }
      overlapSeed = tailForOverlap(lastEmitted, chunkOverlap);
      continue;
    }
    if (!current) {
      startParagraph(paragraph);
      continue;
    }
    if (current.length + 2 + paragraph.length <= chunkSize) {
      current = `${current}\n\n${paragraph}`;
      continue;
    }
    flush();
    startParagraph(paragraph);
  }
  flush();
  return chunks;
}

export function buildReindexRequestHashPart(params: ReindexParams): string {
  return `${params.chunk_size}:${params.chunk_overlap}`;
}
