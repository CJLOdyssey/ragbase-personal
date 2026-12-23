/**
 * Pure presentation and validation helpers for the long-term memory page.
 * All business limits mirror the documented memory API contract.
 */

export const MEMORY_CONTENT_MAX_LENGTH = 500;

export const MEMORY_QUICK_TEMPLATES = [
  { label: '背景信息', value: '我是产品经理，负责 B 端产品' },
  { label: '回答偏好', value: '回答先给结论，重点用表格呈现' },
  { label: '引用要求', value: '引用资料时标注来源' },
] as const;

export interface MemoryItem {
  id: string;
  content: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export type MemoryContentMode = 'add' | 'edit';

export type MemoryContentValidation =
  { ok: true; content: string } | { ok: false; code: 'empty' | 'too_long'; message: string };

export type MemoryContentError = Extract<MemoryContentValidation, { ok: false }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

/** Parses one API memory payload, dropping malformed rows instead of inventing data. */
export function parseMemoryItem(raw: unknown): MemoryItem | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { id, content, enabled, created_at: createdAt, updated_at: updatedAt } = raw;
  if (typeof id !== 'string' || !id.trim() || typeof content !== 'string') {
    return null;
  }
  const normalizedCreated = normalizeIso(createdAt);
  const normalizedUpdated = normalizeIso(updatedAt);
  if (!normalizedCreated || !normalizedUpdated) {
    return null;
  }
  if (enabled !== undefined && typeof enabled !== 'boolean') {
    return null;
  }
  return {
    id,
    content,
    enabled: enabled !== false,
    created_at: normalizedCreated,
    updated_at: normalizedUpdated,
  };
}

/** Parses a memory list response and keeps it in the API's updated_at/id order. */
export function parseMemoryList(raw: unknown): MemoryItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: MemoryItem[] = [];
  for (const row of raw) {
    const parsed = parseMemoryItem(row);
    if (parsed) {
      items.push(parsed);
    }
  }
  return sortMemories(items);
}

/** Parses the master-switch response, defaulting to enabled like the API contract. */
export function parseMemoryMasterEnabled(raw: unknown): boolean {
  if (!isRecord(raw)) {
    return true;
  }
  return raw.enabled !== false;
}

/** Sorts a copy of the list newest-updated first, matching updated_at DESC, id DESC. */
export function sortMemories(items: readonly MemoryItem[]): MemoryItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const timeDiff = Date.parse(right.item.updated_at) - Date.parse(left.item.updated_at);
      if (timeDiff !== 0) {
        return timeDiff;
      }
      if (left.item.id === right.item.id) {
        return left.index - right.index;
      }
      return left.item.id < right.item.id ? 1 : -1;
    })
    .map(({ item }) => item);
}

/** Replaces one memory and restores the canonical API ordering. */
export function replaceMemoryItem(items: readonly MemoryItem[], updated: MemoryItem): MemoryItem[] {
  return sortMemories(items.map((item) => (item.id === updated.id ? updated : item)));
}

/** Adds or replaces a memory, keeping the canonical ordering without duplicates. */
export function upsertMemoryItem(items: readonly MemoryItem[], created: MemoryItem): MemoryItem[] {
  return sortMemories([created, ...items.filter((item) => item.id !== created.id)]);
}

/** Removes memories by id without mutating the input list. */
export function removeMemoryItems(
  items: readonly MemoryItem[],
  removedIds: ReadonlySet<string>,
): MemoryItem[] {
  return items.filter((item) => !removedIds.has(item.id));
}

/** Counts content characters by Unicode code point, matching backend validation. */
export function countMemoryCharacters(value: string): number {
  return Array.from(value).length;
}

/** Validates trimmed memory content against the 1–500 character business rule. */
export function validateMemoryContent(
  raw: string,
  mode: MemoryContentMode,
): MemoryContentValidation {
  const content = raw.trim();
  if (countMemoryCharacters(content) === 0) {
    return {
      ok: false,
      code: 'empty',
      message: mode === 'add' ? '请输入要记住的内容' : '内容不能为空',
    };
  }
  if (countMemoryCharacters(content) > MEMORY_CONTENT_MAX_LENGTH) {
    return {
      ok: false,
      code: 'too_long',
      message: `单条长期记忆不能超过 ${MEMORY_CONTENT_MAX_LENGTH} 个字符`,
    };
  }
  return { ok: true, content };
}

/** Formats a timestamp using the prototype's relative-time vocabulary. */
export function formatMemoryRelativeTime(iso: string, nowMs: number): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp) || !Number.isFinite(nowMs)) {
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

/** Returns the header pill copy for the current master-switch state. */
export function memorySummaryText(items: readonly MemoryItem[], masterEnabled: boolean): string {
  if (!masterEnabled) {
    return `已暂停 · 共 ${items.length} 条`;
  }
  const enabledCount = items.filter((item) => item.enabled).length;
  return `已启用 ${enabledCount} / 共 ${items.length} 条`;
}

/** Returns the master-switch explanatory copy shown under its title. */
export function memoryMasterDescription(masterEnabled: boolean): string {
  return masterEnabled
    ? '开启后，已启用的记忆会作为背景附加到 AI 对话中；关闭后全部暂停生效，已有记忆仍然保留。'
    : '当前已暂停：新对话不会附加任何记忆；已有记忆仍然保留，可随时重新开启。';
}

/** Returns the toast shown after the master switch updates successfully. */
export function memoryMasterToast(enabled: boolean): string {
  return enabled ? '已开启在对话中参考记忆' : '已在对话中暂停参考记忆';
}
