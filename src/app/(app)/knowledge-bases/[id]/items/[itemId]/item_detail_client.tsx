'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  documentChunkCount,
  documentLayerCounts,
  documentProcessingModeLabel,
  documentRawTextLength,
  documentStatusMeta,
  fileIconKind,
  formatByteSize,
  formatDetailDate,
  groupSupplementalIndexes,
  isSupplementalIndexMetadata,
  parseChunkPage,
  supplementalIndexKindLabel,
} from '@/lib/ui/kb_detail';
import type { ChunkItem, DocumentItem, KnowledgeBaseDetailItem } from '@/lib/ui/kb_detail';
import styles from './item_detail_client.module.css';

interface ItemDetailClientProps {
  kbId: string;
  itemId: string;
  initialChunk?: string | null;
  initialEdit?: boolean;
}

type LoadStatus = 'loading' | 'ready' | 'error';

interface DocumentDetail extends DocumentItem {
  raw_text?: string | null;
}

type EditTab = 'chunk' | 'qa';

const CHUNK_STATUS_META: Record<ChunkItem['index_status'], { label: string; className: string }> = {
  indexed: { label: '已索引', className: 'indexed' },
  pending: { label: '索引中', className: 'indexing' },
  stale: { label: '待重建', className: 'rebuild' },
  failed: { label: '索引失败', className: 'error' },
};

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

function sourceLabel(source: DocumentItem['source']): string {
  if (source === 'url') return '网址导入';
  if (source === 'custom_text') return '自定义文本';
  return '本地上传';
}

function itemIconName(
  format: string,
  name: string,
): 'file-text' | 'file-spreadsheet' | 'file-image' | 'presentation' | 'globe' {
  const kind = fileIconKind(format, name);
  if (kind === 'sheet') return 'file-spreadsheet';
  if (kind === 'image') return 'file-image';
  if (kind === 'web') return 'globe';
  return 'file-text';
}

function docStatusClass(status: DocumentItem['status']): string {
  if (status === 'failed') return 'error';
  if (status === 'pending' || status === 'processing') return 'indexing';
  return 'indexed';
}

/** Document detail view aligned with prototype #/knowledge-bases/:id/items/:itemId. */
export function ItemDetailClient({
  kbId,
  itemId,
  initialChunk = null,
  initialEdit = false,
}: ItemDetailClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [kb, setKb] = useState<KnowledgeBaseDetailItem | null>(null);
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [supplementalIndexes, setSupplementalIndexes] = useState<ChunkItem[]>([]);
  const [dataTotal, setDataTotal] = useState<number | null>(null);
  const [supplementalTotal, setSupplementalTotal] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [focusChunk] = useState<string | null>(initialChunk);

  // Edit chunk modal
  const [editOpen, setEditOpen] = useState(false);
  const [editChunkId, setEditChunkId] = useState<string | null>(null);
  const [editTab, setEditTab] = useState<EditTab>('chunk');
  const [editText, setEditText] = useState('');
  const [editQuestion, setEditQuestion] = useState('');
  const [editAnswer, setEditAnswer] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Raw content modal
  const [rawOpen, setRawOpen] = useState(false);
  // Retrain modal
  const [retrainOpen, setRetrainOpen] = useState(false);
  const [retrainBusy, setRetrainBusy] = useState(false);
  const [retrainError, setRetrainError] = useState<string | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const focusDoneRef = useRef(false);
  const editDoneRef = useRef(false);

  const load = useCallback(async () => {
    setStatus('loading');
    setErrorMessage(null);
    try {
      const [kbPayload, docPayload] = await Promise.all([
        apiRequest<KnowledgeBaseDetailItem>(`/api/v1/knowledge-bases/${encodeURIComponent(kbId)}`),
        apiRequest<DocumentDetail>(`/api/v1/documents/${encodeURIComponent(itemId)}`),
      ]);
      const all: ChunkItem[] = [];
      const indexes: ChunkItem[] = [];
      const seenIndexIds = new Set<string>();
      let mainTotal: number | null = null;
      let indexTotal: number | null = null;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const payload = await apiRequest<unknown>(
          `/api/v1/documents/${encodeURIComponent(itemId)}/chunks${buildQuery({
            page,
            page_size: PAGE_SIZE,
          })}`,
        );
        const parsed = parseChunkPage(payload);
        all.push(...parsed.items);
        for (const item of parsed.indexes) {
          if (seenIndexIds.has(item.id)) continue;
          seenIndexIds.add(item.id);
          indexes.push(item);
        }
        if (page === 1) mainTotal = parsed.pagination.total;
        if (parsed.indexTotal !== null) indexTotal = parsed.indexTotal;
        if (!parsed.pagination.has_more) break;
      }
      setKb(kbPayload);
      setDoc(docPayload);
      setChunks(all);
      setSupplementalIndexes(indexes);
      setDataTotal(mainTotal ?? all.length);
      setSupplementalTotal(indexTotal ?? indexes.length);
      setStatus('ready');
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, '资料详情加载失败，请稍后重试'));
      setStatus('error');
    }
  }, [kbId, itemId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const filteredChunks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chunks;
    return chunks.filter(
      (chunk) => chunk.text.toLowerCase().includes(q) || chunk.id.toLowerCase().includes(q),
    );
  }, [chunks, query]);
  const indexesByChunk = useMemo(
    () => groupSupplementalIndexes(chunks, supplementalIndexes),
    [chunks, supplementalIndexes],
  );
  const layerCounts = documentLayerCounts(
    dataTotal ?? chunks.length,
    supplementalTotal ?? supplementalIndexes.length,
  );
  const editChunk = editChunkId ? (chunks.find((chunk) => chunk.id === editChunkId) ?? null) : null;
  const editIndexes = editChunk ? (indexesByChunk[editChunk.id] ?? []) : [];

  // Scroll to and highlight the ?chunk=<id> target once chunks are rendered.
  useEffect(() => {
    if (status !== 'ready' || !focusChunk || focusDoneRef.current) return;
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-chunk-id="${CSS.escape(focusChunk)}"]`,
    );
    if (!node) return;
    focusDoneRef.current = true;
    node.scrollIntoView({ block: 'center' });
  }, [status, focusChunk, chunks.length]);

  const rawTextLength = doc ? documentRawTextLength(doc) : 0;
  const chunkCount = doc ? documentChunkCount(doc) : 0;
  const processingModeLabel = documentProcessingModeLabel(doc);

  const openEdit = (chunk: ChunkItem) => {
    if (isSupplementalIndexMetadata(chunk.metadata)) return;
    if (chunk.index_status === 'pending') {
      showToast('数据索引中，暂不可更改', 'error');
      return;
    }
    setEditChunkId(chunk.id);
    setEditText(chunk.text);
    const newline = chunk.text.indexOf('\n');
    if (newline > 0) {
      setEditQuestion(chunk.text.slice(0, newline));
      setEditAnswer(chunk.text.slice(newline + 1));
    } else {
      setEditQuestion(chunk.text);
      setEditAnswer('');
    }
    setEditTab('chunk');
    setEditError(null);
    setEditOpen(true);
  };

  // 搜索结果「编辑数据」带 ?chunk=<id>&edit=1 进入时，定位后直接打开该分块编辑弹窗。
  useEffect(() => {
    if (!initialEdit || status !== 'ready' || editDoneRef.current) return;
    const target = focusChunk ? chunks.find((chunk) => chunk.id === focusChunk) : undefined;
    if (!target) return;
    editDoneRef.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    openEdit(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEdit, status, chunks, focusChunk]);

  const saveChunk = async () => {
    if (editSaving || !editChunkId) return;
    let nextText = '';
    if (editTab === 'chunk') {
      nextText = editText.trim();
      if (!nextText) {
        setEditError('请填写内容');
        return;
      }
    } else {
      const q = editQuestion.trim();
      const a = editAnswer.trim();
      if (!q) {
        setEditError('请填写问题');
        return;
      }
      if (!a) {
        setEditError('请填写答案');
        return;
      }
      nextText = `${q}\n${a}`;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      const updated = await apiRequest<ChunkItem>(
        `/api/v1/chunks/${encodeURIComponent(editChunkId)}`,
        { method: 'PATCH', body: { text: nextText } },
      );
      setChunks((prev) =>
        prev.map((chunk) =>
          chunk.id === editChunkId
            ? { ...chunk, ...updated, text: updated.text ?? nextText }
            : chunk,
        ),
      );
      setEditOpen(false);
      showToast('更新成功', 'success');
    } catch (error) {
      setEditError(getApiErrorMessage(error, '保存失败，请稍后重试'));
    } finally {
      setEditSaving(false);
    }
  };

  const submitRetrain = async () => {
    if (retrainBusy) return;
    setRetrainBusy(true);
    setRetrainError(null);
    try {
      await apiRequest<unknown>(`/api/v1/documents/${encodeURIComponent(itemId)}/reindex`, {
        method: 'POST',
        body: {},
      });
      setRetrainOpen(false);
      showToast('已加入重新索引队列', 'success');
      await load();
    } catch (error) {
      setRetrainError(getApiErrorMessage(error, '重新索引失败，请稍后重试'));
    } finally {
      setRetrainBusy(false);
    }
  };

  const backHref = `/knowledge-bases/${encodeURIComponent(kbId)}`;
  const isImage = doc ? doc.doc_type === 'image' : false;

  if (status === 'loading') {
    return (
      <div className="fg-item-detail">
        <div className="fg-kb-main">
          <div className="fg-coll-empty">
            <span className="spinner" aria-hidden="true" />
            <b>正在加载资料详情…</b>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'error' || !doc || !kb) {
    return (
      <div className="fg-item-detail">
        <div className="fg-kb-main">
          <div className="fg-coll-empty">
            <Icon name="circle-alert" size={36} />
            <b>{errorMessage ?? '资料不存在或已删除'}</b>
            <button type="button" className="fg-btn-default" onClick={() => void load()}>
              重试
            </button>
            <button type="button" className="fg-btn-default" onClick={() => router.push(backHref)}>
              返回知识库
            </button>
          </div>
        </div>
      </div>
    );
  }

  const statusMeta = documentStatusMeta(doc.status);

  return (
    <div className="fg-item-detail">
      <div className="fg-kb-main">
        <div className="fgd-nav">
          <button
            type="button"
            className="fgd-back"
            title={kb.name}
            onClick={() => router.push(backHref)}
          >
            <span className="fgd-roundback">
              <Icon name="arrow-left" size={14} />
            </span>
            <span>返回</span>
          </button>
        </div>

        <div className="fgd-head">
          <div className="fgd-head-left">
            <span style={{ display: 'inline-flex', color: 'var(--color-text-variant)' }}>
              <Icon name={isImage ? 'image' : itemIconName(doc.format, doc.name)} size={18} />
            </span>
            <span title={doc.name}>{doc.name}</span>
          </div>
          <div className="fgd-head-actions">
            <a
              className="fgd-btn"
              href={`/api/v1/documents/${encodeURIComponent(doc.id)}/chunks/export`}
              download
            >
              <Icon name="download" size={14} />
              <span>导出分块</span>
            </a>
            <button
              type="button"
              className="fgd-btn"
              onClick={() => {
                setRetrainError(null);
                setRetrainOpen(true);
              }}
            >
              <Icon name="settings" size={14} />
              <span>调整训练参数</span>
            </button>
            <button
              type="button"
              className="fgd-btn primary"
              title={
                isImage
                  ? '当前版本暂不支持在资料详情中新增图片'
                  : '当前版本暂不支持在资料详情中新增分块'
              }
              onClick={() =>
                showToast(
                  isImage
                    ? '当前版本暂不支持在资料详情中新增图片，请在知识库中上传'
                    : '当前版本暂不支持在资料详情中新增分块，请在知识库中上传资料',
                  'error',
                )
              }
            >
              <Icon name="plus" size={14} />
              <span>{isImage ? '新增图片' : '插入'}</span>
            </button>
          </div>
        </div>

        <div className="fgd-toolbar">
          <div className="fgd-toolbar-left">
            <div className="fgd-count">
              <Icon name="list" size={18} />
              <span>
                数据 {layerCounts.data} 组 / 索引 {layerCounts.indexes} 组
              </span>
            </div>
            <span className={`fgd-status fgd-train-tag ${docStatusClass(doc.status)}`}>
              <span className="dot" />
              <span>{statusMeta.label}</span>
            </span>
          </div>
          <div className="fgd-search">
            <span className="ico">
              <Icon name="search" size={14} />
            </span>
            <input
              type="text"
              placeholder="搜索相关数据"
              aria-label="搜索相关数据"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>

        <div className="fgd-list" id="fgDataList" ref={listRef}>
          {filteredChunks.length === 0 && chunks.length === 0 ? (
            <div className="fgd-empty">
              <Icon name="inbox" size={24} />
              <span>这个集合还没有数据~</span>
            </div>
          ) : null}
          {filteredChunks.map((chunk, index) => {
            const st = CHUNK_STATUS_META[chunk.index_status] ?? CHUNK_STATUS_META.indexed;
            const focused = focusChunk === chunk.id;
            const supplemental = indexesByChunk[chunk.id] ?? [];
            return (
              <div
                key={chunk.id}
                className={`fgd-card${focused ? ' fgd-card-focus' : ''}`}
                data-chunk-id={chunk.id}
              >
                <button type="button" className={styles.cardButton} onClick={() => openEdit(chunk)}>
                  <div className="fgd-card-top">
                    <span className="fgd-card-meta">
                      #{index + 1} &nbsp; ID:{chunk.id}
                    </span>
                    <span className={`fgd-status ${st.className}`}>{st.label}</span>
                  </div>
                  <div className="fgd-card-content">
                    {chunk.text ? chunk.text : <span>（空内容）</span>}
                  </div>
                  <div className="fgd-card-foot">
                    <span className="fgd-card-token">
                      <Icon name="file-text" size={12} /> {chunk.text.length}
                    </span>
                  </div>
                </button>
                {supplemental.length > 0 ? (
                  <details className={`${styles.indexes} fgd-card-indexes`}>
                    <summary className={`${styles.indexesSummary} fgd-card-indexes-summary`}>
                      补充索引 {supplemental.length} 组
                      <span className={styles.readonlyTag}>只读</span>
                    </summary>
                    <div className={styles.indexesBody}>
                      {supplemental.map((item) => (
                        <div className={styles.readonlyIndex} key={item.id}>
                          <div className={styles.readonlyHead}>
                            <span className="fgd-index-title">
                              {supplementalIndexKindLabel(item.metadata) ?? '补充索引'}
                            </span>
                            <span className={styles.readonlyTag}>只读</span>
                          </div>
                          <p className={styles.readonlyText}>{item.text}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>
            );
          })}
          {chunks.length > 0 && filteredChunks.length === 0 ? (
            <div className="fgd-empty">
              <Icon name="search" size={24} />
              <span>没有找到相关数据</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="fg-kb-right">
        <div className="fgd-meta-title">元数据</div>
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">集合 ID</div>
          <div className="fgd-meta-value">{doc.id}</div>
        </div>
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">数据来源</div>
          <div className="fgd-meta-value">{sourceLabel(doc.source)}</div>
        </div>
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">数据集名称</div>
          <div className="fgd-meta-value">{doc.name}</div>
        </div>
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">来源大小</div>
          <div className="fgd-meta-value">{formatByteSize(doc.size_bytes)}</div>
        </div>
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">创建时间</div>
          <div className="fgd-meta-value">{formatDetailDate(doc.created_at)}</div>
        </div>
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">更新时间</div>
          <div className="fgd-meta-value">{formatDetailDate(doc.updated_at)}</div>
        </div>
        {rawTextLength > 0 ? (
          <div className="fgd-meta-item">
            <div className="fgd-meta-label">原文长度</div>
            <div className="fgd-meta-value">{rawTextLength}</div>
          </div>
        ) : null}
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">分块数</div>
          <div className="fgd-meta-value">{chunkCount}</div>
        </div>
        <div className="fgd-meta-item">
          <div className="fgd-meta-label">处理模式</div>
          <div className="fgd-meta-value">{processingModeLabel}</div>
        </div>
        {doc.error_message ? (
          <div className="fgd-meta-item">
            <div className="fgd-meta-label">异常信息</div>
            <div className="fgd-meta-value" style={{ color: 'var(--color-text-danger)' }}>
              {doc.error_message}
            </div>
          </div>
        ) : null}
        <button type="button" className="fgd-meta-raw" onClick={() => setRawOpen(true)}>
          <Icon name="eye" size={15} />
          <span>查看原始内容</span>
        </button>
      </div>

      <Modal
        open={editOpen}
        title={doc.name}
        panelClassName="fg-modal fg-modal-lg fgd-edit-modal"
        onClose={() => !editSaving && setEditOpen(false)}
        hideClose={editSaving}
      >
        {!isImage ? (
          <div className="fgd-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={editTab === 'chunk'}
              className={`fgd-tab${editTab === 'chunk' ? ' active' : ''}`}
              onClick={() => {
                if (editTab === 'qa') {
                  setEditText(editQuestion + (editAnswer ? `\n${editAnswer}` : ''));
                  setEditError(null);
                }
                setEditTab('chunk');
              }}
            >
              常规模式
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editTab === 'qa'}
              className={`fgd-tab${editTab === 'qa' ? ' active' : ''}`}
              onClick={() => {
                if (editTab === 'chunk') {
                  const nl = editText.indexOf('\n');
                  if (nl > 0) {
                    setEditQuestion(editText.slice(0, nl));
                    setEditAnswer(editText.slice(nl + 1));
                  } else {
                    setEditQuestion(editText);
                    setEditAnswer('');
                  }
                  setEditError(null);
                }
                setEditTab('qa');
              }}
            >
              QA 模式
            </button>
          </div>
        ) : null}
        <div className="fgd-cols">
          <div className="fgd-left">
            {isImage ? (
              <div className="fgd-field">
                <label>
                  <span>图片描述</span>
                  <span className="fgd-req">*</span>
                </label>
                <textarea
                  placeholder="请输入图片的描述内容"
                  value={editText}
                  onChange={(event) => setEditText(event.target.value)}
                />
              </div>
            ) : editTab === 'qa' ? (
              <>
                <div className="fgd-field">
                  <label>
                    <span>问题</span>
                    <span className="fgd-req">*</span>
                  </label>
                  <textarea
                    placeholder="请输入问题"
                    value={editQuestion}
                    onChange={(event) => setEditQuestion(event.target.value)}
                  />
                </div>
                <div className="fgd-field">
                  <label>
                    <span>答案</span>
                    <span className="fgd-req">*</span>
                  </label>
                  <textarea
                    placeholder="请输入答案"
                    value={editAnswer}
                    onChange={(event) => setEditAnswer(event.target.value)}
                  />
                </div>
              </>
            ) : (
              <div className="fgd-field">
                <label>
                  <span>内容</span>
                  <span className="fgd-req">*</span>
                </label>
                <textarea
                  placeholder="请输入内容"
                  value={editText}
                  onChange={(event) => setEditText(event.target.value)}
                />
              </div>
            )}
            <button
              type="button"
              className="fgd-update"
              disabled={editSaving}
              onClick={() => void saveChunk()}
            >
              <span>{editSaving ? '更新中…' : '更新索引'}</span>
              <Icon name="chevron-right" size={16} />
            </button>
            {editError ? (
              <p className="kb-form-error" role="alert" style={{ marginTop: 8 }}>
                {editError}
              </p>
            ) : null}
          </div>
          <div className="fgd-right">
            <div className="fgd-right-head">
              <span>数据索引({editChunkId ? 1 + editIndexes.length : 0})</span>
              <button
                type="button"
                className="fgd-add"
                disabled
                title="当前版本暂不支持新增自定义索引"
              >
                <Icon name="plus" size={14} />
                <span>新增</span>
              </button>
            </div>
            <div className="fgd-index-list">
              {editChunkId ? (
                <div className="fgd-index-card">
                  <div className="fgd-index-head">
                    <span className="fgd-index-title">默认</span>
                  </div>
                  <textarea
                    readOnly
                    value={
                      editTab === 'qa'
                        ? `${editQuestion}${editAnswer ? `\n${editAnswer}` : ''}`
                        : editText
                    }
                  />
                </div>
              ) : (
                <div
                  style={{ fontSize: 12, color: 'var(--color-text-subtle)', padding: '8px 2px' }}
                >
                  暂无索引
                </div>
              )}
              {editChunkId
                ? editIndexes.map((item) => (
                    <div className={`fgd-index-card ${styles.readonlyIndex}`} key={item.id}>
                      <div className="fgd-index-head">
                        <span className="fgd-index-title">
                          {supplementalIndexKindLabel(item.metadata) ?? '补充索引'}
                        </span>
                        <span className={styles.readonlyTag}>只读</span>
                      </div>
                      <p className={styles.readonlyText}>{item.text}</p>
                    </div>
                  ))
                : null}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={rawOpen}
        title="原始内容"
        panelClassName="fg-modal fg-modal-lg"
        onClose={() => setRawOpen(false)}
        footer={
          <button type="button" className="fg-btn-default" onClick={() => setRawOpen(false)}>
            关闭
          </button>
        }
      >
        {doc.raw_text ? (
          <pre className="fgd-raw-text">{doc.raw_text}</pre>
        ) : (
          <div className="fg-coll-empty">
            <Icon name="file-text" size={32} />
            <b>暂无原始文本内容</b>
            <span>
              {isImage
                ? '图片资料以图像文件保存，无文本内容可预览'
                : '该资料的原始文本未被保留，可查看分块内容或导出分块'}
            </span>
          </div>
        )}
      </Modal>

      <Modal
        open={retrainOpen}
        title="调整训练参数"
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => !retrainBusy && setRetrainOpen(false)}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={retrainBusy}
              onClick={() => setRetrainOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-primary"
              disabled={retrainBusy}
              onClick={() => void submitRetrain()}
            >
              {retrainBusy ? '提交中…' : '重新索引'}
            </button>
          </>
        }
      >
        <div className="fg-modal-plain">
          <p className="fg-confirm-text">
            当前版本资料解析与分块参数由系统统一配置，暂不支持按资料单独调整。
          </p>
          <p className="fg-del-warn">
            如需按最新配置重新生成分块与向量索引，可对当前资料执行重新索引；已有分块在重建完成前仍可检索。
          </p>
          {retrainError ? (
            <p className="kb-form-error" role="alert" style={{ marginTop: 8 }}>
              {retrainError}
            </p>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
