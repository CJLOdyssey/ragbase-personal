'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import { itemFileVisual } from '@/lib/ui/knowledge_items';
import {
  MAX_REINDEX_CHUNK_OVERLAP,
  MAX_REINDEX_CHUNK_SIZE,
  MIN_REINDEX_CHUNK_SIZE,
  systemDefaultReindexParams,
  parseChunkPage,
  parseDocumentDetail,
  previewReindexChunks,
  previewSourceText,
  validateReindexParams,
  type ChunkItem,
  type DocumentDetail,
  type ReindexParams,
} from '@/lib/ui/knowledge_item_detail';

interface KnowledgeItemReindexClientProps {
  documentId: string;
}

type LoadStatus = 'loading' | 'ready' | 'error';
type StepKey = 1 | 2 | 3;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHUNK_PAGE_SIZE = 100;

async function fetchAllChunks(documentId: string): Promise<ChunkItem[]> {
  const all: ChunkItem[] = [];
  for (let page = 1; page <= 50; page += 1) {
    const payload = await apiRequest<unknown>(
      `/api/v1/documents/${documentId}/chunks${buildQuery({ page, page_size: CHUNK_PAGE_SIZE })}`,
    );
    const parsed = parseChunkPage(payload);
    all.push(...parsed.items);
    if (!parsed.pagination.has_more) break;
  }
  return all;
}

/** Reindex flow (UI-07A): parameters → real preview → confirm and queue job. */
export function KnowledgeItemReindexClient({ documentId }: KnowledgeItemReindexClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [params, setParams] = useState<ReindexParams>({ chunk_size: 1000, chunk_overlap: 64 });
  const [step, setStep] = useState<StepKey>(1);
  const [customPanel, setCustomPanel] = useState(false);
  const [paramError, setParamError] = useState<string | null>(null);
  const [optionNotice, setOptionNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const idempotencyKeyRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!UUID_RE.test(documentId)) {
      setNotFound(true);
      setStatus('error');
      return;
    }
    try {
      const [docPayload, chunkItems] = await Promise.all([
        apiRequest<unknown>(`/api/v1/documents/${documentId}`),
        fetchAllChunks(documentId),
      ]);
      const parsedDoc = parseDocumentDetail(docPayload);
      setDoc(parsedDoc);
      setChunks(chunkItems);
      setParams(systemDefaultReindexParams());
      setStatus('ready');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setNotFound(true);
        setStatus('error');
        return;
      }
      setLoadError(getApiErrorMessage(error));
      setStatus('error');
    }
  }, [documentId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const visual = doc
    ? itemFileVisual(doc.format, doc.name)
    : { icon: 'file-text' as const, iconClass: '', fmt: 'FILE' };
  const source = useMemo(() => previewSourceText(doc ?? { raw_text: null }, chunks), [doc, chunks]);
  const preview = useMemo(() => previewReindexChunks(source.text, params), [source.text, params]);
  const previewError = useMemo(() => validateReindexParams(params), [params]);
  const processingBlocked =
    doc !== null && (doc.status === 'pending' || doc.status === 'processing');

  const goBack = () => {
    if (step > 1) {
      setStep((step - 1) as StepKey);
      return;
    }
    router.push(`/knowledge-items/${documentId}`);
  };

  const showUnsupported = () => {
    setOptionNotice('该参数暂未开放，当前仅支持分块存储，以及分块大小与重叠设置');
  };

  const updateParams = (patch: Partial<ReindexParams>) => {
    setParamError(null);
    setParams((current) => ({ ...current, ...patch }));
  };

  const nextFromSettings = () => {
    const error = validateReindexParams(params);
    if (error) {
      setParamError(error);
      return;
    }
    setStep(2);
  };

  const startReindex = async () => {
    if (submitting || submitLock.current || !doc) return;
    const error = validateReindexParams(params);
    if (error) {
      setParamError(error);
      setStep(1);
      return;
    }
    if (processingBlocked) {
      setParamError('资料正在处理中，请等待处理完成后再重新处理');
      setStep(1);
      return;
    }
    submitLock.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      }
      const jobPayload = await apiRequest<{ id?: unknown }>(
        `/api/v1/documents/${documentId}/reindex`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKeyRef.current },
          body: { chunk_size: params.chunk_size, chunk_overlap: params.chunk_overlap },
        },
      );
      const jobId = typeof jobPayload?.id === 'string' ? jobPayload.id : null;
      showToast('已开始重新处理，正在后台重建分块与索引');
      router.push(
        jobId
          ? `/knowledge-items/${documentId}?job=${encodeURIComponent(jobId)}`
          : `/knowledge-items/${documentId}`,
      );
    } catch (err) {
      setSubmitError(getApiErrorMessage(err));
      setSubmitting(false);
      submitLock.current = false;
    }
  };

  if (notFound) {
    return (
      <div className="reindex-page" data-testid="item-reindex-page">
        <div className="reindex-missing">
          <Icon name="inbox" size={38} />
          <span>资料不存在或已被删除</span>
          <button
            type="button"
            className="fg-data-clearsearch"
            onClick={() => router.push('/knowledge-items')}
          >
            返回资料列表
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="reindex-page" data-testid="item-reindex-page">
      <div className="reindex-head">
        <div className="item-back-row">
          <button type="button" className="circle-back" onClick={goBack} aria-label="返回">
            <Icon name="arrow-left" size={15} />
          </button>
          <button type="button" className="reindex-backlink" onClick={goBack}>
            返回
          </button>
        </div>
        <div className="reindex-title-row">
          <Icon name="file-text" size={19} />
          <h1>重新处理资料</h1>
          <span title={doc?.name ?? ''}>{doc?.name ?? ''}</span>
        </div>
      </div>
      <div className="reindex-scroll">
        <div className="reindex-inner">
          <div className="reindex-steps" aria-label="重新处理步骤">
            <div className={`ri-step ${step === 1 ? 'active' : 'done'}`}>
              <span className="ri-step-num">{step > 1 ? '✓' : '1'}</span>
              <span>参数设置</span>
            </div>
            <div className={`ri-step ${step === 2 ? 'active' : step > 2 ? 'done' : ''}`}>
              <span className="ri-step-num">{step > 2 ? '✓' : '2'}</span>
              <span>数据预览</span>
            </div>
            <div className={`ri-step ${step === 3 ? 'active' : ''}`}>
              <span className="ri-step-num">3</span>
              <span>确认处理</span>
            </div>
          </div>

          {status === 'loading' && <div className="ri-darkstate">加载中…</div>}
          {status === 'error' && loadError && (
            <div className="ri-darkstate" role="alert">
              {loadError}
              <button type="button" className="fg-data-clearsearch" onClick={() => void load()}>
                重试
              </button>
            </div>
          )}

          {status === 'ready' && step === 1 && (
            <div className="ri-panel v16-ri-panel">
              <p className="ri-desc">
                调整当前资料的数据处理参数并重新生成分块，会替换当前全部分块；不改动知识库默认参数。
              </p>
              <div className="v16-ri-form">
                <div className="fgi-pgroup">
                  <div className="fgi-plabel">处理方式</div>
                  <div className="fgi-modegrid">
                    <div className="fgi-optcard on">
                      <span className="fgi-radio on" />
                      <span className="fgi-opt-title">分块存储</span>
                      <span className="fgi-tip" title="将文本按分块参数重新切分并向量化">
                        <Icon name="info" size={13} />
                      </span>
                    </div>
                    <div
                      className="fgi-optcard ri-unsupported"
                      aria-disabled="true"
                      onClick={showUnsupported}
                    >
                      <span className="fgi-radio" />
                      <span className="fgi-opt-title">问答对提取</span>
                      <span className="fgi-tip" title="暂未开放">
                        <Icon name="info" size={13} />
                      </span>
                    </div>
                  </div>
                </div>

                <div className="fgi-pgroup">
                  <div className="fgi-plabel">
                    分块条件
                    <span className="fgi-tip" title="当前后端按分块大小对全部文本分块">
                      <Icon name="info" size={13} />
                    </span>
                  </div>
                  <div className="fgi-row gap8">
                    <div className="fgi-grow">
                      <span className="fgi-selwrap">
                        <select
                          className="fgi-select fgi-select-sm ri-disabled-control"
                          value="minSize"
                          aria-disabled="true"
                          onChange={() => undefined}
                        >
                          <option value="minSize">原文长度大于</option>
                        </select>
                        <span className="sel-chev">
                          <Icon name="chevron-down" size={14} />
                        </span>
                      </span>
                    </div>
                    <div className="fgi-condval">
                      <input
                        className="fgi-input fgi-input-sm ri-disabled-control"
                        type="number"
                        value={params.chunk_size}
                        aria-disabled="true"
                        readOnly
                      />
                    </div>
                  </div>
                </div>

                <div className="fgi-pgroup">
                  <div className="fgi-plabel">索引增强</div>
                  <div className="fgi-checkgrid">
                    <label
                      className="fgi-checkline ri-unsupported"
                      onClick={(event) => {
                        event.preventDefault();
                        showUnsupported();
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={false}
                        readOnly
                        aria-disabled="true"
                        tabIndex={-1}
                      />
                      <span>
                        将标题加入索引
                        <span className="fgi-tip" title="暂未开放">
                          <Icon name="info" size={13} />
                        </span>
                      </span>
                    </label>
                    <label
                      className="fgi-checkline ri-unsupported"
                      onClick={(event) => {
                        event.preventDefault();
                        showUnsupported();
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={false}
                        readOnly
                        aria-disabled="true"
                        tabIndex={-1}
                      />
                      <span>
                        自动生成补充索引
                        <span className="fgi-tip" title="暂未开放">
                          <Icon name="info" size={13} />
                        </span>
                      </span>
                    </label>
                  </div>
                </div>

                <div className="fgi-pgroup">
                  <div className="fgi-plabel">分块处理参数</div>
                  <div className="fgi-optstack">
                    <div
                      className={`fgi-optcard fgi-optwide ${!customPanel ? 'on' : ''}`}
                      onClick={() => {
                        setCustomPanel(false);
                        updateParams(systemDefaultReindexParams());
                      }}
                    >
                      <span className="fgi-radio" />
                      <span className="fgi-opt-text">
                        <b>默认</b>
                        <small>使用系统默认的参数和规则</small>
                      </span>
                    </div>
                    <div
                      className={`fgi-optcard fgi-optwide ${customPanel ? 'on' : ''}`}
                      onClick={() => setCustomPanel(true)}
                    >
                      <span className="fgi-radio" />
                      <span className="fgi-opt-text">
                        <b>自定义</b>
                        <small>自定义设置数据处理规则</small>
                      </span>
                    </div>
                  </div>
                  {customPanel && (
                    <div className="fgi-custom-panel ri-custom-panel">
                      <div className="fgi-cfield">
                        <label className="fgi-clabel" htmlFor="riChunkSize">
                          分块大小（{MIN_REINDEX_CHUNK_SIZE}–{MAX_REINDEX_CHUNK_SIZE}）
                        </label>
                        <input
                          id="riChunkSize"
                          className="fgi-input fgi-input-sm"
                          type="number"
                          min={MIN_REINDEX_CHUNK_SIZE}
                          max={MAX_REINDEX_CHUNK_SIZE}
                          step={100}
                          value={params.chunk_size}
                          onChange={(event) => {
                            const value = Number(event.target.value);
                            updateParams({
                              chunk_size: Number.isFinite(value) ? value : MIN_REINDEX_CHUNK_SIZE,
                            });
                          }}
                        />
                      </div>
                      <div className="fgi-cfield">
                        <label className="fgi-clabel" htmlFor="riChunkOverlap">
                          分块重叠（0–{MAX_REINDEX_CHUNK_OVERLAP}）
                        </label>
                        <input
                          id="riChunkOverlap"
                          className="fgi-input fgi-input-sm"
                          type="number"
                          min={0}
                          max={MAX_REINDEX_CHUNK_OVERLAP}
                          step={16}
                          value={params.chunk_overlap}
                          onChange={(event) => {
                            const value = Number(event.target.value);
                            updateParams({ chunk_overlap: Number.isFinite(value) ? value : 0 });
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
              {paramError && (
                <p className="ri-param-error" role="alert">
                  {paramError}
                </p>
              )}
              {optionNotice && !paramError && (
                <p className="ri-param-notice" role="status" aria-live="polite">
                  {optionNotice}
                </p>
              )}
            </div>
          )}

          {status === 'ready' && step === 2 && (
            <>
              {submitError && (
                <p className="ri-param-error" role="alert" aria-live="assertive">
                  {submitError}
                </p>
              )}
              <div className="ri-preview-panel">
                <div className="ri-preview-left">
                  <div className="ri-preview-file">
                    <Icon name={visual.icon} size={14} />
                    <span>{doc?.name}</span>
                  </div>
                  <p className="ri-preview-count">
                    按当前参数将生成 {preview.length} 个分块
                    {preview.length > 3 ? '（下面展示前 3 个）' : ''}。
                  </p>
                  {source.source === 'chunks' && (
                    <p className="ri-preview-note">
                      该来源未保存原始文本，预览基于当前分块文本；实际重建会重新解析源文件。
                    </p>
                  )}
                  {source.source === 'none' && (
                    <p className="ri-preview-note">
                      当前没有可用于预览的文本，可返回调整参数或重新导入文件。
                    </p>
                  )}
                  {previewError && (
                    <p className="ri-preview-note" role="alert">
                      {previewError}
                    </p>
                  )}
                </div>
                <div className="ri-preview-right">
                  {preview.slice(0, 3).map((text, index) => (
                    <div className="ri-preview-card" key={index}>
                      <div className="ri-preview-cardhead">
                        分块 {index + 1}（{text.length} 字）
                      </div>
                      <div className="ri-preview-cardtext">
                        {text.length > 220 ? `${text.slice(0, 220)}…` : text}
                      </div>
                    </div>
                  ))}
                  {preview.length === 0 && <div className="ri-preview-empty">暂无预览分块</div>}
                </div>
              </div>
            </>
          )}

          {status === 'ready' && step === 3 && (
            <div className="ri-confirm-panel">
              <p>即将重新处理 {doc?.name}：</p>
              <ul className="steps-list">
                <li>
                  当前 {chunks.length} 个分块将被新的 {preview.length} 个分块替换
                </li>
                <li>处理方式：分块存储</li>
                <li>知识库默认搜索参数不会变化，处理完成后立即生效</li>
              </ul>
              {processingBlocked && (
                <p className="ri-confirm-warn" role="alert">
                  资料正在处理中，暂不可重新处理。
                </p>
              )}
            </div>
          )}

          {status === 'ready' && (
            <div className="reindex-actions">
              {step < 3 ? (
                <>
                  <button type="button" className="ri-btn-light" onClick={goBack}>
                    {step === 1 ? '取消' : '上一步'}
                  </button>
                  <button
                    type="button"
                    className="ri-btn-primary"
                    onClick={step === 1 ? nextFromSettings : () => setStep(3)}
                  >
                    下一步
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="ri-btn-light"
                    onClick={goBack}
                    disabled={submitting}
                  >
                    上一步
                  </button>
                  <button
                    type="button"
                    className="ri-btn-primary"
                    onClick={() => void startReindex()}
                    disabled={submitting || processingBlocked}
                  >
                    {submitting ? '处理中…' : '开始重新处理'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
