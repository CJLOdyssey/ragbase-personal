'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { useToast } from '@/components/ui/toast';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  DEFAULT_USAGE_WINDOW,
  USAGE_WINDOW_OPTIONS,
  buildUsageSummaryPath,
  formatUsageGroupCount,
  formatUsageNumber,
  formatUsageOperation,
  formatUsageTimestamp,
  parseUsageSummary,
  usageTotalTokens,
} from '@/lib/ui/usage_page';
import type { UsageSummary, UsageWindowKey } from '@/lib/ui/usage_page';

interface UsageErrorState {
  message: string;
}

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
      <button type="button" className="fg-cs-navitem" onClick={() => router.push('/ai-services')}>
        <Icon name="layers" size={16} />
        <span>全部模型</span>
      </button>
      <button type="button" className="fg-cs-navitem active" id="fgAiNavUsage" aria-current="page">
        <Icon name="bar-chart-2" size={16} />
        <span>用量统计</span>
      </button>
    </nav>
  );
}

function FeatureCards() {
  return (
    <div className="rag-usage-features rag-fade">
      <div className="rag-usage-feat">
        <div className="fi">⌁</div>
        <b>自动记录</b>
        <p>每次通过模型服务发起的 AI 对话都会自动记录调用次数与 Token 估算。</p>
      </div>
      <div className="rag-usage-feat">
        <div className="fi">◎</div>
        <b>用量估算</b>
        <p>Token 按模型返回用量统计（约 1 Token ≈ 1.6 字符），数据仅在工作区可见。</p>
      </div>
      <div className="rag-usage-feat">
        <div className="fi">✦</div>
        <b>隐私优先</b>
        <p>不上传、不推算费用金额；内置统计开箱即用。</p>
      </div>
    </div>
  );
}

function UsageNote() {
  return (
    <div className="fg-cs-usagenote fg-usage-note">
      <Icon name="info" size={14} />
      <span>
        <b>统计口径：</b>
        记录工作区发起的 AI 调用，按服务商返回统计 Token（约 1 Token ≈ 1.6
        字符），可能与服务商账单存在差异；本页不展示、不推算费用金额。
      </span>
    </div>
  );
}

/** Usage dashboard backed by `/api/v1/usage/summary` with real window switching. */
export function UsageClient() {
  const router = useRouter();
  const { showToast } = useToast();
  const [windowKey, setWindowKey] = useState<UsageWindowKey>(DEFAULT_USAGE_WINDOW);
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<UsageErrorState | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = ++requestIdRef.current;
    (async () => {
      try {
        const payload = await apiRequest<unknown>(buildUsageSummaryPath(windowKey), {
          signal: controller.signal,
        });
        if (requestId !== requestIdRef.current || controller.signal.aborted) return;
        setSummary(parseUsageSummary(payload, windowKey));
        setLoading(false);
      } catch (caught) {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        setSummary(null);
        setError({ message: getApiErrorMessage(caught, '用量统计加载失败，请稍后重试') });
        setLoading(false);
      }
    })();
    return () => {
      requestIdRef.current += 1;
      controller.abort();
    };
  }, [retryNonce, windowKey]);

  const rows = summary?.breakdown ?? [];
  const hasRows = rows.length > 0;

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page fg-st-page fg-cs-page fg-cs-usagepage">
          <h1 className="fg-cs-sr">用量统计</h1>
          <div className="fg-st-scroll">
            <div className="fg-v9-single fg-ai-page">
              <div className="fg-cs-workspace has-single is-mobile-detail">
                {renderNav(router)}
                <div className="fg-cs-body">
                  <section
                    className="fg-cs-detail fg-cs-content fg-cs-usagecontent"
                    aria-label="用量统计"
                  >
                    <button
                      type="button"
                      className="fg-ai-backbtn"
                      onClick={() => router.push('/ai-services')}
                    >
                      <Icon name="chevron-left" size={15} />
                      <span>返回模型服务</span>
                    </button>
                    <div className="fg-cs-usagewrap" id="v7UsageCard">
                      <header className="fg-cs-usagehead">
                        <div className="fg-cs-usagetitle">
                          <h1>用量统计</h1>
                          <p>工作区内的模型调用与 Token 估算</p>
                        </div>
                        <label className="fg-usage-window">
                          <span className="fg-cs-sr">统计窗口</span>
                          <select
                            aria-label="统计窗口"
                            value={windowKey}
                            disabled={loading && summary !== null}
                            onChange={(event) => {
                              const next = event.target.value as UsageWindowKey;
                              if (USAGE_WINDOW_OPTIONS.some((option) => option.value === next)) {
                                setLoading(true);
                                setError(null);
                                setSummary(null);
                                setWindowKey(next);
                              }
                            }}
                          >
                            {USAGE_WINDOW_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                          <Icon name="chevron-down" size={12} />
                        </label>
                      </header>

                      {loading ? (
                        <div
                          className="fg-cs-usageloading"
                          role="status"
                          aria-live="polite"
                          aria-busy="true"
                        >
                          <span className="fg-cs-sr">正在加载用量统计…</span>
                          <div className="fg-usage-skeleton-stats" aria-hidden="true">
                            <span />
                            <span />
                            <span />
                            <span />
                          </div>
                          <div className="fg-usage-skeleton-lines" aria-hidden="true">
                            <span />
                            <span />
                            <span />
                          </div>
                        </div>
                      ) : error ? (
                        <div className="fg-cs-usageerror" role="alert">
                          <span className="ico" aria-hidden="true">
                            <Icon name="circle-alert" size={22} />
                          </span>
                          <b>用量数据加载失败</b>
                          <span>{error.message}</span>
                          <button
                            type="button"
                            className="btn fg-cs-primarybtn"
                            onClick={() => {
                              setLoading(true);
                              setError(null);
                              setRetryNonce((value) => value + 1);
                            }}
                          >
                            重新加载
                          </button>
                        </div>
                      ) : summary ? (
                        <>
                          {hasRows ? (
                            <section className="fg-cs-usagesummary" aria-label="用量汇总">
                              <div className="fg-usage-stat fg-cs-usagestat primary">
                                <div className="label">
                                  <span>调用次数</span>
                                </div>
                                <div className="value">
                                  {formatUsageNumber(summary.requests)}
                                  <small>次</small>
                                </div>
                              </div>
                              <div className="fg-usage-stat fg-cs-usagestat">
                                <div className="label">
                                  <span>总 Token（估算）</span>
                                </div>
                                <div className="value">
                                  {formatUsageNumber(usageTotalTokens(summary))}
                                  <small>Tokens</small>
                                </div>
                              </div>
                              <div className="fg-usage-stat fg-cs-usagestat">
                                <div className="label">
                                  <span>输入 Token（估算）</span>
                                </div>
                                <div className="value">
                                  {formatUsageNumber(summary.prompt_tokens)}
                                  <small>Tokens</small>
                                </div>
                              </div>
                              <div className="fg-usage-stat fg-cs-usagestat">
                                <div className="label">
                                  <span>输出 Token（估算）</span>
                                </div>
                                <div className="value">
                                  {formatUsageNumber(summary.completion_tokens)}
                                  <small>Tokens</small>
                                </div>
                              </div>
                            </section>
                          ) : null}
                          <section className="fg-cs-usageblock fg-usage-card" aria-label="模型明细">
                            {hasRows ? (
                              <>
                                <div className="fg-cs-usageblockhead">
                                  <div>
                                    <h2>模型明细</h2>
                                    <p>按场景与模型汇总</p>
                                  </div>
                                  <span className="fg-cs-usagecount">
                                    {formatUsageGroupCount(rows)}
                                  </span>
                                </div>
                                <div className="fg-cs-usagetablewrap fg-usage-tablescroll">
                                  <table className="fg-cs-usagetable fg-usage-table">
                                    <thead>
                                      <tr>
                                        <th>场景</th>
                                        <th>模型</th>
                                        <th className="num">调用次数</th>
                                        <th className="num">输入 Tokens（估算）</th>
                                        <th className="num">输出 Tokens（估算）</th>
                                        <th>最近调用</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {rows.map((row) => (
                                        <tr key={`${row.operation}:${row.model_name}`}>
                                          <td>
                                            <span>{formatUsageOperation(row.operation)}</span>
                                          </td>
                                          <td>
                                            <span className="fg-usage-model">{row.model_name}</span>
                                          </td>
                                          <td className="num">
                                            <span>{formatUsageNumber(row.calls)}</span>
                                          </td>
                                          <td className="num">
                                            <span>{formatUsageNumber(row.prompt_tokens)}</span>
                                          </td>
                                          <td className="num">
                                            <span>{formatUsageNumber(row.completion_tokens)}</span>
                                          </td>
                                          <td>
                                            <span>{formatUsageTimestamp(row.last_called_at)}</span>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </>
                            ) : (
                              <div className="fg-cs-usageempty fg-usage-empty">
                                <span className="ico">
                                  <Icon name="bar-chart" size={22} />
                                </span>
                                <b>还没有调用记录</b>
                                <span>
                                  完成一次通过模型服务的 AI 对话后，这里会自动记录调用次数与 Token
                                  估算。
                                </span>
                                <div className="fg-cs-usageemptyactions fg-usage-empty-actions">
                                  <button
                                    type="button"
                                    className="btn fg-cs-primarybtn"
                                    onClick={() => router.push('/')}
                                  >
                                    发起对话
                                  </button>
                                </div>
                              </div>
                            )}
                            {!hasRows ? <FeatureCards /> : null}
                            <UsageNote />
                            {hasRows ? (
                              <div className="fg-cs-usageactions fg-usage-actions">
                                <button
                                  type="button"
                                  className="btn fg-cs-usageclear"
                                  onClick={() =>
                                    showToast('清除用量记录暂未开放，当前保留真实用量数据')
                                  }
                                >
                                  <Icon name="trash" size={14} />
                                  <span>清除用量记录</span>
                                </button>
                              </div>
                            ) : null}
                          </section>
                        </>
                      ) : null}
                    </div>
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
