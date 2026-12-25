export type UsageReportRange = '30d' | '90d' | '1y';
export type UsageMetric = 'tokens' | 'requests' | 'cost';
export type UsageDimension = 'model' | 'provider' | 'operation';
export type UsageGranularity = 'total' | 'day' | 'week' | 'month';
export type UsageChartType = 'bar' | 'line' | 'pie';

export const USAGE_RANGE_OPTIONS: readonly {
  value: UsageReportRange;
  label: string;
  days: number;
}[] = [
  { value: '30d', label: '最近 30 天', days: 30 },
  { value: '90d', label: '最近 90 天', days: 90 },
  { value: '1y', label: '最近一年', days: 365 },
];

export const DEFAULT_USAGE_RANGE: UsageReportRange = '30d';

/** 热力图展示最近一年，与 Cherry Studio 一致。 */
export const HEATMAP_DAYS = 365;

export const USAGE_DIMENSION_OPTIONS: readonly { value: UsageDimension; label: string }[] = [
  { value: 'model', label: '模型' },
  { value: 'provider', label: '服务商' },
  { value: 'operation', label: '调用类型' },
];

export const USAGE_METRIC_OPTIONS: readonly { value: UsageMetric; label: string }[] = [
  { value: 'tokens', label: 'Token' },
  { value: 'requests', label: '请求数' },
  { value: 'cost', label: '成本' },
];

export const USAGE_GRANULARITY_OPTIONS: readonly { value: UsageGranularity; label: string }[] = [
  { value: 'total', label: '总计' },
  { value: 'day', label: '按天' },
  { value: 'week', label: '按周' },
  { value: 'month', label: '按月' },
];

export interface UsageDailyRow {
  date: string;
  requests: number;
  tokens: number;
  cost: number;
}

export interface UsageSeriesRow extends UsageDailyRow {
  model: string;
  provider: string;
  operation: string;
}

export interface UsageRequestRow {
  id: string;
  created_at: string;
  model: string;
  provider: string;
  operation: string;
  status: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number | null;
  cost: number;
  latency_ms: number | null;
}

export interface UsageTotals {
  requests: number;
  failed_requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  cached_tokens: number;
  cache_reported: boolean;
  cache_hit_rate: number;
  total_tokens: number;
  estimated_cost: number;
  avg_latency_ms: number;
  active_days: number;
  max_streak: number;
  peak_day: { date: string; tokens: number } | null;
  top_model: { model: string; tokens: number } | null;
  daily_avg_tokens: number;
  daily_avg_requests: number;
}

export interface UsageReport {
  range: UsageReportRange;
  since: string;
  until: string;
  day_count: number;
  totals: UsageTotals;
  daily: UsageDailyRow[];
  /** 最近一年的逐日用量，供热力图使用（不随统计区间变化）。 */
  heatmap: UsageDailyRow[];
  series: UsageSeriesRow[];
  requests: UsageRequestRow[];
  /** 窗口内出现但没有单价的模型：成本 0 必须能区分“免费”与“未配置”。 */
  unpriced_models: Array<{ id: string; name: string }>;
  /** 因未配置单价而成本记为 0 的请求数。 */
  unpriced_requests: number;
}

function num(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function objectOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Parses `/api/v1/usage/report` into a typed, non-negative report. */
export function parseUsageReport(payload: unknown, range: UsageReportRange): UsageReport {
  const root = objectOf(payload);
  const totalsRaw = objectOf(root.totals);
  const peakRaw = objectOf(totalsRaw.peak_day);
  const topRaw = objectOf(totalsRaw.top_model);
  const dailyRaw = Array.isArray(root.daily) ? root.daily : [];
  const heatmapRaw = Array.isArray(root.heatmap) ? root.heatmap : dailyRaw;
  const seriesRaw = Array.isArray(root.series) ? root.series : [];
  const requestsRaw = Array.isArray(root.requests) ? root.requests : [];

  const daily: UsageDailyRow[] = dailyRaw.map((item) => {
    const row = objectOf(item);
    return {
      date: str(row.date),
      requests: num(row.requests),
      tokens: num(row.tokens),
      cost: num(row.cost),
    };
  });

  const series: UsageSeriesRow[] = seriesRaw.map((item) => {
    const row = objectOf(item);
    return {
      date: str(row.date),
      model: str(row.model, '未命名模型'),
      provider: str(row.provider),
      operation: str(row.operation),
      requests: num(row.requests),
      tokens: num(row.tokens),
      cost: num(row.cost),
    };
  });

  const requests: UsageRequestRow[] = requestsRaw.map((item) => {
    const row = objectOf(item);
    const latency = row.latency_ms;
    return {
      id: str(row.id),
      created_at: str(row.created_at),
      model: str(row.model, '未命名模型'),
      provider: str(row.provider),
      operation: str(row.operation),
      status: str(row.status, 'success'),
      prompt_tokens: num(row.prompt_tokens),
      completion_tokens: num(row.completion_tokens),
      total_tokens: num(row.total_tokens),
      cached_tokens:
        row.cached_tokens === null || row.cached_tokens === undefined
          ? null
          : num(row.cached_tokens),
      cost: num(row.cost),
      latency_ms: latency === null || latency === undefined ? null : Math.round(num(latency)),
    };
  });

  const heatmap: UsageDailyRow[] = heatmapRaw.map((item) => {
    const row = objectOf(item);
    return {
      date: str(row.date),
      requests: num(row.requests),
      tokens: num(row.tokens),
      cost: num(row.cost),
    };
  });

  return {
    range: (str(root.range, range) as UsageReportRange) ?? range,
    since: str(root.since),
    until: str(root.until),
    day_count: num(root.day_count) || 30,
    totals: {
      requests: num(totalsRaw.requests),
      failed_requests: num(totalsRaw.failed_requests),
      prompt_tokens: num(totalsRaw.prompt_tokens),
      completion_tokens: num(totalsRaw.completion_tokens),
      reasoning_tokens: num(totalsRaw.reasoning_tokens),
      cached_tokens: num(totalsRaw.cached_tokens),
      cache_reported: totalsRaw.cache_reported === true,
      cache_hit_rate: num(totalsRaw.cache_hit_rate),
      total_tokens: num(totalsRaw.total_tokens),
      estimated_cost: num(totalsRaw.estimated_cost),
      avg_latency_ms: num(totalsRaw.avg_latency_ms),
      active_days: num(totalsRaw.active_days),
      max_streak: num(totalsRaw.max_streak),
      peak_day: peakRaw.date ? { date: str(peakRaw.date), tokens: num(peakRaw.tokens) } : null,
      top_model: topRaw.model ? { model: str(topRaw.model), tokens: num(topRaw.tokens) } : null,
      daily_avg_tokens: num(totalsRaw.daily_avg_tokens),
      daily_avg_requests: num(totalsRaw.daily_avg_requests),
    },
    daily: daily.filter((row) => row.date !== ''),
    heatmap: heatmap.filter((row) => row.date !== ''),
    series: series.filter((row) => row.date !== ''),
    requests,
    unpriced_models: Array.isArray(root.unpriced_models)
      ? root.unpriced_models.flatMap((item) => {
          if (typeof item === 'string') {
            return [{ id: '', name: item }];
          }
          const row = objectOf(item);
          const name = str(row.name);
          return name ? [{ id: str(row.id), name }] : [];
        })
      : [],
    unpriced_requests: num(root.unpriced_requests),
  };
}

/** Compact token count in the style Cherry Studio uses (万 / 亿). */
export function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(2).replace(/\.?0+$/, '')}亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
  return Math.round(value).toLocaleString('zh-CN');
}

export function formatCount(value: number): string {
  return Number.isFinite(value) ? Math.round(value).toLocaleString('zh-CN') : '0';
}

export function formatCost(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '¥0';
  if (value < 0.01) return `¥${value.toFixed(4)}`;
  return `¥${value.toFixed(2)}`;
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%';
  return `${(ratio * 100).toFixed(1).replace(/\.0$/, '')}%`;
}

const OPERATION_LABELS: Record<string, string> = {
  chat: '对话',
  embedding: '向量',
  connection_test: '连接测试',
};

export function formatOperation(operation: string): string {
  return OPERATION_LABELS[operation] ?? operation;
}

/** `2026-08-03` → `8月3日`; handles empty values without throwing. */
export function formatDayLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  return `${Number(match[2])}月${Number(match[3])}日`;
}

export function formatDateTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  const date = new Date(parsed);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function dateToUtcMs(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

function msToDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function addDaysLocal(date: string, delta: number): string {
  const anchor = Date.parse(`${date}T12:00:00Z`);
  if (!Number.isFinite(anchor)) return date;
  return msToDate(anchor + delta * 86_400_000);
}

/** 点击热力图上的某天时，若该天不在当前区间内，返回应切换到的更宽区间。 */
export function rangeCoveringDate(
  date: string,
  current: UsageReportRange,
  today: string,
): UsageReportRange | null {
  const diff = Math.round(
    (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000,
  );
  if (!Number.isFinite(diff) || diff < 0) return null;
  const days = diff + 1;
  if (days <= RANGE_DAYS_OF[current]) return null;
  if (days <= 90) return '90d';
  if (days <= 365) return '1y';
  return null;
}

const RANGE_DAYS_OF: Record<UsageReportRange, number> = { '30d': 30, '90d': 90, '1y': 365 };

/** Index of the weekday with Monday = 0, matching the heatmap's row order. */
function weekdayIndex(date: string): number {
  const day = new Date(dateToUtcMs(date)).getUTCDay();
  return (day + 6) % 7;
}

export interface HeatmapColumn {
  monthLabel: string | null;
  cells: { date: string; value: number }[];
}

/** Builds Monday-first week columns covering the report window. */
export function buildHeatmap(
  report: UsageReport,
  metric: 'tokens' | 'cost',
): { columns: HeatmapColumn[]; max: number; start: string; end: string } {
  const byDate = new Map(
    (report.heatmap.length > 0 ? report.heatmap : report.daily).map((row) => [row.date, row]),
  );
  const end = report.until ? report.until.slice(0, 10) : msToDate(Date.now());
  const start = addDaysLocal(end, -(HEATMAP_DAYS - 1));
  const startMs = dateToUtcMs(start);
  const endMs = dateToUtcMs(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return { columns: [], max: 0, start, end };
  }
  const alignedStart = startMs - weekdayIndex(start) * 86_400_000;
  const columns: HeatmapColumn[] = [];
  let max = 0;
  let lastMonth = '';
  for (let cursor = alignedStart; cursor <= endMs; cursor += 7 * 86_400_000) {
    const cells: { date: string; value: number }[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const dateMs = cursor + offset * 86_400_000;
      const date = msToDate(dateMs);
      if (dateMs < startMs || dateMs > endMs) {
        cells.push({ date: '', value: 0 });
        continue;
      }
      const row = byDate.get(date);
      const value = row ? (metric === 'tokens' ? row.tokens : row.cost) : 0;
      max = Math.max(max, value);
      cells.push({ date, value });
    }
    const firstReal = cells.find((cell) => cell.date !== '');
    const month = firstReal ? firstReal.date.slice(0, 7) : '';
    const monthLabel =
      month !== '' && month !== lastMonth ? `${Number(month.slice(5, 7))}月` : null;
    if (monthLabel) lastMonth = month;
    columns.push({ monthLabel, cells });
  }
  return { columns, max, start, end };
}

/** 0 = empty, 1..4 = intensity steps. */
export function heatLevel(value: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || max <= 0) return 0;
  const ratio = value / max;
  if (ratio > 0.75) return 4;
  if (ratio > 0.5) return 3;
  if (ratio > 0.25) return 2;
  return 1;
}

export function metricValue(
  row: { tokens: number; requests: number; cost: number },
  metric: UsageMetric,
) {
  if (metric === 'tokens') return row.tokens;
  if (metric === 'requests') return row.requests;
  return row.cost;
}

export function dimensionValue(row: UsageSeriesRow, dimension: UsageDimension): string {
  if (dimension === 'model') return row.model;
  if (dimension === 'provider') return row.provider || '未知服务商';
  return formatOperation(row.operation);
}

/** Monday-first week start date, used as the weekly bucket key. */
export function weekKey(date: string): string {
  const ms = dateToUtcMs(date);
  if (!Number.isFinite(ms)) return date;
  const dayIndex = (new Date(ms).getUTCDay() + 6) % 7;
  return msToDate(ms - dayIndex * 86_400_000);
}

export function bucketKey(date: string, granularity: UsageGranularity): string {
  if (granularity === 'week') return weekKey(date);
  if (granularity === 'month') return date.slice(0, 7);
  return date;
}

export interface AnalysisResult {
  groups: { key: string; label: string }[];
  buckets: { key: string; label: string }[];
  /** matrix[groupIndex][bucketIndex] */
  matrix: number[][];
  totalsByGroup: number[];
  total: number;
}

interface AnalysisInput {
  dimension: UsageDimension;
  metric: UsageMetric;
  granularity: UsageGranularity;
  selectedDate: string | null;
  maxGroups?: number;
}

/** Aggregates series rows into a group × time-bucket matrix for the analysis chart. */
export function buildAnalysis(report: UsageReport, input: AnalysisInput): AnalysisResult {
  const maxGroups = input.maxGroups ?? 8;
  const rows = input.selectedDate
    ? report.series.filter((row) => row.date === input.selectedDate)
    : report.series;

  const groupTotals = new Map<string, number>();
  for (const row of rows) {
    const key = dimensionValue(row, input.dimension);
    groupTotals.set(key, (groupTotals.get(key) ?? 0) + metricValue(row, input.metric));
  }
  const ranked = [...groupTotals.entries()].sort((a, b) => b[1] - a[1]);
  const kept = ranked.slice(0, maxGroups).map(([key]) => key);
  const hasOther = ranked.length > kept.length;
  const groups = kept.map((key) => ({ key, label: key }));
  if (hasOther) groups.push({ key: '__other__', label: '其他' });

  const bucketKeys =
    input.granularity === 'total'
      ? groups.map((group) => group.key)
      : [...new Set(rows.map((row) => bucketKey(row.date, input.granularity)))].sort();
  const buckets =
    input.granularity === 'total'
      ? groups.map((group) => ({ key: group.key, label: group.label }))
      : bucketKeys.map((key) => ({
          key,
          label:
            input.granularity === 'month'
              ? `${Number(key.slice(5, 7))}月`
              : input.granularity === 'week'
                ? `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`
                : formatDayLabel(key),
        }));

  const indexOf = new Map(groups.map((group, index) => [group.key, index]));
  const matrix: number[][] = groups.map(() => buckets.map(() => 0));
  const bucketIndexOf = new Map(buckets.map((bucket, index) => [bucket.key, index]));
  const addValue = (groupIndex: number, bucketIndex: number, value: number): void => {
    const row = matrix[groupIndex];
    if (!row) return;
    row[bucketIndex] = (row[bucketIndex] ?? 0) + value;
  };
  for (const row of rows) {
    const groupKey = dimensionValue(row, input.dimension);
    const groupIndex = indexOf.get(groupKey) ?? indexOf.get('__other__') ?? -1;
    if (groupIndex < 0) continue;
    const value = metricValue(row, input.metric);
    if (input.granularity === 'total') {
      addValue(groupIndex, groupIndex, value);
      continue;
    }
    const bucketIndex = bucketIndexOf.get(bucketKey(row.date, input.granularity)) ?? -1;
    if (bucketIndex < 0) continue;
    addValue(groupIndex, bucketIndex, value);
  }

  const totalsByGroup = groups.map((_, index) =>
    input.granularity === 'total'
      ? (matrix[index]?.[index] ?? 0)
      : (matrix[index] ?? []).reduce((sum, value) => sum + value, 0),
  );

  return {
    groups,
    buckets,
    matrix,
    totalsByGroup,
    total: totalsByGroup.reduce((sum, value) => sum + value, 0),
  };
}

/** Requests filtered by the drilled-down date and/or the selected analysis group. */
export function filterRequests(
  requests: readonly UsageRequestRow[],
  filter: { selectedDate?: string | null; dimension?: UsageDimension; groupKey?: string | null },
): UsageRequestRow[] {
  return requests.filter((row) => {
    if (filter.selectedDate && row.created_at.slice(0, 10) !== filter.selectedDate) return false;
    if (filter.dimension && filter.groupKey) {
      const value =
        filter.dimension === 'model'
          ? row.model
          : filter.dimension === 'provider'
            ? row.provider || '未知服务商'
            : formatOperation(row.operation);
      if (value !== filter.groupKey) return false;
    }
    return true;
  });
}

export function buildUsageReportPath(range: UsageReportRange): string {
  return `/api/v1/usage/report?range=${encodeURIComponent(range)}`;
}
