import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USAGE_WINDOW,
  buildUsageSummaryPath,
  formatUsageGroupCount,
  formatUsageNumber,
  formatUsageOperation,
  formatUsageTimestamp,
  parseUsageSummary,
  usageTotalTokens,
} from '@/lib/ui/usage_page';

describe('usage dashboard helpers', () => {
  it('builds summary paths for each rolling window with 30d as the page default', () => {
    expect(DEFAULT_USAGE_WINDOW).toBe('30d');
    expect(buildUsageSummaryPath('24h')).toBe('/api/v1/usage/summary?window=24h');
    expect(buildUsageSummaryPath('7d')).toBe('/api/v1/usage/summary?window=7d');
    expect(buildUsageSummaryPath('30d')).toBe('/api/v1/usage/summary?window=30d');
  });

  it('parses real summary fields and breakdown rows while keeping the requested window', () => {
    const summary = parseUsageSummary(
      {
        window: '30d',
        requests: 48,
        prompt_tokens: 27620,
        completion_tokens: 6320,
        reasoning_tokens: 0,
        estimated_cost: 1.234567,
        avg_latency_ms: 125.5,
        error_rate: 0.25,
        breakdown: [
          {
            operation: 'chat',
            model_name: 'deepseek-flash',
            calls: 12,
            prompt_tokens: 18420,
            completion_tokens: 6320,
            last_called_at: '2026-12-21T19:15:00.000Z',
          },
          {
            operation: 'embedding',
            model_name: 'BAAI/bge-m3',
            calls: 36,
            prompt_tokens: 9200,
            completion_tokens: 0,
            last_called_at: '2026-12-21T18:40:00.000Z',
          },
        ],
      },
      '30d',
    );
    expect(summary).toMatchObject({
      window: '30d',
      requests: 48,
      prompt_tokens: 27620,
      completion_tokens: 6320,
      estimated_cost: 1.234567,
      avg_latency_ms: 125.5,
      error_rate: 0.25,
    });
    expect(summary.breakdown).toHaveLength(2);
    expect(usageTotalTokens(summary)).toBe(33940);
  });

  it('drops malformed breakdown rows instead of inventing placeholder usage', () => {
    const summary = parseUsageSummary(
      {
        window: 'invalid',
        requests: -5,
        prompt_tokens: 'bad',
        completion_tokens: 10,
        breakdown: [
          null,
          {
            operation: 'chat',
            model_name: '',
            calls: 1,
            last_called_at: '2026-12-21T19:15:00.000Z',
          },
          { operation: 'chat', model_name: 'bad-time', calls: 1, last_called_at: 'not-a-date' },
          {
            operation: 'embedding',
            model_name: 'bge-m3',
            calls: '3',
            prompt_tokens: 9.8,
            completion_tokens: -1,
            last_called_at: '2026-12-21T18:40:00.000Z',
          },
        ],
      },
      '7d',
    );
    expect(summary.window).toBe('7d');
    expect(summary.requests).toBe(0);
    expect(summary.prompt_tokens).toBe(0);
    expect(summary.breakdown).toEqual([
      {
        operation: 'embedding',
        model_name: 'bge-m3',
        calls: 3,
        prompt_tokens: 9,
        completion_tokens: 0,
        last_called_at: '2026-12-21T18:40:00.000Z',
      },
    ]);
  });

  it('returns an empty breakdown for empty or non-array payloads', () => {
    expect(parseUsageSummary({}, '30d').breakdown).toEqual([]);
    expect(parseUsageSummary({ breakdown: 'bad' }, '30d').breakdown).toEqual([]);
    expect(parseUsageSummary(null, '24h').window).toBe('24h');
  });

  it('formats grouped counts, operation labels and detail summary counts', () => {
    expect(formatUsageNumber(33940)).toBe('33,940');
    expect(formatUsageNumber(0)).toBe('0');
    expect(formatUsageNumber(Number.NaN)).toBe('0');
    expect(formatUsageOperation('chat')).toBe('对话');
    expect(formatUsageOperation('embedding')).toBe('向量化');
    expect(formatUsageOperation('connection_test')).toBe('连接测试');
    expect(formatUsageOperation('other')).toBe('other');
    expect(
      formatUsageGroupCount([
        {
          operation: 'chat',
          model_name: 'deepseek-flash',
          calls: 1,
          prompt_tokens: 1,
          completion_tokens: 1,
          last_called_at: '2026-12-21T19:15:00.000Z',
        },
        {
          operation: 'embedding',
          model_name: 'deepseek-flash',
          calls: 1,
          prompt_tokens: 1,
          completion_tokens: 1,
          last_called_at: '2026-12-21T18:40:00.000Z',
        },
      ]),
    ).toBe('2 组记录 · 1 个模型');
  });

  it('formats timestamps in local time and falls back for invalid input', () => {
    const formatted = formatUsageTimestamp('2026-12-21T19:15:00.000Z');
    expect(formatted).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(formatUsageTimestamp('not-a-date')).toBe('—');
  });
});
