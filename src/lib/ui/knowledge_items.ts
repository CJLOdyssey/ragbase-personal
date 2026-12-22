/**
 * Pure UI helpers for the global knowledge-items page (UI-06). Request
 * building, response parsing, formatting and filter semantics stay here so
 * the page client has no hidden data transformations.
 */
import type { DocumentItem, DocumentPage } from '@/lib/ui/kb_detail';

export type ItemsViewMode = 'list' | 'grid';
export type ItemsTimeFilter = 'all' | 'today' | '7d' | '30d';
export type ItemsStatusFilter = 'all' | 'indexed' | 'failed' | 'none' | 'pending';
export type ItemsFormatFilter =
  'all' | 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'md' | 'txt' | 'csv' | 'json' | 'html';

export interface ItemsSummary {
  total: number;
  indexed: number;
  processing: number;
  failed: number;
}

export interface ItemsPage extends DocumentPage {
  summary: ItemsSummary;
}

export interface ItemsFilters {
  q: string;
  kbId: string;
  format: ItemsFormatFilter | string;
  status: ItemsStatusFilter | string;
  time: ItemsTimeFilter | string;
  page: number;
}

export const ITEMS_PAGE_SIZE = 20;
export const EMPTY_ITEMS_SUMMARY: ItemsSummary = { total: 0, indexed: 0, processing: 0, failed: 0 };

const IMAGE_FORMATS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

export const ITEMS_FORMAT_OPTIONS: ReadonlyArray<{ value: ItemsFormatFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'pdf', label: 'PDF' },
  { value: 'docx', label: 'Word' },
  { value: 'pptx', label: 'PPT' },
  { value: 'xlsx', label: 'Excel' },
  { value: 'md', label: 'Markdown' },
  { value: 'txt', label: 'TXT' },
  { value: 'csv', label: 'CSV' },
  { value: 'json', label: 'JSON' },
  { value: 'html', label: 'HTML' },
];

export const ITEMS_STATUS_OPTIONS: ReadonlyArray<{ value: ItemsStatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'indexed', label: '已索引' },
  { value: 'failed', label: '失败' },
  { value: 'none', label: '无需索引' },
  { value: 'pending', label: '未索引' },
];

export const ITEMS_TIME_OPTIONS: ReadonlyArray<{ value: ItemsTimeFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'today', label: '今天' },
  { value: '7d', label: '最近 7 天' },
  { value: '30d', label: '最近 30 天' },
];

/** Formats byte counts using binary units with one decimal, matching the prototype `fmtSize`. */
export function formatItemSize(sizeBytes: number): string {
  const value = Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : 0;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${Math.round(value)} B`;
}

export function formatItemFormat(format: string): string {
  const normalized = String(format || '')
    .trim()
    .toLowerCase();
  if (!normalized) return 'TXT';
  if (normalized === 'markdown') return 'MD';
  if (normalized === 'jpeg') return 'JPG';
  return normalized.toUpperCase();
}

export function isImageFormat(format: string, name = ''): boolean {
  const ext = String(format || name.split('.').pop() || '')
    .trim()
    .toLowerCase();
  return IMAGE_FORMATS.has(ext);
}

export function itemDisplayStatus(
  item: Pick<DocumentItem, 'status' | 'chunk_count' | 'format' | 'name'>,
): {
  label: string;
  cls: 'indexed' | 'pending' | 'failed' | 'none';
} {
  if (item.status === 'failed') return { label: '索引失败', cls: 'failed' };
  if (item.status === 'processing') return { label: '处理中', cls: 'pending' };
  if (item.status === 'pending') return { label: '待索引', cls: 'pending' };
  if (item.chunk_count === 0 && isImageFormat(item.format, item.name)) {
    return { label: '无需索引', cls: 'none' };
  }
  return { label: '已索引', cls: 'indexed' };
}

/** Translates UI time range into the server-side `updated_after` lower bound. */
export function timeFilterSince(filter: string, now: Date): Date | null {
  if (filter === 'today') return new Date(now.getTime() - 24 * 60 * 60 * 1000);
  if (filter === '7d') return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  if (filter === '30d') return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  return null;
}

/** Maps UI status filters onto the documented API status token. */
export function apiStatusFilter(filter: string): string | null {
  if (
    filter === 'indexed' ||
    filter === 'failed' ||
    filter === 'processing' ||
    filter === 'pending'
  ) {
    return filter;
  }
  if (filter === 'none') return 'none';
  return null;
}

export function buildDocumentsQuery(
  filters: ItemsFilters,
  now: Date,
): {
  page: number;
  page_size: number;
  q?: string;
  kb_id?: string;
  format?: string;
  status?: string;
  updated_after?: string;
} {
  const query: ReturnType<typeof buildDocumentsQuery> = {
    page: Math.max(1, Math.floor(filters.page) || 1),
    page_size: ITEMS_PAGE_SIZE,
  };
  const q = filters.q.trim();
  if (q) query.q = q;
  if (filters.kbId && filters.kbId !== 'all' && filters.kbId !== 'none') query.kb_id = filters.kbId;
  if (filters.format && filters.format !== 'all') query.format = filters.format;
  const status = apiStatusFilter(filters.status);
  if (status) query.status = status;
  const since = timeFilterSince(filters.time, now);
  if (since) query.updated_after = since.toISOString();
  return query;
}

function asNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** Parses the global document list payload including the optional summary block. */
export function parseItemsPage(payload: unknown): ItemsPage {
  if (!payload || typeof payload !== 'object') throw new Error('资料列表响应格式异常');
  const record = payload as Record<string, unknown>;
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const items = rawItems.filter(
    (item): item is DocumentItem =>
      !!item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string',
  );
  const paginationRecord =
    record.pagination && typeof record.pagination === 'object'
      ? (record.pagination as Record<string, unknown>)
      : {};
  const pagination = {
    page: Math.max(1, asNumber(paginationRecord.page) || 1),
    page_size: Math.max(1, asNumber(paginationRecord.page_size) || ITEMS_PAGE_SIZE),
    total: asNumber(paginationRecord.total),
    has_more: Boolean(paginationRecord.has_more),
  };
  const summaryRecord =
    record.summary && typeof record.summary === 'object'
      ? (record.summary as Record<string, unknown>)
      : null;
  const summary = summaryRecord
    ? {
        total: asNumber(summaryRecord.total),
        indexed: asNumber(summaryRecord.indexed),
        processing: asNumber(summaryRecord.processing),
        failed: asNumber(summaryRecord.failed),
      }
    : { ...EMPTY_ITEMS_SUMMARY };
  return { items, pagination, summary };
}

export function totalPagesFor(pageSize: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 1;
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

/** Legend for the result-count line under the filter bar, matching prototype copy. */
export function itemsResultLabel(visibleCount: number, total: number): string {
  const shown = Number.isFinite(visibleCount) ? visibleCount : 0;
  const all = Number.isFinite(total) ? total : shown;
  return `共 ${all > shown ? all : shown} 份资料`;
}

/** Returns the best import target knowledge base: first active KB (or fallback empty). */
export function pickDefaultKnowledgeBase<T extends { id: string; name?: string }>(
  kbs: readonly T[],
): T | null {
  return kbs.length > 0 ? (kbs[0] ?? null) : null;
}

/** Normalizes comma/newline separated tag input into the backend tag array. */
export function parseTagInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,，\n]/)) {
    const tag = part.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
  }
  return result;
}

/** Validates tag input before calling PATCH (1–20 unique tags, each ≤50 chars). */
export function validateTagInput(
  raw: string,
): { ok: true; tags: string[] } | { ok: false; message: string } {
  const tags = parseTagInput(raw);
  if (tags.length > 20) return { ok: false, message: '标签数量不能超过 20 个' };
  if (tags.some((tag) => Array.from(tag).length > 50)) {
    return { ok: false, message: '单个标签不能超过 50 个字符' };
  }
  return { ok: true, tags };
}

/** Filters the active selection down to the currently loaded page for bulk safety. */
export function pruneSelection(
  selected: ReadonlySet<string>,
  visibleIds: readonly string[],
): string[] {
  const visible = new Set(visibleIds);
  return [...selected].filter((id) => visible.has(id));
}

export interface ItemFileVisual {
  icon: 'file-image' | 'file-spreadsheet' | 'presentation' | 'file-text';
  cls: 'image' | 'sheet' | 'ppt' | 'md' | 'txt' | 'pdf' | 'docx' | 'generic';
  iconClass: string;
  fmt: string;
}

/** Maps a document format/name to the prototype's file icon, color class and badge text. */
export function itemFileVisual(format: string, name: string): ItemFileVisual {
  const f = String(format || name.split('.').pop() || '')
    .trim()
    .toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(f)) {
    return { icon: 'file-image', cls: 'image', iconClass: 'fmt-purple', fmt: f.toUpperCase() };
  }
  if (['xls', 'xlsx', 'csv'].includes(f)) {
    return { icon: 'file-spreadsheet', cls: 'sheet', iconClass: '', fmt: f.toUpperCase() };
  }
  if (['ppt', 'pptx'].includes(f)) {
    return { icon: 'presentation', cls: 'ppt', iconClass: '', fmt: f.toUpperCase() };
  }
  if (f === 'md' || f === 'markdown') {
    return { icon: 'file-text', cls: 'md', iconClass: 'fmt-green', fmt: 'MD' };
  }
  if (f === 'txt') return { icon: 'file-text', cls: 'txt', iconClass: '', fmt: 'TXT' };
  if (f === 'pdf') return { icon: 'file-text', cls: 'pdf', iconClass: 'fmt-red', fmt: 'PDF' };
  if (f === 'doc' || f === 'docx') {
    return { icon: 'file-text', cls: 'docx', iconClass: 'fmt-blue', fmt: f.toUpperCase() };
  }
  return { icon: 'file-text', cls: 'generic', iconClass: '', fmt: f ? f.toUpperCase() : 'FILE' };
}
