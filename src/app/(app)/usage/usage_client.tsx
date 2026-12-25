'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { PageErrorState } from '@/components/ui/page_error_state';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  DEFAULT_USAGE_RANGE,
  USAGE_DIMENSION_OPTIONS,
  USAGE_GRANULARITY_OPTIONS,
  USAGE_METRIC_OPTIONS,
  USAGE_RANGE_OPTIONS,
  buildAnalysis,
  buildHeatmap,
  buildUsageReportPath,
  filterRequests,
  formatCost,
  formatCount,
  formatDateTime,
  formatDayLabel,
  formatOperation,
  formatPercent,
  formatTokens,
  heatLevel,
  parseUsageReport,
  rangeCoveringDate,
} from '@/lib/ui/usage_report';
import type {
  AnalysisResult,
  UsageChartType,
  UsageDimension,
  UsageGranularity,
  UsageMetric,
  UsageReport,
  UsageReportRange,
} from '@/lib/ui/usage_report';

const GROUP_COLORS = [
  'var(--usage-c1)',
  'var(--usage-c2)',
  'var(--usage-c3)',
  'var(--usage-c4)',
  'var(--usage-c5)',
  'var(--usage-c6)',
];

function renderNav(router: ReturnType<typeof useRouter>) {
  return (
    <nav className="fg-cs-nav" aria-label="模型服务导航">
      <div className="fg-cs-navtitle">模型服务</div>
      <button type="button" className="fg-cs-navitem" onClick={() => router.push('/ai-services')}>
        <Icon name="settings" size={16} />
        <span>服务商</span>
      </button>
      <button type="button" className="fg-cs-navitem" onClick={() => router.push('/ai-services')}>
        <Icon name="sliders" size={16} />
        <span>默认模型</span>
      </button>
      <button type="button" className="fg-cs-navitem active" id="fgAiNavUsage" aria-current="page">
        <Icon name="bar-chart-2" size={16} />
        <span>用量统计</span>
      </button>
    </nav>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const points = values.slice(-30);
  if (points.length < 2) return <span className="fg-usage-spark-empty" aria-hidden="true" />;
  const max = Math.max(...points, 1);
  const width = 118;
  const height = 34;
  const step = width / (points.length - 1);
  const path = points
    .map(
      (value, index) =>
        `${index === 0 ? 'M' : 'L'}${(index * step).toFixed(1)},${(height - (value / max) * (height - 3) - 1).toFixed(1)}`,
    )
    .join(' ');
  return (
    <svg className="fg-usage-spark" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function MetricCard({
  label,
  value,
  unit,
  caption,
  trend,
  placeholder,
}: {
  label: string;
  value: string;
  unit?: string;
  caption?: string;
  trend?: number[];
  placeholder?: string;
}) {
  return (
    <div className="fg-usage-metric">
      <span className="fg-usage-metriclabel">{label}</span>
      <div className="fg-usage-metricrow">
        {placeholder ? (
          <span className="fg-usage-placeholder">{placeholder}</span>
        ) : (
          <span className="fg-usage-metricvalue">
            {value}
            {unit ? <small>{unit}</small> : null}
          </span>
        )}
        {trend && trend.length > 1 ? <Sparkline values={trend} /> : null}
      </div>
      {caption ? <span className="fg-usage-metriccaption">{caption}</span> : null}
    </div>
  );
}

function Heatmap({
  columns,
  max,
  metric,
  selectedDate,
  onSelect,
}: {
  columns: ReturnType<typeof buildHeatmap>['columns'];
  max: number;
  metric: 'tokens' | 'cost';
  selectedDate: string | null;
  onSelect: (date: string) => void;
}) {
  if (columns.length === 0) {
    return <p className="fg-usage-heatempty">当前区间没有可展示的日期。</p>;
  }
  return (
    <div className="fg-usage-heat" role="group" aria-label="每日活动热力图">
      <div className="fg-usage-heatmonths" aria-hidden="true">
        {columns.map((column, index) => (
          <span key={`${column.monthLabel ?? 'blank'}-${index}`}>{column.monthLabel ?? ''}</span>
        ))}
      </div>
      <div className="fg-usage-heatgrid">
        {columns.map((column, columnIndex) => (
          <div className="fg-usage-heatcol" key={`col-${columnIndex}`}>
            {column.cells.map((cell, cellIndex) =>
              cell.date === '' ? (
                <span
                  className="fg-usage-heatcell is-blank"
                  key={`blank-${columnIndex}-${cellIndex}`}
                />
              ) : (
                <button
                  type="button"
                  key={cell.date}
                  className={`fg-usage-heatcell level-${heatLevel(cell.value, max)}${
                    selectedDate === cell.date ? ' is-selected' : ''
                  }`}
                  data-date={cell.date}
                  aria-label={`${formatDayLabel(cell.date)}，${
                    metric === 'tokens'
                      ? `${formatTokens(cell.value)} Token`
                      : formatCost(cell.value)
                  }`}
                  aria-pressed={selectedDate === cell.date}
                  onClick={() => onSelect(cell.date)}
                />
              ),
            )}
          </div>
        ))}
      </div>
      <div className="fg-usage-heatlegend" aria-hidden="true">
        <span>少</span>
        {[0, 1, 2, 3, 4].map((level) => (
          <i key={level} className={`level-${level}`} />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}

/** 坐标轴刻度统一单位：整图按最大值选 万/亿 或千分位，避免同轴混用单位。 */
function formatAxisValue(value: number, axisMax: number, metric: UsageMetric): string {
  if (metric === 'cost') return value === 0 ? '0' : `¥${value.toFixed(value < 1 ? 2 : 1)}`;
  if (metric === 'requests') return formatCount(value);
  if (value === 0) return '0';
  if (axisMax >= 100_000_000) return `${(value / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`;
  if (axisMax >= 10_000) return `${(value / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
  return Math.round(value).toLocaleString('zh-CN');
}

function formatMetricValue(value: number, metric: UsageMetric): string {
  if (metric === 'cost') return formatCost(value);
  if (metric === 'requests') return formatCount(value);
  return formatTokens(value);
}

function AnalysisChart({
  result,
  chart,
  metric,
}: {
  result: AnalysisResult;
  chart: UsageChartType;
  metric: UsageMetric;
}) {
  const width = 760;
  const height = 260;
  const padding = { top: 16, right: 12, bottom: 34, left: 52 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;
  const bucketCount = result.buckets.length;
  const maxValue =
    chart === 'line'
      ? Math.max(1, ...result.matrix.map((row) => row.reduce((sum, value) => sum + value, 0)))
      : Math.max(
          1,
          ...result.buckets.map((_, index) =>
            result.matrix.reduce((sum, row) => sum + (row[index] ?? 0), 0),
          ),
        );

  if (result.buckets.length === 0 || result.total <= 0) {
    return <p className="fg-usage-chempty">所选筛选条件下没有可分析的数据。</p>;
  }

  if (chart === 'pie') {
    const total = result.totalsByGroup.reduce((sum, value) => sum + value, 0) || 1;
    const radius = 78;
    const center = 110;
    const shares = result.groups.map((_, index) => (result.totalsByGroup[index] ?? 0) / total);
    const starts = shares.map(
      (_, index) =>
        -Math.PI / 2 + shares.slice(0, index).reduce((sum, share) => sum + share, 0) * Math.PI * 2,
    );
    const slices = result.groups.map((group, index) => {
      const value = result.totalsByGroup[index] ?? 0;
      const sweep = (shares[index] ?? 0) * Math.PI * 2;
      const start = starts[index] ?? -Math.PI / 2;
      const end = start + sweep;
      const large = sweep > Math.PI ? 1 : 0;
      const x1 = center + radius * Math.cos(start);
      const y1 = center + radius * Math.sin(start);
      const x2 = center + radius * Math.cos(end);
      const y2 = center + radius * Math.sin(end);
      return {
        key: group.key,
        label: group.label,
        value,
        share: value / total,
        color: GROUP_COLORS[index % GROUP_COLORS.length] ?? GROUP_COLORS[0],
        path:
          value <= 0
            ? ''
            : `M${center},${center} L${x1.toFixed(2)},${y1.toFixed(2)} A${radius},${radius} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`,
      };
    });
    return (
      <div className="fg-usage-pie">
        <svg viewBox="0 0 220 220" role="img" aria-label="用量占比饼图">
          {slices.map((slice) =>
            slice.path ? <path key={slice.key} d={slice.path} fill={slice.color} /> : null,
          )}
          <circle cx={center} cy={center} r={42} className="fg-usage-piehole" />
        </svg>
        <ul className="fg-usage-legend">
          {slices.map((slice) => (
            <li key={slice.key}>
              <i style={{ background: slice.color }} aria-hidden="true" />
              <span className="fg-usage-legendlabel">{slice.label}</span>
              <span className="fg-usage-legendvalue">
                {(slice.share * 100).toFixed(1)}% · {formatMetricValue(slice.value, metric)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const xStep = bucketCount > 1 ? plotW / (bucketCount - 1) : plotW;
  const barStep = plotW / Math.max(bucketCount, 1);
  const barWidth = Math.min(38, barStep * 0.56);
  const labelEvery = Math.ceil(bucketCount / 8);

  return (
    <svg
      className="fg-usage-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="用量分析图表"
    >
      {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
        const y = padding.top + plotH * (1 - ratio);
        return (
          <g key={ratio}>
            <line
              x1={padding.left}
              x2={width - padding.right}
              y1={y}
              y2={y}
              className="fg-usage-gridline"
            />
            <text x={padding.left - 8} y={y + 4} textAnchor="end" className="fg-usage-axistext">
              {formatAxisValue(maxValue * ratio, maxValue, metric)}
            </text>
          </g>
        );
      })}

      {chart === 'bar'
        ? result.buckets.map((bucket, bucketIndex) => {
            const offsets = result.groups.map((_, groupIndex) =>
              result.groups
                .slice(0, groupIndex)
                .reduce(
                  (sum, __, previousIndex) =>
                    sum + ((result.matrix[previousIndex]?.[bucketIndex] ?? 0) / maxValue) * plotH,
                  0,
                ),
            );
            return (
              <g key={bucket.key}>
                {result.groups.map((group, groupIndex) => {
                  const value = result.matrix[groupIndex]?.[bucketIndex] ?? 0;
                  if (value <= 0) return null;
                  const barHeight = (value / maxValue) * plotH;
                  const y = padding.top + plotH - (offsets[groupIndex] ?? 0) - barHeight;
                  return (
                    <rect
                      key={group.key}
                      x={padding.left + barStep * bucketIndex + (barStep - barWidth) / 2}
                      y={y}
                      width={barWidth}
                      height={Math.max(barHeight, 1)}
                      rx={2}
                      fill={GROUP_COLORS[groupIndex % GROUP_COLORS.length]}
                    />
                  );
                })}
                {bucketIndex % labelEvery === 0 ? (
                  <text
                    x={padding.left + barStep * bucketIndex + barStep / 2}
                    y={height - 12}
                    textAnchor="middle"
                    className="fg-usage-axistext"
                  >
                    {bucket.label}
                  </text>
                ) : null}
              </g>
            );
          })
        : result.groups.map((group, groupIndex) => {
            const points = result.buckets.map((bucket, bucketIndex) => {
              const value = result.matrix[groupIndex]?.[bucketIndex] ?? 0;
              const x = padding.left + xStep * bucketIndex;
              const y = padding.top + plotH * (1 - value / maxValue);
              return { x, y, key: `${group.key}-${bucket.key}` };
            });
            return (
              <g key={group.key}>
                <polyline
                  fill="none"
                  stroke={GROUP_COLORS[groupIndex % GROUP_COLORS.length]}
                  strokeWidth="1.8"
                  points={points
                    .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
                    .join(' ')}
                />
                {points.map((point) => (
                  <circle
                    key={point.key}
                    cx={point.x}
                    cy={point.y}
                    r={1.9}
                    fill={GROUP_COLORS[groupIndex % GROUP_COLORS.length]}
                  />
                ))}
              </g>
            );
          })}

      {chart === 'line'
        ? result.buckets.map((bucket, bucketIndex) =>
            bucketIndex % labelEvery === 0 ? (
              <text
                key={bucket.key}
                x={padding.left + xStep * bucketIndex}
                y={height - 12}
                textAnchor="middle"
                className="fg-usage-axistext"
              >
                {bucket.label}
              </text>
            ) : null,
          )
        : null}

      <line
        x1={padding.left}
        x2={width - padding.right}
        y1={padding.top + plotH}
        y2={padding.top + plotH}
        className="fg-usage-axisline"
      />
    </svg>
  );
}

/** Usage dashboard aligned with Cherry Studio's 用量统计: 概览 / 每日活动 / 分析 / 请求. */
export function UsageClient() {
  const router = useRouter();
  const [range, setRange] = useState<UsageReportRange>(DEFAULT_USAGE_RANGE);
  const [report, setReport] = useState<UsageReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [heatMetric, setHeatMetric] = useState<'tokens' | 'cost'>('tokens');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [dimension, setDimension] = useState<UsageDimension>('model');
  const [metric, setMetric] = useState<UsageMetric>('tokens');
  const [granularity, setGranularity] = useState<UsageGranularity>('total');
  const [chartType, setChartType] = useState<UsageChartType>('bar');
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = ++requestIdRef.current;
    (async () => {
      try {
        const payload = await apiRequest<unknown>(buildUsageReportPath(range), {
          signal: controller.signal,
        });
        if (requestId !== requestIdRef.current || controller.signal.aborted) return;
        setReport(parseUsageReport(payload, range));
        setLoading(false);
      } catch (caught) {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setReport(null);
        setError(getApiErrorMessage(caught, '用量统计加载失败，请稍后重试'));
        setLoading(false);
      }
    })();
    return () => {
      requestIdRef.current += 1;
      controller.abort();
    };
  }, [range, retryNonce]);

  const heatmap = useMemo(
    () => (report ? buildHeatmap(report, heatMetric) : { columns: [], max: 0 }),
    [report, heatMetric],
  );
  const analysis = useMemo(
    () =>
      report
        ? buildAnalysis(report, { dimension, metric, granularity, selectedDate })
        : { groups: [], buckets: [], matrix: [], totalsByGroup: [], total: 0 },
    [report, dimension, metric, granularity, selectedDate],
  );
  const visibleRequests = useMemo(
    () =>
      report
        ? filterRequests(report.requests, {
            selectedDate,
            dimension: selectedGroup ? dimension : undefined,
            groupKey: selectedGroup,
          })
        : [],
    [report, selectedDate, selectedGroup, dimension],
  );

  const rangeLabel =
    USAGE_RANGE_OPTIONS.find((option) => option.value === range)?.label ?? '最近 30 天';
  const totals = report?.totals ?? null;
  const trendTokens = report?.daily.map((row) => row.tokens) ?? [];
  const trendRequests = report?.daily.map((row) => row.requests) ?? [];
  const trendCost = report?.daily.map((row) => row.cost) ?? [];
  const unpricedRequests = report?.unpriced_requests ?? 0;
  const allUnpriced = Boolean(
    totals && unpricedRequests > 0 && unpricedRequests >= totals.requests,
  );
  const costMissing = Boolean(totals && totals.estimated_cost === 0 && unpricedRequests > 0);
  const costCaption = allUnpriced
    ? '模型未配置单价，成本暂不可估算'
    : unpricedRequests > 0
      ? `按单价折算，另有 ${formatCount(unpricedRequests)} 条请求未配置单价`
      : '按模型单价折算的估算值';

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page fg-st-page fg-cs-page fg-cs-usagepage">
          <div className="fg-st-scroll">
            <div className="fg-v9-single fg-ai-page">
              <div className="fg-cs-workspace has-single is-mobile-detail">
                {renderNav(router)}
                <div className="fg-cs-body">
                  <section
                    className="fg-cs-detail fg-cs-content fg-usage-shell"
                    aria-label="用量统计"
                  >
                    <header className="fg-usage-head">
                      <div>
                        <h1>概览</h1>
                        <p>
                          {rangeLabel} / {formatTokens(totals?.total_tokens ?? 0)} Token /{' '}
                          {formatCount(totals?.requests ?? 0)} 个请求
                        </p>
                      </div>
                      <div className="fg-usage-ranges" role="group" aria-label="统计区间">
                        {USAGE_RANGE_OPTIONS.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            className={`fg-usage-range${range === option.value ? ' is-active' : ''}`}
                            aria-pressed={range === option.value}
                            onClick={() => {
                              if (range === option.value) return;
                              setRange(option.value);
                              setSelectedDate(null);
                              setSelectedGroup(null);
                            }}
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </header>

                    {loading ? (
                      <div
                        className="fg-usage-loading"
                        role="status"
                        aria-live="polite"
                        aria-busy="true"
                      >
                        <span className="fg-cs-sr">正在加载用量统计…</span>
                        <div className="fg-usage-skeleton" aria-hidden="true">
                          {Array.from({ length: 8 }).map((_, index) => (
                            <span key={index} />
                          ))}
                        </div>
                      </div>
                    ) : error ? (
                      <PageErrorState
                        className="fg-cs-usageerror"
                        title="用量数据加载失败"
                        message={error}
                        onRetry={() => {
                          setLoading(true);
                          setError(null);
                          setRetryNonce((value) => value + 1);
                        }}
                      />
                    ) : report && totals ? (
                      totals.requests === 0 ? (
                        <div className="fg-usage-empty">
                          <span className="fg-usage-emptyico">
                            <Icon name="bar-chart-2" size={22} />
                          </span>
                          <b>{rangeLabel}还没有调用记录</b>
                          <span>
                            完成一次通过模型服务的对话、检索或连接测试后，这里会自动汇总。
                          </span>
                          <button
                            type="button"
                            className="btn btn-primary fg-cs-primarybtn"
                            onClick={() => router.push('/')}
                          >
                            发起对话
                          </button>
                        </div>
                      ) : (
                        <>
                          <section className="fg-usage-section is-overview" aria-label="概览">
                            <div className="fg-usage-metrics">
                              <MetricCard
                                label="总成本"
                                value={formatCost(totals.estimated_cost)}
                                caption={costCaption}
                                trend={trendCost}
                                placeholder={costMissing ? '¥—' : undefined}
                              />
                              <MetricCard
                                label="请求数"
                                value={formatCount(totals.requests)}
                                caption={`其中失败 ${formatCount(totals.failed_requests)} 次`}
                                trend={trendRequests}
                              />
                              <MetricCard
                                label="总 Token 数"
                                value={formatTokens(totals.total_tokens)}
                                caption={`输入 ${formatTokens(totals.prompt_tokens)} / 输出 ${formatTokens(
                                  totals.completion_tokens,
                                )}`}
                                trend={trendTokens}
                              />
                              <MetricCard
                                label="缓存命中率"
                                value={
                                  totals.cache_reported && totals.prompt_tokens > 0
                                    ? formatPercent(totals.cache_hit_rate)
                                    : '—'
                                }
                                caption={
                                  totals.cache_reported
                                    ? `命中 ${formatTokens(totals.cached_tokens)} / 输入 ${formatTokens(
                                        totals.prompt_tokens,
                                      )}`
                                    : '上游未返回缓存计量'
                                }
                                placeholder={totals.cache_reported ? undefined : '—'}
                              />
                              <MetricCard
                                label="活跃天数"
                                value={formatCount(totals.active_days)}
                                unit="天"
                                caption={`最长连续 ${formatCount(totals.max_streak)} 天`}
                              />
                              <MetricCard
                                label="高峰日"
                                value={formatTokens(totals.peak_day?.tokens ?? 0)}
                                caption={
                                  totals.peak_day
                                    ? formatDayLabel(totals.peak_day.date)
                                    : '暂无用量'
                                }
                              />
                              <MetricCard
                                label="用量最高模型"
                                value={totals.top_model?.model ?? '—'}
                                caption={
                                  totals.top_model
                                    ? `${formatTokens(totals.top_model.tokens)} Token`
                                    : '暂无用量'
                                }
                              />
                              <MetricCard
                                label="日均"
                                value={formatTokens(totals.daily_avg_tokens)}
                                caption={`${formatCount(totals.daily_avg_requests)} 个请求 / 天`}
                              />
                            </div>
                          </section>
                          {report.unpriced_models.length > 0 ? (
                            <div className="fg-usage-unpriced" id="fgUsageUnpriced">
                              <Icon name="circle-alert" size={14} />
                              <span>
                                {formatCount(report.unpriced_models.length)}{' '}
                                个模型未配置单价，成本按 0 记：
                              </span>
                              {report.unpriced_models.map((model) => (
                                <button
                                  key={model.id || model.name}
                                  type="button"
                                  className="fg-usage-unpricedlink"
                                  onClick={() =>
                                    router.push(
                                      model.id
                                        ? `/ai-services?model=${encodeURIComponent(model.id)}`
                                        : '/ai-services',
                                    )
                                  }
                                >
                                  {model.name}
                                </button>
                              ))}
                            </div>
                          ) : null}

                          <section className="fg-usage-section" aria-label="每日活动">
                            <div className="fg-usage-sectionhead is-stacked">
                              <div>
                                <h2>每日活动</h2>
                                <p>按天展示用量强度，颜色越深表示当天用得越多</p>
                              </div>
                              <div className="fg-usage-toggle" role="group" aria-label="热力图指标">
                                {(
                                  [
                                    { value: 'tokens', label: 'Token' },
                                    { value: 'cost', label: '成本' },
                                  ] as const
                                ).map((option) => (
                                  <button
                                    key={option.value}
                                    type="button"
                                    className={`fg-usage-togglebtn${
                                      heatMetric === option.value ? ' is-active' : ''
                                    }`}
                                    aria-pressed={heatMetric === option.value}
                                    onClick={() => setHeatMetric(option.value)}
                                  >
                                    {option.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <Heatmap
                              columns={heatmap.columns}
                              max={heatmap.max}
                              metric={heatMetric}
                              selectedDate={selectedDate}
                              onSelect={(date) => {
                                if (selectedDate === date) {
                                  setSelectedDate(null);
                                  setSelectedGroup(null);
                                  return;
                                }
                                if (report) {
                                  const wider = rangeCoveringDate(date, range, report.until);
                                  if (wider) setRange(wider);
                                }
                                setSelectedDate(date);
                                setSelectedGroup(null);
                              }}
                            />
                            {selectedDate ? (
                              <div className="fg-usage-drill">
                                <span>已下钻到 {formatDayLabel(selectedDate)}</span>
                                <button type="button" onClick={() => setSelectedDate(null)}>
                                  清除日期筛选
                                </button>
                              </div>
                            ) : null}
                          </section>

                          <section className="fg-usage-section" aria-label="分析">
                            <div className="fg-usage-sectionhead">
                              <div>
                                <h2>分析</h2>
                                <p>按分组与时间粒度拆分用量，点击图例可筛选请求明细</p>
                              </div>
                              <div
                                className="fg-usage-charttabs"
                                role="group"
                                aria-label="图表类型"
                              >
                                {(
                                  [
                                    { value: 'bar', label: '柱状图' },
                                    { value: 'line', label: '折线图' },
                                    { value: 'pie', label: '饼图' },
                                  ] as const
                                ).map((option) => (
                                  <button
                                    key={option.value}
                                    type="button"
                                    className={`fg-usage-charttab${
                                      chartType === option.value ? ' is-active' : ''
                                    }`}
                                    aria-pressed={chartType === option.value}
                                    onClick={() => setChartType(option.value)}
                                  >
                                    {option.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="fg-usage-filters">
                              <label className="fg-usage-select">
                                <span>分组</span>
                                <select
                                  aria-label="分组维度"
                                  value={dimension}
                                  onChange={(event) => {
                                    setDimension(event.target.value as UsageDimension);
                                    setSelectedGroup(null);
                                  }}
                                >
                                  {USAGE_DIMENSION_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>
                                      {option.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="fg-usage-select">
                                <span>指标</span>
                                <select
                                  aria-label="分析指标"
                                  value={metric}
                                  onChange={(event) => setMetric(event.target.value as UsageMetric)}
                                >
                                  {USAGE_METRIC_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>
                                      {option.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="fg-usage-select">
                                <span>粒度</span>
                                <select
                                  aria-label="时间粒度"
                                  value={granularity}
                                  onChange={(event) =>
                                    setGranularity(event.target.value as UsageGranularity)
                                  }
                                >
                                  {USAGE_GRANULARITY_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>
                                      {option.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>
                            <div className="fg-usage-chartwrap">
                              <AnalysisChart result={analysis} chart={chartType} metric={metric} />
                            </div>
                            {chartType !== 'pie' && analysis.groups.length > 0 ? (
                              <ul className="fg-usage-legend is-inline">
                                {analysis.groups.map((group, index) => (
                                  <li key={group.key}>
                                    <button
                                      type="button"
                                      className={`fg-usage-legendsel${
                                        selectedGroup === group.key ? ' is-active' : ''
                                      }`}
                                      onClick={() =>
                                        setSelectedGroup((current) =>
                                          current === group.key ? null : group.key,
                                        )
                                      }
                                    >
                                      <i
                                        style={{
                                          background: GROUP_COLORS[index % GROUP_COLORS.length],
                                        }}
                                        aria-hidden="true"
                                      />
                                      <span className="fg-usage-legendlabel">{group.label}</span>
                                      <span className="fg-usage-legendvalue">
                                        {formatMetricValue(
                                          analysis.totalsByGroup[index] ?? 0,
                                          metric,
                                        )}
                                      </span>
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </section>

                          <section className="fg-usage-section" aria-label="请求明细">
                            <div className="fg-usage-sectionhead">
                              <div>
                                <h2>
                                  请求
                                  {selectedDate || selectedGroup ? (
                                    <span className="fg-usage-filterchip">
                                      {selectedDate ? formatDayLabel(selectedDate) : null}
                                      {selectedDate && selectedGroup ? ' · ' : null}
                                      {selectedGroup ?? null}
                                      <button
                                        type="button"
                                        aria-label="清除筛选"
                                        onClick={() => {
                                          setSelectedDate(null);
                                          setSelectedGroup(null);
                                        }}
                                      >
                                        ×
                                      </button>
                                    </span>
                                  ) : null}
                                </h2>
                                <p>
                                  共 {formatCount(visibleRequests.length)} 条
                                  {report.requests.length >= 200 ? '（仅展示最近 200 条）' : ''}
                                </p>
                              </div>
                            </div>
                            {visibleRequests.length === 0 ? (
                              <p className="fg-usage-reqempty">当前筛选条件下没有请求记录。</p>
                            ) : (
                              <div className="fg-usage-tablewrap">
                                <table className="fg-usage-table">
                                  <thead>
                                    <tr>
                                      <th>时间</th>
                                      <th>模型</th>
                                      <th>类型</th>
                                      <th>状态</th>
                                      <th className="num">Token</th>
                                      <th className="num">成本</th>
                                      <th className="num">延迟</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {visibleRequests.slice(0, 100).map((row) => (
                                      <tr key={row.id}>
                                        <td>{formatDateTime(row.created_at)}</td>
                                        <td>
                                          <span className="fg-usage-model">{row.model}</span>
                                        </td>
                                        <td>{formatOperation(row.operation)}</td>
                                        <td>
                                          <span
                                            className={`fg-usage-status${
                                              row.status === 'failed' ? ' is-failed' : ''
                                            }`}
                                          >
                                            {row.status === 'failed' ? '失败' : '成功'}
                                          </span>
                                        </td>
                                        <td className="num">{formatCount(row.total_tokens)}</td>
                                        <td className="num">{formatCost(row.cost)}</td>
                                        <td className="num">
                                          {row.latency_ms === null ? '—' : `${row.latency_ms} ms`}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                            <p className="fg-usage-note">
                              <Icon name="info" size={13} />
                              <span>
                                数据来自本工作区真实调用记录；成本按模型单价折算，与服务商账单可能存在差异。
                              </span>
                            </p>
                          </section>
                        </>
                      )
                    ) : null}
                  </section>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
