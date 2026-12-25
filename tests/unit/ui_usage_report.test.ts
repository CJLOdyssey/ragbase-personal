import { describe, expect, it } from 'vitest';
import {
  buildAnalysis,
  buildHeatmap,
  buildUsageReportPath,
  filterRequests,
  formatCost,
  formatDayLabel,
  formatOperation,
  formatTokens,
  heatLevel,
  parseUsageReport,
  rangeCoveringDate,
  weekKey,
} from '@/lib/ui/usage_report';
import type { UsageReport } from '@/lib/ui/usage_report';

const payload = {
  range: '30d',
  since: '2026-11-26',
  until: '2026-12-25',
  day_count: 30,
  totals: {
    requests: 66,
    failed_requests: 6,
    prompt_tokens: 30000,
    completion_tokens: 15835,
    reasoning_tokens: 0,
    cached_tokens: 12000,
    cache_reported: true,
    cache_hit_rate: 0.4,
    total_tokens: 45835,
    estimated_cost: 0.0738,
    avg_latency_ms: 900,
    active_days: 4,
    max_streak: 3,
    peak_day: { date: '2026-12-24', tokens: 12000 },
    top_model: { model: 'DeepSeek-V4.1-Flash', tokens: 30000 },
    daily_avg_tokens: 1527.8,
    daily_avg_requests: 2.2,
  },
  heatmap: [
    { date: '2026-02-14', requests: 3, tokens: 400, cost: 0.001 },
    { date: '2026-12-23', requests: 10, tokens: 1000, cost: 0.01 },
    { date: '2026-12-24', requests: 20, tokens: 12000, cost: 0.02 },
  ],
  daily: [
    { date: '2026-12-23', requests: 10, tokens: 1000, cost: 0.01 },
    { date: '2026-12-24', requests: 20, tokens: 12000, cost: 0.02 },
  ],
  series: [
    {
      date: '2026-12-23',
      model: 'DeepSeek-V4.1-Flash',
      provider: 'amd',
      operation: 'chat',
      requests: 10,
      tokens: 1000,
      cost: 0.01,
    },
    {
      date: '2026-12-24',
      model: 'Qwen3-Embedding-8B',
      provider: 'amd',
      operation: 'embedding',
      requests: 20,
      tokens: 12000,
      cost: 0.02,
    },
  ],
  requests: [
    {
      id: 'r1',
      created_at: '2026-12-23T02:00:00.000Z',
      model: 'DeepSeek-V4.1-Flash',
      provider: 'amd',
      operation: 'chat',
      status: 'success',
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      cached_tokens: 6,
      cost: 0.001,
      latency_ms: 800,
    },
    {
      id: 'r2',
      created_at: '2026-12-24T03:00:00.000Z',
      model: 'Qwen3-Embedding-8B',
      provider: 'amd',
      operation: 'embedding',
      status: 'failed',
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      cached_tokens: null,
      cost: 0,
      latency_ms: null,
    },
  ],
  unpriced_models: [{ id: 'm-1', name: 'DeepSeek-V4.1-Flash' }],
  unpriced_requests: 12,
};

describe('parseUsageReport', () => {
  it('normalises snake_case payloads and keeps unknown fields from throwing', () => {
    const report = parseUsageReport(payload, '30d');
    expect(report.totals.total_tokens).toBe(45835);
    expect(report.totals.peak_day).toEqual({ date: '2026-12-24', tokens: 12000 });
    expect(report.daily).toHaveLength(2);
    expect(report.requests[1]?.latency_ms).toBeNull();
  });

  it('keeps cache metering distinct from a real zero-hit run', () => {
    const report = parseUsageReport(payload, '30d');
    expect(report.totals.cached_tokens).toBe(12000);
    expect(report.totals.cache_reported).toBe(true);
    expect(report.totals.cache_hit_rate).toBeCloseTo(0.4, 5);
    expect(report.requests[0]?.cached_tokens).toBe(6);
    expect(report.requests[1]?.cached_tokens).toBeNull();

    const unreported = parseUsageReport(
      { totals: { prompt_tokens: 100, cached_tokens: 0 } },
      '30d',
    );
    expect(unreported.totals.cache_reported).toBe(false);
    expect(unreported.totals.cache_hit_rate).toBe(0);
  });

  it('parses unpriced models as linkable objects and still accepts legacy strings', () => {
    const report = parseUsageReport(payload, '30d');
    expect(report.unpriced_models).toEqual([{ id: 'm-1', name: 'DeepSeek-V4.1-Flash' }]);

    const legacy = parseUsageReport({ unpriced_models: ['旧版模型名'] }, '30d');
    expect(legacy.unpriced_models).toEqual([{ id: '', name: '旧版模型名' }]);

    const dirty = parseUsageReport(
      { unpriced_models: [null, { name: '' }, { id: 7, name: 'Keep' }] },
      '30d',
    );
    expect(dirty.unpriced_models).toEqual([{ id: '', name: 'Keep' }]);
  });

  it('falls back to zero instead of NaN for malformed numbers', () => {
    const report = parseUsageReport(
      { totals: { requests: '3', total_tokens: 'abc', estimated_cost: null }, daily: [{}] },
      '90d',
    );
    expect(report.totals.requests).toBe(3);
    expect(report.totals.total_tokens).toBe(0);
    expect(report.totals.estimated_cost).toBe(0);
    expect(report.daily).toHaveLength(0);
  });

  it('tolerates a completely empty payload', () => {
    const report = parseUsageReport(null, '1y');
    expect(report.totals.requests).toBe(0);
    expect(report.series).toEqual([]);
    expect(report.requests).toEqual([]);
  });
});

describe('formatters', () => {
  it('formats tokens in 万/亿 like Cherry Studio', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(9999)).toBe('9,999');
    expect(formatTokens(45835)).toBe('4.6万');
    expect(formatTokens(120_000_000)).toBe('1.2亿');
  });

  it('formats costs with small-value precision', () => {
    expect(formatCost(0)).toBe('¥0');
    expect(formatCost(0.0012)).toBe('¥0.0012');
    expect(formatCost(1.234)).toBe('¥1.23');
  });

  it('formats day labels and operation names', () => {
    expect(formatDayLabel('2026-12-05')).toBe('12月5日');
    expect(formatDayLabel('bad')).toBe('bad');
    expect(formatOperation('embedding')).toBe('向量');
    expect(formatOperation('custom_op')).toBe('custom_op');
  });
});

describe('buildHeatmap', () => {
  const report = parseUsageReport(payload, '30d');

  it('always covers the latest 365 days, independent of the report range', () => {
    const { columns, max, start, end } = buildHeatmap(report, 'tokens');
    expect(max).toBe(12000);
    expect(start).toBe('2025-12-26');
    expect(end).toBe('2026-12-25');
    const dates = columns
      .flatMap((column) => column.cells.map((cell) => cell.date))
      .filter(Boolean);
    expect(dates[0]).toBe('2025-12-26');
    expect(dates[dates.length - 1]).toBe('2026-12-25');
    expect(new Set(dates).size).toBe(365);
    expect(columns.every((column) => column.cells.length === 7)).toBe(true);
  });

  it('keeps values that fall outside the selected range', () => {
    const { columns } = buildHeatmap(report, 'tokens');
    const cells = columns.flatMap((column) => column.cells);
    expect(cells.find((item) => item.date === '2026-12-24')?.value).toBe(12000);
    expect(cells.find((item) => item.date === '2026-02-14')?.value).toBe(400);
  });

  it('falls back to the current day when the window is unusable', () => {
    const broken = parseUsageReport({ since: 'nonsense', until: '' }, '30d');
    const { columns, end } = buildHeatmap(broken, 'tokens');
    expect(end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(columns.length).toBeGreaterThanOrEqual(52);
    expect(columns.flatMap((column) => column.cells).every((cell) => cell.value === 0)).toBe(true);
  });
});

describe('heatLevel', () => {
  it('maps values onto five intensity bands', () => {
    expect(heatLevel(0, 100)).toBe(0);
    expect(heatLevel(10, 100)).toBe(1);
    expect(heatLevel(40, 100)).toBe(2);
    expect(heatLevel(60, 100)).toBe(3);
    expect(heatLevel(100, 100)).toBe(4);
    expect(heatLevel(5, 0)).toBe(0);
  });
});

describe('weekKey', () => {
  it('snaps to the Monday of the same week', () => {
    expect(weekKey('2026-12-25')).toBe('2026-12-21');
    expect(weekKey('2026-12-21')).toBe('2026-12-21');
  });
});

describe('buildAnalysis', () => {
  const report = parseUsageReport(payload, '30d');

  it('aggregates per model when granularity is total', () => {
    const result = buildAnalysis(report, {
      dimension: 'model',
      metric: 'tokens',
      granularity: 'total',
      selectedDate: null,
    });
    expect(result.groups.map((group) => group.label)).toEqual([
      'Qwen3-Embedding-8B',
      'DeepSeek-V4.1-Flash',
    ]);
    expect(result.total).toBe(13000);
  });

  it('splits into day buckets when granularity is day', () => {
    const result = buildAnalysis(report, {
      dimension: 'operation',
      metric: 'tokens',
      granularity: 'day',
      selectedDate: null,
    });
    expect(result.buckets.map((bucket) => bucket.key)).toEqual(['2026-12-23', '2026-12-24']);
    expect(result.groups.map((group) => group.label)).toEqual(['向量', '对话']);
  });

  it('folds extra groups into 其他', () => {
    const many = {
      ...payload,
      series: Array.from({ length: 12 }).map((_, index) => ({
        date: '2026-12-24',
        model: `model-${index}`,
        provider: 'amd',
        operation: 'chat',
        requests: 1,
        tokens: 100 - index,
        cost: 0,
      })),
    };
    const result = buildAnalysis(parseUsageReport(many, '30d'), {
      dimension: 'model',
      metric: 'tokens',
      granularity: 'total',
      selectedDate: null,
      maxGroups: 8,
    });
    expect(result.groups).toHaveLength(9);
    expect(result.groups[8]?.label).toBe('其他');
  });

  it('restricts to the drilled-down date', () => {
    const result = buildAnalysis(report, {
      dimension: 'model',
      metric: 'tokens',
      granularity: 'total',
      selectedDate: '2026-12-23',
    });
    expect(result.groups.map((group) => group.label)).toEqual(['DeepSeek-V4.1-Flash']);
  });
});

describe('filterRequests', () => {
  const report: UsageReport = parseUsageReport(payload, '30d');

  it('filters by date and group together', () => {
    expect(filterRequests(report.requests, { selectedDate: '2026-12-24' })).toHaveLength(1);
    expect(
      filterRequests(report.requests, {
        dimension: 'operation',
        groupKey: formatOperation('embedding'),
      }),
    ).toHaveLength(1);
    expect(
      filterRequests(report.requests, { dimension: 'provider', groupKey: 'unknown' }),
    ).toHaveLength(0);
  });
});

describe('rangeCoveringDate', () => {
  it('suggests a wider range only when the day is outside the current one', () => {
    expect(rangeCoveringDate('2026-12-20', '30d', '2026-12-25')).toBeNull();
    expect(rangeCoveringDate('2026-11-01', '30d', '2026-12-25')).toBe('90d');
    expect(rangeCoveringDate('2026-11-01', '90d', '2026-12-25')).toBeNull();
    expect(rangeCoveringDate('2026-02-14', '90d', '2026-12-25')).toBe('1y');
    expect(rangeCoveringDate('2026-02-14', '1y', '2026-12-25')).toBeNull();
    expect(rangeCoveringDate('2030-01-01', '30d', '2026-12-25')).toBeNull();
  });
});

describe('buildUsageReportPath', () => {
  it('encodes the range', () => {
    expect(buildUsageReportPath('1y')).toBe('/api/v1/usage/report?range=1y');
  });
});
