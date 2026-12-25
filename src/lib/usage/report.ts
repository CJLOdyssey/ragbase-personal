import 'server-only';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { hasConfiguredPrice } from '@/lib/model/pricing';
import { getDb } from '@/lib/db/client';
import { models, usageEvents } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';

export type UsageReportRange = '30d' | '90d' | '1y';

export const USAGE_REPORT_RANGES: readonly UsageReportRange[] = ['30d', '90d', '1y'];

const RANGE_DAYS: Record<UsageReportRange, number> = {
  '30d': 30,
  '90d': 90,
  '1y': 365,
};

/** 热力图固定展示最近一年，与 Cherry Studio 一致。 */
const HEATMAP_DAYS = 365;

const REQUEST_LIMIT = 200;

export interface UsageReportTotals {
  requests: number;
  failed_requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  /** 提示词缓存命中 token 之和（仅统计上游返回了计量的调用）。 */
  cached_tokens: number;
  /** 是否有任何一次调用返回了缓存计量；false 时命中率无意义。 */
  cache_reported: boolean;
  /** 命中率 0–1，仅在有输入 token 且上报了计量时计算。 */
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

export interface UsageReportDailyRow {
  date: string;
  requests: number;
  tokens: number;
  cost: number;
}

/** One local-day × model × provider × operation bucket; the client re-buckets it. */
export interface UsageReportSeriesRow {
  date: string;
  model: string;
  provider: string;
  operation: string;
  requests: number;
  tokens: number;
  cost: number;
}

export interface UsageReportRequestRow {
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

export interface UsageReportDto {
  range: UsageReportRange;
  since: string;
  until: string;
  day_count: number;
  totals: UsageReportTotals;
  daily: UsageReportDailyRow[];
  heatmap: UsageReportDailyRow[];
  series: UsageReportSeriesRow[];
  requests: UsageReportRequestRow[];
  /**
   * 窗口内出现但未配置单价的模型：成本列必须能区分“真的 0 元”和“还没填价格”。
   * 带 id 便于前端直接跳到该模型的编辑表单。
   */
  unpriced_models: Array<{ id: string; name: string }>;
  /** 窗口内因模型未配单价而成本记为 0 的请求数。 */
  unpriced_requests: number;
}

function validationError(message: string): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues: [{ field: 'range', message }] },
  });
}

/** Parses `range`; unknown or missing values fall back to 30d. */
export function parseUsageReportRange(searchParams: URLSearchParams): UsageReportRange {
  const raw = searchParams.get('range');
  if (raw === null || raw === '') {
    return '30d';
  }
  if ((USAGE_REPORT_RANGES as readonly string[]).includes(raw)) {
    return raw as UsageReportRange;
  }
  throw validationError('range 必须为 30d、90d 或 1y');
}

function toNumber(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/** Formats a Date as the Asia/Shanghai calendar date (YYYY-MM-DD). */
function localDayOf(value: Date): string {
  return new Date(value.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function addDays(date: string, delta: number): string {
  const anchor = Date.parse(`${date}T12:00:00Z`) + delta * 86_400_000;
  return new Date(anchor).toISOString().slice(0, 10);
}

/** Longest run of consecutive active days inside the window. */
export function longestStreak(dates: readonly string[]): number {
  const sorted = [...new Set(dates)].sort();
  let best = 0;
  let current = 0;
  let previous: string | null = null;
  for (const date of sorted) {
    if (previous !== null && addDays(previous, 1) === date) {
      current += 1;
    } else {
      current = 1;
    }
    best = Math.max(best, current);
    previous = date;
  }
  return best;
}

export async function getUsageReport(
  userId: string,
  range: UsageReportRange,
  now: Date = new Date(),
): Promise<UsageReportDto> {
  const dayCount = RANGE_DAYS[range];
  // 统计粒度是 Asia/Shanghai 本地日：窗口取“今天”与 dayCount-1 天前的本地日期。
  const localToday = localDayOf(now);
  const sinceDate = addDays(localToday, -(dayCount - 1));
  // 与 Cherry 一致：每日活动热力图固定展示最近一年，不受统计区间影响。
  const heatSinceDate = addDays(localToday, -(HEATMAP_DAYS - 1));
  const since = new Date(now.getTime() - dayCount * 86_400_000);
  const heatSince = new Date(now.getTime() - HEATMAP_DAYS * 86_400_000);
  const scope = and(eq(usageEvents.userId, userId), gte(usageEvents.createdAt, since));
  const heatScope = and(eq(usageEvents.userId, userId), gte(usageEvents.createdAt, heatSince));

  const [seriesRows, requestRows] = await Promise.all([
    getDb()
      .select({
        model: usageEvents.modelName,
        provider: usageEvents.providerKey,
        operation: usageEvents.operation,
        status: usageEvents.status,
        promptTokens: usageEvents.promptTokens,
        completionTokens: usageEvents.completionTokens,
        reasoningTokens: usageEvents.reasoningTokens,
        cachedTokens: usageEvents.cachedTokens,
        cost: usageEvents.estimatedCost,
        latencyMs: usageEvents.latencyMs,
        localDay: sql<string>`to_char((${usageEvents.createdAt} AT TIME ZONE 'Asia/Shanghai')::date, 'YYYY-MM-DD')`,
      })
      .from(usageEvents)
      .where(heatScope)
      .orderBy(desc(usageEvents.createdAt))
      .limit(20_000),
    getDb()
      .select({
        id: usageEvents.id,
        createdAt: usageEvents.createdAt,
        model: usageEvents.modelName,
        provider: usageEvents.providerKey,
        operation: usageEvents.operation,
        status: usageEvents.status,
        promptTokens: usageEvents.promptTokens,
        completionTokens: usageEvents.completionTokens,
        reasoningTokens: usageEvents.reasoningTokens,
        cachedTokens: usageEvents.cachedTokens,
        cost: usageEvents.estimatedCost,
        latencyMs: usageEvents.latencyMs,
      })
      .from(usageEvents)
      .where(scope)
      .orderBy(desc(usageEvents.createdAt))
      .limit(REQUEST_LIMIT),
  ]);

  const dayMap = new Map<string, UsageReportDailyRow>();
  const heatMap = new Map<string, UsageReportDailyRow>();
  const seriesMap = new Map<string, UsageReportSeriesRow>();
  let requests = 0;
  let failedRequests = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let estimatedCost = 0;
  let latencySum = 0;
  let latencyCount = 0;
  const modelTokens = new Map<string, number>();
  const windowModels = new Set<string>();
  let cachedTokens = 0;
  let cacheReported = false;
  let cachePromptTokens = 0;

  for (const row of seriesRows) {
    const date = String(row.localDay ?? '');
    if (date === '' || date > localToday) continue;
    const tokens =
      toNumber(row.promptTokens) + toNumber(row.completionTokens) + toNumber(row.reasoningTokens);
    const cost = toNumber(row.cost);

    if (date >= heatSinceDate) {
      const heatRow = heatMap.get(date) ?? { date, requests: 0, tokens: 0, cost: 0 };
      heatRow.requests += 1;
      heatRow.tokens += tokens;
      heatRow.cost += cost;
      heatMap.set(date, heatRow);
    }

    if (date < sinceDate) continue;
    const isFailed = row.status === 'failed';

    requests += 1;
    if (isFailed) failedRequests += 1;
    promptTokens += toNumber(row.promptTokens);
    completionTokens += toNumber(row.completionTokens);
    reasoningTokens += toNumber(row.reasoningTokens);
    if (row.cachedTokens !== null && row.cachedTokens !== undefined) {
      cacheReported = true;
      cachedTokens += toNumber(row.cachedTokens);
      cachePromptTokens += toNumber(row.promptTokens);
    }
    estimatedCost += cost;
    if (row.latencyMs !== null && row.latencyMs !== undefined) {
      latencySum += toNumber(row.latencyMs);
      latencyCount += 1;
    }
    modelTokens.set(row.model, (modelTokens.get(row.model) ?? 0) + tokens);
    windowModels.add(row.model);

    const dayRow = dayMap.get(date) ?? { date, requests: 0, tokens: 0, cost: 0 };
    dayRow.requests += 1;
    dayRow.tokens += tokens;
    dayRow.cost += cost;
    dayMap.set(date, dayRow);

    const seriesKey = `${date}|${row.model}|${row.provider}|${row.operation}`;
    const seriesRow =
      seriesMap.get(seriesKey) ??
      ({
        date,
        model: row.model,
        provider: row.provider,
        operation: row.operation,
        requests: 0,
        tokens: 0,
        cost: 0,
      } satisfies UsageReportSeriesRow);
    seriesRow.requests += 1;
    seriesRow.tokens += tokens;
    seriesRow.cost += cost;
    seriesMap.set(seriesKey, seriesRow);
  }

  const daily = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const heatmap = [...heatMap.values()].sort((a, b) => a.date.localeCompare(b.date));
  const activeDays = daily.filter((row) => row.requests > 0);
  const peak = activeDays.reduce<UsageReportDailyRow | null>(
    (best, row) => (best === null || row.tokens > best.tokens ? row : best),
    null,
  );
  const topModelEntry = [...modelTokens.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;
  const totalTokens = promptTokens + completionTokens + reasoningTokens;

  const pricedModels = new Set<string>();
  const unpricedModelIds = new Map<string, string>();
  if (windowModels.size > 0) {
    const priceRows = await getDb()
      .select({
        id: models.id,
        name: models.name,
        input: models.inputPricePerMillion,
        output: models.outputPricePerMillion,
        priceConfigured: models.priceConfigured,
      })
      .from(models)
      .where(
        and(
          eq(models.userId, userId),
          inArray(models.name, [...windowModels]),
          isNull(models.deletedAt),
        ),
      );
    for (const row of priceRows) {
      // 已定价标记优先：单价为 0 且标记为真，表示免费额度，不是「没填」。
      if (
        hasConfiguredPrice({
          inputPerMillion: toNumber(row.input),
          outputPerMillion: toNumber(row.output),
          priceConfigured: row.priceConfigured,
        })
      ) {
        pricedModels.add(row.name);
      } else {
        unpricedModelIds.set(row.name, row.id);
      }
    }
  }
  const unpricedModels = [...windowModels]
    .filter((name) => !pricedModels.has(name))
    .sort()
    .map((name) => ({ id: unpricedModelIds.get(name) ?? '', name }));
  let unpricedRequests = 0;
  for (const row of seriesMap.values()) {
    if (!pricedModels.has(row.model)) {
      unpricedRequests += row.requests;
    }
  }

  return {
    range,
    since: sinceDate,
    until: localToday,
    day_count: dayCount,
    totals: {
      requests,
      failed_requests: failedRequests,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      reasoning_tokens: reasoningTokens,
      cached_tokens: cachedTokens,
      cache_reported: cacheReported,
      cache_hit_rate:
        cacheReported && cachePromptTokens > 0 ? roundTo(cachedTokens / cachePromptTokens, 4) : 0,
      total_tokens: totalTokens,
      estimated_cost: roundTo(estimatedCost, 6),
      avg_latency_ms: latencyCount > 0 ? roundTo(latencySum / latencyCount, 2) : 0,
      active_days: activeDays.length,
      max_streak: longestStreak(activeDays.map((row) => row.date)),
      peak_day: peak ? { date: peak.date, tokens: peak.tokens } : null,
      top_model: topModelEntry ? { model: topModelEntry[0], tokens: topModelEntry[1] } : null,
      daily_avg_tokens: roundTo(totalTokens / dayCount, 1),
      daily_avg_requests: roundTo(requests / dayCount, 2),
    },
    daily,
    heatmap,
    series: [...seriesMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    requests: requestRows.map((row) => ({
      id: row.id,
      created_at: new Date(row.createdAt).toISOString(),
      model: row.model,
      provider: row.provider,
      operation: row.operation,
      status: row.status,
      prompt_tokens: toNumber(row.promptTokens),
      completion_tokens: toNumber(row.completionTokens),
      total_tokens:
        toNumber(row.promptTokens) + toNumber(row.completionTokens) + toNumber(row.reasoningTokens),
      cached_tokens:
        row.cachedTokens === null || row.cachedTokens === undefined
          ? null
          : toNumber(row.cachedTokens),
      cost: roundTo(toNumber(row.cost), 6),
      latency_ms:
        row.latencyMs === null || row.latencyMs === undefined
          ? null
          : Math.round(toNumber(row.latencyMs)),
    })),
    unpriced_models: unpricedModels,
    unpriced_requests: unpricedRequests,
  };
}
