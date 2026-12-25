'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import { itemFileVisual } from '@/lib/ui/knowledge_items';
import {
  buildDocumentMetaFields,
  chunkStatusInfo,
  countChunkChars,
  documentStatusInfo,
  parseChunkPage,
  parseDocumentDetail,
  parseImportJob,
  shortChunkId,
  type ChunkItem,
  type DocumentDetail,
  type ImportJobLite,
} from '@/lib/ui/knowledge_item_detail';
import { validateTagInput } from '@/lib/ui/knowledge_items';

interface KnowledgeItemDetailClientProps {
  documentId: string;
  initialJobId: string | null;
}

interface ChunkDraft {
  chunk: ChunkItem;
  text: string;
  enabled: boolean;
  tags: string;
}

type LoadStatus = 'loading' | 'ready' | 'error';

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

/** Knowledge-item detail (UI-07): real chunk list, editing, stale/rebuild polling. */
export function KnowledgeItemDetailClient({
  documentId,
  initialJobId,
}: KnowledgeItemDetailClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [query, setQuery] = useState('');
  const [job, setJob] = useState<ImportJobLite | null>(null);
  const [draft, setDraft] = useState<ChunkDraft | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [chunkNotice, setChunkNotice] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const jobIdRef = useRef<string | null>(initialJobId);

  const loadAll = useCallback(
    async (showLoading: boolean) => {
      const seq = ++requestSeq.current;
      if (showLoading) setStatus('loading');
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
        if (seq !== requestSeq.current) return;
        const parsedDoc = parseDocumentDetail(docPayload);
        setDoc(parsedDoc);
        setChunks(chunkItems);
        setNotFound(false);
        setLoadError(null);
        setStatus('ready');
      } catch (error) {
        if (seq !== requestSeq.current) return;
        if (error instanceof ApiError && error.status === 404) {
          setNotFound(true);
          setStatus('error');
          return;
        }
        setLoadError(getApiErrorMessage(error));
        setStatus('error');
      }
    },
    [documentId],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadAll(true), 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  const jobActive =
    job !== null &&
    (job.status === 'queued' || job.status === 'running' || job.status === 'pending');
  const docActive = doc !== null && (doc.status === 'pending' || doc.status === 'processing');
  const chunksActive = chunks.some(
    (chunk) => chunk.index_status === 'stale' || chunk.index_status === 'pending',
  );

  // Real polling: document processing, chunk rebuilds and tracked reindex jobs.
  useEffect(() => {
    if (!jobIdRef.current || job) return;
    let cancelled = false;
    const pollJob = async () => {
      try {
        const payload = await apiRequest<unknown>(`/api/v1/import-jobs/${jobIdRef.current}`);
        if (cancelled) return;
        setJob(parseImportJob(payload));
      } catch {
        // Keep the detail page usable even if job polling fails transiently.
      }
    };
    const timer = window.setTimeout(() => void pollJob(), 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [job]);

  useEffect(() => {
    if (!jobActive && !docActive && !chunksActive) return;
    let cancelled = false;
    const tick = async () => {
      try {
        if (jobActive && job) {
          const payload = await apiRequest<unknown>(`/api/v1/import-jobs/${job.id}`);
          if (cancelled) return;
          const nextJob = parseImportJob(payload);
          setJob(nextJob);
          if (!['queued', 'running', 'pending'].includes(nextJob.status)) {
            await loadAll(false);
            return;
          }
        }
        if (docActive || chunksActive) {
          const [docPayload, chunkItems] = await Promise.all([
            apiRequest<unknown>(`/api/v1/documents/${documentId}`),
            fetchAllChunks(documentId),
          ]);
          if (cancelled) return;
          setDoc(parseDocumentDetail(docPayload));
          setChunks(chunkItems);
        }
      } catch {
        // Transient polling failures are retried on the next interval.
      }
    };
    const timer = window.setInterval(() => void tick(), 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobActive, docActive, chunksActive, job, documentId, loadAll]);

  const visual = doc
    ? itemFileVisual(doc.format, doc.name)
    : { icon: 'file-text' as const, iconClass: '', fmt: 'FILE' };
  const docStatus = doc ? documentStatusInfo(doc.status) : { label: '', cls: 'ready' as const };
  const metaFields = useMemo(() => (doc ? buildDocumentMetaFields(doc) : []), [doc]);
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return chunks;
    return chunks.filter((chunk) => chunk.text.toLowerCase().includes(keyword));
  }, [chunks, query]);

  const goBack = () => {
    if (doc?.kb_id) {
      router.push(`/knowledge-bases/${doc.kb_id}`);
    } else {
      router.push('/knowledge-items');
    }
  };

  const exportChunks = () => {
    if (!doc) return;
    const payload = {
      document_id: doc.id,
      name: doc.name,
      exported_at: new Date().toISOString(),
      chunks: chunks.map((chunk) => ({
        chunk_index: chunk.chunk_index,
        text: chunk.text,
        enabled: chunk.enabled,
        tags: chunk.tags,
        index_status: chunk.index_status,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${doc.name}-chunks.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast(`已导出 ${chunks.length} 个分块`);
  };

  const downloadRawText = () => {
    if (!doc?.raw_text) return;
    const blob = new Blob([doc.raw_text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${doc.name.replace(/\.[^.]+$/, '')}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const openChunk = (chunk: ChunkItem) => {
    if (!doc) return;
    if (doc.status !== 'indexed') {
      setChunkNotice(
        doc.status === 'failed'
          ? '资料训练异常，暂不可编辑数据，请调整训练参数后重建索引'
          : '资料处理中，暂不可编辑数据，请等待训练完成',
      );
      return;
    }
    if (chunk.index_status === 'pending' || chunk.index_status === 'stale') {
      setChunkNotice('该数据仍在建立索引，暂不可编辑，请稍后重试');
      return;
    }
    if (chunk.index_status === 'failed') {
      setChunkNotice('该数据索引失败，暂不可编辑，请通过调整训练参数重建索引');
      return;
    }
    setChunkNotice(null);
    setDraftError(null);
    setDraft({
      chunk,
      text: chunk.text,
      enabled: chunk.enabled,
      tags: chunk.tags.join(', '),
    });
  };

  const submitDraft = async () => {
    if (!draft || saving) return;
    const text = draft.text.trim();
    if (!text) {
      setDraftError('分块文本不能为空');
      return;
    }
    if (text.length > 10000) {
      setDraftError('分块文本不能超过 10000 个字符');
      return;
    }
    const parsedTags = validateTagInput(draft.tags);
    if (!parsedTags.ok) {
      setDraftError(parsedTags.message);
      return;
    }
    setSaving(true);
    setDraftError(null);
    try {
      const updatedRaw = await apiRequest<unknown>(`/api/v1/chunks/${draft.chunk.id}`, {
        method: 'PATCH',
        body: { text, enabled: draft.enabled, tags: parsedTags.tags },
      });
      const parsed = parseChunkPage({
        items: [updatedRaw],
        pagination: { page: 1, page_size: 1, total: 1, has_more: false },
      });
      const updated = parsed.items[0];
      if (updated) {
        setChunks((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      }
      setDraft(null);
      if (updated?.index_status === 'stale') {
        showToast('已保存，正在重建索引');
      } else {
        showToast('更新数据成功');
      }
      await loadAll(false);
    } catch (error) {
      setDraftError(getApiErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  if (notFound) {
    return (
      <div className="fg-data-page" data-testid="item-detail-page">
        <div className="fg-data-main fg-data-missing">
          <div className="fg-data-empty">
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
      </div>
    );
  }

  return (
    <div className="fg-data-page" data-testid="item-detail-page">
      <div className="fg-data-main">
        <div className="fg-data-navbar">
          <button type="button" className="fg-data-back" onClick={goBack}>
            <span className="fg-data-roundback">
              <Icon name="arrow-left" size={16} />
            </span>
            <span>返回</span>
          </button>
        </div>
        <div className="fg-data-head">
          <div className="fg-data-source">
            {doc?.format === 'pdf' || doc?.format === 'docx' || doc?.format === 'doc' ? (
              <span className="fg-data-pdfico" aria-hidden="true">
                <svg viewBox="0 0 20 20" width="18" height="18">
                  <path
                    d="M5 1.8h7.2l4 4v10.4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3.8a2 2 0 0 1 2-2z"
                    fill="#fff"
                    stroke="#c9d4e4"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M12.2 1.8v3.4a1 1 0 0 0 1 1H17"
                    fill="#eef2f7"
                    stroke="#c9d4e4"
                    strokeWidth="1.2"
                  />
                  <rect
                    x="2.1"
                    y="8.3"
                    width="11.8"
                    height="7.4"
                    rx="1.5"
                    fill={doc.format === 'pdf' ? '#e53935' : '#1d4ed8'}
                  />
                  <text
                    x="8"
                    y="13.7"
                    textAnchor="middle"
                    fontSize={doc.format === 'pdf' ? '4.6' : '6.2'}
                    fontWeight="700"
                    fill="#fff"
                    fontFamily="Arial, sans-serif"
                  >
                    {doc.format === 'pdf' ? 'PDF' : 'W'}
                  </text>
                </svg>
              </span>
            ) : (
              <span className={`fg-data-fileico ${visual.iconClass}`}>
                <Icon name={visual.icon} size={15} />
              </span>
            )}
            <span title={doc?.name ?? ''}>{doc?.name ?? '加载中…'}</span>
          </div>
          <div className="fg-data-actions">
            <button type="button" className="fg-data-act" onClick={exportChunks} disabled={!doc}>
              导出分块
            </button>
            <button
              type="button"
              className="fg-data-act"
              onClick={() => {
                if (doc) router.push(`/knowledge-items/${doc.id}/reindex`);
              }}
              disabled={!doc}
            >
              调整训练参数
            </button>
            <button
              type="button"
              className="fg-data-act"
              disabled
              title="插入分块暂未开放"
              aria-label="插入分块，暂未开放"
            >
              插入
            </button>
          </div>
        </div>
        <div className="fg-data-divider" />
        <div className="fg-data-stats">
          <div className="left">
            <Icon name="list-filter" size={16} />
            <span>
              {chunks.length} 组数据, {chunks.length} 组索引
            </span>
            {doc && (
              <span
                className={`fg-data-traintag ${docStatus.cls}`}
                title={doc.error_message ?? undefined}
              >
                {docStatus.label}
              </span>
            )}
            {job && (
              <span className="fg-data-jobprog" data-testid="reindex-progress">
                重建进度 {Math.max(0, Math.min(100, job.progress))}%
                {job.status === 'failed'
                  ? ' · 失败'
                  : job.status === 'succeeded'
                    ? ' · 完成'
                    : ' · 处理中'}
              </span>
            )}
          </div>
          <div className="fg-data-search">
            <Icon name="search" size={14} />
            <input
              id="fgChunkSearch"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索相关数据"
            />
          </div>
        </div>
        {doc?.status === 'failed' && doc.error_message && (
          <div className="fg-data-errorbanner" role="alert">
            {doc.error_code ? `${doc.error_code}：` : ''}
            {doc.error_message}
          </div>
        )}
        {chunkNotice && (
          <div className="fg-data-errorbanner" role="alert" aria-live="assertive">
            {chunkNotice}
            <button
              type="button"
              className="fg-data-clearsearch"
              onClick={() => setChunkNotice(null)}
            >
              知道了
            </button>
          </div>
        )}
        {loadError && (
          <div className="fg-data-errorbanner" role="alert">
            {loadError}
            <button
              type="button"
              className="fg-data-clearsearch"
              onClick={() => void loadAll(true)}
            >
              重试
            </button>
          </div>
        )}
        <div className="fg-data-list">
          {status === 'loading' && (
            <div className="fg-data-empty">
              <span>加载中…</span>
            </div>
          )}
          {status === 'ready' && filtered.length === 0 && (
            <div className="fg-data-empty">
              <Icon name={query.trim() ? 'search' : 'inbox'} size={query.trim() ? 36 : 38} />
              <span>{query.trim() ? '没有找到匹配的数据' : '这个集合还没有数据~'}</span>
              {query.trim() && (
                <button type="button" className="fg-data-clearsearch" onClick={() => setQuery('')}>
                  清空搜索
                </button>
              )}
            </div>
          )}
          {status === 'ready' &&
            filtered.map((chunk, index) => {
              const chunkStatus = chunkStatusInfo(chunk);
              const chars = countChunkChars(chunk.text);
              return (
                <div
                  key={chunk.id}
                  className={`fg-data-card ${index % 2 === 1 ? 'alt' : ''} ${!chunk.enabled ? 'disabled' : ''}`}
                  data-chunk-id={chunk.id}
                  data-index-status={chunk.index_status}
                  role="button"
                  tabIndex={0}
                  onClick={() => openChunk(chunk)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openChunk(chunk);
                    }
                  }}
                >
                  <div className="fg-data-chip" title={chunk.id}>
                    <span className="no">#{index + 1}</span>
                    <span className="id">ID:{shortChunkId(chunk.id)}</span>
                  </div>
                  <span className={`fg-data-status ${chunkStatus.cls}`}>{chunkStatus.label}</span>
                  <div className="fg-data-text">{chunk.text}</div>
                  <div className="fg-data-foot">
                    <span className="fg-data-tokens">
                      <span className="fg-token-badge">T</span>
                      {chars}
                    </span>
                  </div>
                </div>
              );
            })}
        </div>
      </div>
      <aside className="fg-meta-pane">
        <h2>元数据</h2>
        {metaFields.map((field) => (
          <div className="fg-meta-field" key={field.label}>
            <div className="fg-meta-label">{field.label}</div>
            <div className="fg-meta-value">{field.value}</div>
          </div>
        ))}
        {doc?.raw_text !== null && doc?.raw_text !== undefined && (
          <button type="button" className="fg-raw-btn" onClick={downloadRawText}>
            <Icon name="arrow-down" size={15} />
            <span>下载文件</span>
          </button>
        )}
      </aside>

      <Modal
        open={draft !== null}
        title="编辑分块"
        size="wide"
        onClose={() => {
          if (!saving) setDraft(null);
        }}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              onClick={() => setDraft(null)}
              disabled={saving}
            >
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void submitDraft()}
              disabled={saving}
            >
              {saving ? '保存中…' : '更新索引 →'}
            </button>
          </>
        }
      >
        {draft && (
          <div className="fg-ce-form">
            <label className="fg-ce-label" htmlFor="fgCeText">
              <span className="req">*</span>内容
            </label>
            <textarea
              id="fgCeText"
              className="fg-ce-ta"
              value={draft.text}
              maxLength={10000}
              aria-invalid={Boolean(draftError)}
              aria-describedby={draftError ? 'fgCeError' : undefined}
              onChange={(event) => {
                setDraft({ ...draft, text: event.target.value });
                setDraftError(null);
              }}
              placeholder="请输入内容"
            />
            <div className="fg-ce-row">
              <label className="fg-ce-check">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
                />
                <span>启用该分块（参与检索）</span>
              </label>
              <span className="fg-ce-count">{draft.text.trim().length}/10000</span>
            </div>
            <label className="fg-ce-label" htmlFor="fgCeTags">
              标签
            </label>
            <input
              id="fgCeTags"
              className="fg-ce-input"
              value={draft.tags}
              onChange={(event) => setDraft({ ...draft, tags: event.target.value })}
              placeholder="多个标签用逗号分隔"
            />
            {draft.text.trim() !== draft.chunk.text && (
              <p className="fg-ce-hint">
                修改内容后，该分块会标记为待重建并暂时不参与检索，后台重新向量化后恢复。
              </p>
            )}
            {draftError && (
              <p id="fgCeError" className="fg-ce-error" role="alert">
                {draftError}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
