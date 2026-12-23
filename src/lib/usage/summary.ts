import 'server-only';
import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { usageEvents } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';

export type UsageWindow = '24h' | '7d' | '30d';

const WINDOW_MS: Record<UsageWindow, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

export type UsageOperation = 'chat' | 'embedding' | 'connection_test';

export interface UsageBreakdownItemDto {
  operation: string;
  model_name: string;
  calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  last_called_at: string;
}

export interface UsageSummaryDto {
  window: UsageWindow;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  reasoning_tokens: number;
  estimated_cost: number;
  avg_latency_ms: number;
  error_rate: number;
  breakdown: UsageBreakdownItemDto[];
}

function validationError(message: string): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues: [{ field: 'window', message }] },
  });
}

/** Parses the optional usage summary window; defaults to 7d. */
export function parseUsageWindow(searchParams: URLSearchParams): UsageWindow {
  const raw = searchParams.get('window');
  if (raw === null || raw === '') {
    return '7d';
  }
  if (raw === '24h' || raw === '7d' || raw === '30d') {
    return raw;
  }
  throw validationError('window 必须为 24h、7d 或 30d');
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export async function getUsageSummary(
  userId: string,
  window: UsageWindow,
  now: Date = new Date(),
): Promise<UsageSummaryDto> {
  const since = new Date(now.getTime() - WINDOW_MS[window]);
  const [summaryRows, breakdownRows] = await Promise.all([
    getDb()
      .select({
        requests: sql<number>`count(*)::int`,
        failedRequests: sql<number>`count(*) FILTER (WHERE ${usageEvents.status} = 'failed')::int`,
        promptTokens: sql<string>`coalesce(sum(${usageEvents.promptTokens}), 0)::text`,
        completionTokens: sql<string>`coalesce(sum(${usageEvents.completionTokens}), 0)::text`,
        reasoningTokens: sql<string>`coalesce(sum(${usageEvents.reasoningTokens}), 0)::text`,
        estimatedCost: sql<string>`coalesce(sum(${usageEvents.estimatedCost}), 0)::text`,
        avgLatencyMs: sql<string>`coalesce(avg(${usageEvents.latencyMs}), 0)::text`,
      })
      .from(usageEvents)
      .where(and(eq(usageEvents.userId, userId), gte(usageEvents.createdAt, since))),
    getDb()
      .select({
        operation: usageEvents.operation,
        modelName: usageEvents.modelName,
        calls: sql<number>`count(*)::int`,
        promptTokens: sql<string>`coalesce(sum(${usageEvents.promptTokens}), 0)::text`,
        completionTokens: sql<string>`coalesce(sum(${usageEvents.completionTokens}), 0)::text`,
        lastCalledAt: sql<string | Date>`max(${usageEvents.createdAt})`,
      })
      .from(usageEvents)
      .where(and(eq(usageEvents.userId, userId), gte(usageEvents.createdAt, since)))
      .groupBy(usageEvents.operation, usageEvents.modelName)
      .orderBy(
        desc(sql`max(${usageEvents.createdAt})`),
        asc(usageEvents.operation),
        asc(usageEvents.modelName),
      ),
  ]);
  const row = summaryRows[0];

  const requests = Number(row?.requests ?? 0);
  const failedRequests = Number(row?.failedRequests ?? 0);
  const promptTokens = Number(row?.promptTokens ?? 0);
  const completionTokens = Number(row?.completionTokens ?? 0);
  const reasoningTokens = Number(row?.reasoningTokens ?? 0);
  const estimatedCost = Number(row?.estimatedCost ?? 0);
  const avgLatencyMs = Number(row?.avgLatencyMs ?? 0);

  const breakdown: UsageBreakdownItemDto[] = breakdownRows.map((item) => {
    const calls = Number(item.calls);
    const itemPromptTokens = Number(item.promptTokens);
    const itemCompletionTokens = Number(item.completionTokens);
    const lastCalledAt = new Date(item.lastCalledAt);
    return {
      operation: item.operation,
      model_name: item.modelName,
      calls: Number.isFinite(calls) ? calls : 0,
      prompt_tokens: Number.isFinite(itemPromptTokens) ? itemPromptTokens : 0,
      completion_tokens: Number.isFinite(itemCompletionTokens) ? itemCompletionTokens : 0,
      last_called_at: Number.isNaN(lastCalledAt.getTime())
        ? new Date(0).toISOString()
        : lastCalledAt.toISOString(),
    };
  });

  return {
    window,
    requests,
    prompt_tokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completion_tokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    reasoning_tokens: Number.isFinite(reasoningTokens) ? reasoningTokens : 0,
    estimated_cost: Number.isFinite(estimatedCost) ? roundTo(estimatedCost, 6) : 0,
    avg_latency_ms: Number.isFinite(avgLatencyMs) ? roundTo(avgLatencyMs, 2) : 0,
    error_rate: requests > 0 ? roundTo(failedRequests / requests, 4) : 0,
    breakdown,
  };
}
