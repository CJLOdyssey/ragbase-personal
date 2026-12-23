/**
 * Pure formatting and parsing helpers for the personal usage dashboard.
 * The dashboard reads only the authenticated user's `/api/v1/usage/summary`
 * response; this module never invents rows or estimates missing usage.
 */

export type UsageWindowKey = '24h' | '7d' | '30d';

export interface UsageWindowOption {
  readonly value: UsageWindowKey;
  readonly label: string;
}

export const USAGE_WINDOW_OPTIONS: readonly UsageWindowOption[] = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
];

export const DEFAULT_USAGE_WINDOW: UsageWindowKey = '30d';

export interface UsageBreakdownItem {
  operation: string;
  model_name: string;
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  last_called_at: string;
}

export interface UsageSummary {
  window: UsageWindowKey;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  estimated_cost: number;
  avg_latency_ms: number;
  error_rate: number;
  breakdown: UsageBreakdownItem[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function nonNegativeInteger(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.trunc(numeric);
}

function nonNegativeNumber(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return numeric;
}

function validWindow(value: unknown, fallback: UsageWindowKey): UsageWindowKey {
  return value === '24h' || value === '7d' || value === '30d' ? value : fallback;
}

function parseBreakdownItem(value: unknown): UsageBreakdownItem | null {
  const raw = asRecord(value);
  const modelName = typeof raw.model_name === 'string' ? raw.model_name.trim() : '';
  const operation = typeof raw.operation === 'string' ? raw.operation.trim() : '';
  const lastCalledAt = typeof raw.last_called_at === 'string' ? raw.last_called_at : '';
  if (!modelName || !operation || Number.isNaN(new Date(lastCalledAt).getTime())) {
    return null;
  }
  return {
    operation,
    model_name: modelName,
    calls: nonNegativeInteger(raw.calls),
    prompt_tokens: nonNegativeInteger(raw.prompt_tokens),
    completion_tokens: nonNegativeInteger(raw.completion_tokens),
    last_called_at: lastCalledAt,
  };
}

/**
 * Defensively parses a usage summary response. Unknown/malformed breakdown
 * rows are dropped instead of being replaced with fabricated entries.
 */
export function parseUsageSummary(value: unknown, requestedWindow: UsageWindowKey): UsageSummary {
  const raw = asRecord(value);
  const breakdownSource = Array.isArray(raw.breakdown) ? raw.breakdown : [];
  const breakdown = breakdownSource
    .map(parseBreakdownItem)
    .filter((item): item is UsageBreakdownItem => item !== null);
  return {
    window: validWindow(raw.window, requestedWindow),
    requests: nonNegativeInteger(raw.requests),
    prompt_tokens: nonNegativeInteger(raw.prompt_tokens),
    completion_tokens: nonNegativeInteger(raw.completion_tokens),
    reasoning_tokens: nonNegativeInteger(raw.reasoning_tokens),
    estimated_cost: nonNegativeNumber(raw.estimated_cost),
    avg_latency_ms: nonNegativeNumber(raw.avg_latency_ms),
    error_rate: nonNegativeNumber(raw.error_rate),
    breakdown,
  };
}

/** Builds the real summary endpoint path for the selected rolling window. */
export function buildUsageSummaryPath(windowKey: UsageWindowKey): string {
  return `/api/v1/usage/summary?window=${windowKey}`;
}

/** Formats integer counters with the same grouped digits as the prototype. */
export function formatUsageNumber(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
  return safe.toLocaleString('zh-CN');
}

/** Formats an ISO timestamp as `YYYY-MM-DD HH:mm` in the viewer's local timezone. */
export function formatUsageTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Maps stored usage operation values to user-facing Chinese labels. */
export function formatUsageOperation(operation: string): string {
  switch (operation) {
    case 'chat':
      return '对话';
    case 'embedding':
      return '向量化';
    case 'connection_test':
      return '连接测试';
    default:
      return operation || '其他';
  }
}

/** Returns the prototype-style detail header count, e.g. `2 组记录 · 2 个模型`. */
export function formatUsageGroupCount(rows: readonly UsageBreakdownItem[]): string {
  const modelCount = new Set(rows.map((row) => row.model_name).filter(Boolean)).size;
  return `${rows.length} 组记录${modelCount > 0 ? ` · ${modelCount} 个模型` : ''}`;
}

/** Total tokens shown in the summary card equals prompt plus completion tokens. */
export function usageTotalTokens(
  summary: Pick<UsageSummary, 'prompt_tokens' | 'completion_tokens'>,
): number {
  return summary.prompt_tokens + summary.completion_tokens;
}
