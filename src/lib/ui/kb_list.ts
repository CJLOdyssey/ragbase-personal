/**
 * Pure UI helpers for the knowledge-base list page. Network calls and
 * persistence stay in the page client; these functions cover deterministic
 * validation, sorting, labels and selection rules.
 */

import { MAX_KB_DESCRIPTION_LENGTH, MAX_KB_NAME_LENGTH } from '@/lib/shared/kb_limits';

export interface KnowledgeBaseListItem {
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

export interface KnowledgeBasePageResponse {
  items: KnowledgeBaseListItem[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    has_more: boolean;
  };
}

export type KnowledgeBaseSortKey =
  'updated_desc' | 'created_desc' | 'created_asc' | 'name_asc' | 'name_desc';

export const KNOWLEDGE_BASE_SORT_OPTIONS: ReadonlyArray<{
  value: KnowledgeBaseSortKey;
  label: string;
}> = [
  { value: 'updated_desc', label: '最近修改' },
  { value: 'created_desc', label: '最近创建' },
  { value: 'created_asc', label: '最早创建' },
  { value: 'name_asc', label: '名称升序' },
  { value: 'name_desc', label: '名称降序' },
];

export function knowledgeBaseSortLabel(sortKey: KnowledgeBaseSortKey): string {
  return (
    KNOWLEDGE_BASE_SORT_OPTIONS.find((option) => option.value === sortKey)?.label ?? '最近修改'
  );
}

/** Formats an ISO timestamp using the prototype's Chinese relative-time labels. */
export function formatKnowledgeBaseRelativeTime(iso: string, nowMs: number): string {
  const timestamp = new Date(iso).getTime();
  if (!Number.isFinite(timestamp)) {
    return '—';
  }
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const diff = nowMs - timestamp;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 2 * day) return '昨天';
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  if (diff < 30 * day) return `${Math.floor(diff / (7 * day))} 周前`;
  if (diff < 365 * day) return `${Math.floor(diff / (30 * day))} 个月前`;
  return `${Math.floor(diff / (365 * day))} 年前`;
}

function timestampValue(iso: string): number {
  const value = new Date(iso).getTime();
  return Number.isFinite(value) ? value : 0;
}

/** Returns a sorted copy; comparisons are stable with an id tie-breaker. */
export function sortKnowledgeBases(
  items: readonly KnowledgeBaseListItem[],
  sortKey: KnowledgeBaseSortKey,
): KnowledgeBaseListItem[] {
  return [...items].sort((left, right) => {
    let result = 0;
    if (sortKey === 'name_asc') {
      result = left.name.localeCompare(right.name, 'zh-CN');
    } else if (sortKey === 'name_desc') {
      result = right.name.localeCompare(left.name, 'zh-CN');
    } else if (sortKey === 'created_asc') {
      result = timestampValue(left.created_at) - timestampValue(right.created_at);
    } else if (sortKey === 'created_desc') {
      result = timestampValue(right.created_at) - timestampValue(left.created_at);
    } else {
      result = timestampValue(right.updated_at) - timestampValue(left.updated_at);
    }
    if (result !== 0) return result;
    return left.id.localeCompare(right.id);
  });
}

export interface KnowledgeBaseFormValues {
  name: string;
  description: string;
}

export interface KnowledgeBaseFormValidation {
  valid: boolean;
  name: string;
  description: string;
  errors: {
    name?: string;
    description?: string;
  };
}

/** Mirrors POST/PATCH knowledge-base validation before a request is sent. */
export function validateKnowledgeBaseForm(
  input: KnowledgeBaseFormValues,
): KnowledgeBaseFormValidation {
  const name = input.name.trim();
  const description = input.description.trim();
  const errors: KnowledgeBaseFormValidation['errors'] = {};
  if (!name) {
    errors.name = '请输入知识库名称';
  } else if (name.length > MAX_KB_NAME_LENGTH) {
    errors.name = `名称不能超过 ${MAX_KB_NAME_LENGTH} 个字符`;
  }
  if (description.length > MAX_KB_DESCRIPTION_LENGTH) {
    errors.description = `介绍不能超过 ${MAX_KB_DESCRIPTION_LENGTH} 个字符`;
  }
  return {
    valid: Object.keys(errors).length === 0,
    name,
    description,
    errors,
  };
}

/** Knowledge-base create/edit requires an enabled embedding model; never allow an empty value. */
export function kbEmbeddingModelError(
  indexModelId: string,
  hasEmbeddingModels: boolean,
): string | null {
  if (!hasEmbeddingModels) {
    return '暂无可用的嵌入模型，请先前往「模型服务」配置索引模型';
  }
  if (!indexModelId.trim()) {
    return '请选择索引模型';
  }
  return null;
}

/** Adds/removes one visible id while preserving the existing selection order. */
export function toggleKnowledgeBaseSelection(selectedIds: readonly string[], id: string): string[] {
  return selectedIds.includes(id)
    ? selectedIds.filter((item) => item !== id)
    : [...selectedIds, id];
}

/** Keeps only ids still present in the current visible result set. */
export function pruneKnowledgeBaseSelection(
  selectedIds: readonly string[],
  visibleIds: readonly string[],
): string[] {
  const visible = new Set(visibleIds);
  return selectedIds.filter((id) => visible.has(id));
}

/** Requires the exact knowledge-base name before destructive confirmation unlocks. */
export function canConfirmKnowledgeBaseDelete(typedName: string, kbName: string): boolean {
  return typedName.trim() === kbName.trim() && kbName.trim().length > 0;
}

/** Parses a list API response defensively so malformed payloads surface an error. */
export function parseKnowledgeBasePage(payload: unknown): KnowledgeBasePageResponse {
  if (!payload || typeof payload !== 'object') {
    throw new Error('知识库列表响应格式不正确');
  }
  const record = payload as { items?: unknown; pagination?: unknown };
  if (!Array.isArray(record.items)) {
    throw new Error('知识库列表响应格式不正确');
  }
  const paginationRecord =
    record.pagination && typeof record.pagination === 'object'
      ? (record.pagination as Record<string, unknown>)
      : {};
  return {
    items: record.items as KnowledgeBaseListItem[],
    pagination: {
      page: typeof paginationRecord.page === 'number' ? paginationRecord.page : 1,
      page_size: typeof paginationRecord.page_size === 'number' ? paginationRecord.page_size : 20,
      total:
        typeof paginationRecord.total === 'number' ? paginationRecord.total : record.items.length,
      has_more: paginationRecord.has_more === true,
    },
  };
}
