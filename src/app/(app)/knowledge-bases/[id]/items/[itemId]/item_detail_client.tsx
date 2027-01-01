'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Modal } from '@/components/ui/modal';
import { NoticeStrip } from '@/components/ui/notice_strip';
import { useToast } from '@/components/ui/toast';
import { apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  buildChunkIndexDrafts,
  buildNewChunkIndexPayload,
  diffChunkIndexDrafts,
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
  supplementalIndexKindLabel,
  validateChunkIndexDrafts,
} from '@/lib/ui/kb_detail';
import type {
  ChunkIndexDraft,
  ChunkItem,
  DocumentItem,
  KnowledgeBaseDetailItem,
} from '@/lib/ui/kb_detail';
import {
  IMPORT_MAX_IMAGE_BYTES,
  buildImportPayload,
  importUiParamsFromParseConfig,
  validateRetrainParams,
} from '@/lib/ui/kb_import';
import type { ImportUiParams } from '@/lib/ui/kb_import';
import {
  MAX_CHUNK_IMAGE_FILES,
  MAX_CHUNK_INDEXES_PER_CHUNK,
  MAX_CHUNK_LIST_SIZE,
} from '@/lib/shared/chunk_limits';
import { chunkListMaxPage, parseChunkListPage } from '@/lib/ui/chunk_paging';
import {
  formatChunkCharCount,
  formatChunkTokenCount,
  type ChunkTokenCountCarrier,
} from '@/lib/ui/chunk_card';
import { RetrainParamsForm } from './retrain_params_form';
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

interface ChunkCreateResult {
  items: ChunkItem[];
  indexes: ChunkItem[];
  chunk_count: number;
}

interface ChunkDeleteResult {
  chunk_count: number;
}

interface ImageDraft {
  id: string;
  file: File;
  url: string;
}

const CHUNK_STATUS_META: Record<ChunkItem['index_status'], { label: string; className: string }> = {
  indexed: { label: '已索引', className: 'indexed' },
  pending: { label: '索引中', className: 'indexing' },
  stale: { label: '待重建', className: 'rebuild' },
  failed: { label: '索引失败', className: 'error' },
};

const INDEX_TYPE_LABELS: Record<string, string> = {
  default: '默认索引',
  custom: '自定义索引',
  summary: '摘要索引',
  question: '推测问题索引',
};

const CHUNK_PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 280;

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

function splitQaText(text: string): [string, string] {
  const newline = text.indexOf('\n');
  if (newline > 0) {
    return [text.slice(0, newline), text.slice(newline + 1)];
  }
  return [text, ''];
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
  const [supplementalTotal, setSupplementalTotal] = useState<number | null>(null);
  const [listTotal, setListTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [page, setPage] = useState(1);
  const [loadedPage, setLoadedPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [chunkLoading, setChunkLoading] = useState(false);
  const [chunkError, setChunkError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [focusChunk] = useState<string | null>(initialChunk);

  // Data edit / create modal
  const [editOpen, setEditOpen] = useState(false);
  const [editChunkId, setEditChunkId] = useState<string | null>(null);
  const [editTab, setEditTab] = useState<EditTab>('chunk');
  const [editText, setEditText] = useState('');
  const [editQuestion, setEditQuestion] = useState('');
  const [editAnswer, setEditAnswer] = useState('');
  const [editDrafts, setEditDrafts] = useState<ChunkIndexDraft[]>([]);
  const [editFolded, setEditFolded] = useState<Record<string, boolean>>({});
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Inline chunk delete confirm
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Image insert modal
  const [imageOpen, setImageOpen] = useState(false);
  const [imageItems, setImageItems] = useState<ImageDraft[]>([]);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const imageSeqRef = useRef(0);

  // Raw content modal
  const [rawOpen, setRawOpen] = useState(false);
  // Retrain modal
  const [retrainOpen, setRetrainOpen] = useState(false);
  const [retrainBusy, setRetrainBusy] = useState(false);
  const [retrainError, setRetrainError] = useState<string | null>(null);
  const [retrainParams, setRetrainParams] = useState<ImportUiParams>(() =>
    importUiParamsFromParseConfig({}),
  );

  const listRef = useRef<HTMLDivElement | null>(null);
  const focusDoneRef = useRef(false);
  const editDoneRef = useRef(false);
  const draftSeqRef = useRef(0);
  const chunkSeqRef = useRef(0);
  const pendingFocusRef = useRef<string | null>(initialChunk);

  const load = useCallback(async () => {
    setStatus('loading');
    setErrorMessage(null);
    try {
      const [kbPayload, docPayload] = await Promise.all([
        apiRequest<KnowledgeBaseDetailItem>(`/api/v1/knowledge-bases/${encodeURIComponent(kbId)}`),
        apiRequest<DocumentDetail>(`/api/v1/documents/${encodeURIComponent(itemId)}`),
      ]);
      setKb(kbPayload);
      setDoc(docPayload);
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

  // Revoke pending image object URLs when leaving the page.
  useEffect(() => {
    return () => {
      setImageItems((items) => {
        for (const item of items) URL.revokeObjectURL(item.url);
        return items;
      });
    };
  }, []);

  // 搜索输入防抖：服务端关键词搜索，关键词变化回到第 1 页。
  useEffect(() => {
    if (status !== 'ready') return;
    const next = query.trim();
    if (next === searchTerm) return;
    const timer = window.setTimeout(
      () => {
        setSearchTerm(next);
        setPage(1);
      },
      next.length > 0 ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => window.clearTimeout(timer);
  }, [query, searchTerm, status]);

  // 服务端分页 + 关键词搜索：仅拉取当前页，深链 focus_chunk_id 首请求定位目标所在页。
  useEffect(() => {
    if (status !== 'ready') return;
    const seq = chunkSeqRef.current + 1;
    chunkSeqRef.current = seq;
    let cancelled = false;
    const run = async () => {
      setChunkLoading(true);
      setChunkError(null);
      const focus = pendingFocusRef.current;
      pendingFocusRef.current = null;
      let handoff = false;
      try {
        const payload = await apiRequest<unknown>(
          `/api/v1/documents/${encodeURIComponent(itemId)}/chunks${buildQuery({
            page,
            page_size: CHUNK_PAGE_SIZE,
            ...(searchTerm ? { q: searchTerm } : {}),
            ...(focus ? { focus_chunk_id: focus } : {}),
          })}`,
        );
        if (cancelled || seq !== chunkSeqRef.current) return;
        const parsed = parseChunkListPage(payload);
        const serverPage = parsed.pagination.page;
        if (page > 1 && parsed.items.length === 0) {
          const lastPage = chunkListMaxPage(parsed.total, CHUNK_PAGE_SIZE);
          if (lastPage !== page) {
            handoff = true;
            setChunks([]);
            setSupplementalIndexes([]);
            setListTotal(parsed.total);
            setTruncated(parsed.truncated);
            setPage(lastPage);
            return;
          }
        }
        if (serverPage !== page) {
          handoff = true;
          setPage(serverPage);
          return;
        }
        setChunks(parsed.items);
        setSupplementalIndexes(parsed.indexes);
        setListTotal(parsed.total);
        setTruncated(parsed.truncated);
        setLoadedPage(serverPage);
        setSupplementalTotal(parsed.indexTotal ?? parsed.indexes.length);
      } catch (error) {
        if (cancelled || seq !== chunkSeqRef.current) return;
        setChunkError(getApiErrorMessage(error, '分块列表加载失败，请稍后重试'));
      } finally {
        if (!cancelled && seq === chunkSeqRef.current && !handoff) setChunkLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [status, page, searchTerm, reloadKey, itemId]);

  const indexesByChunk = useMemo(
    () => groupSupplementalIndexes(chunks, supplementalIndexes),
    [chunks, supplementalIndexes],
  );
  const layerCounts = documentLayerCounts(
    doc ? documentChunkCount(doc) : 0,
    supplementalTotal ?? supplementalIndexes.length,
  );
  const maxPage = chunkListMaxPage(listTotal, CHUNK_PAGE_SIZE);
  const refreshChunks = () => setReloadKey((key) => key + 1);
  const goToPage = (nextPage: number) => {
    if (chunkLoading) return;
    const clamped = Math.min(Math.max(1, nextPage), maxPage);
    if (clamped !== page) setPage(clamped);
  };
  const afterChunkCountChange = (nextCount: number) => {
    setDoc((prev) => (prev ? { ...prev, chunk_count: nextCount } : prev));
    if (!searchTerm) {
      const lastPage = chunkListMaxPage(nextCount, CHUNK_PAGE_SIZE);
      if (lastPage !== page) {
        setPage(lastPage);
        return;
      }
    }
    refreshChunks();
  };
  const editChunk = editChunkId ? (chunks.find((chunk) => chunk.id === editChunkId) ?? null) : null;
  const editOriginalIndexes = editChunk ? (indexesByChunk[editChunk.id] ?? []) : [];
  const editIndexCount = editChunkId ? 1 + editDrafts.length : editDrafts.length;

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
    const [question, answer] = splitQaText(chunk.text);
    setEditQuestion(question);
    setEditAnswer(answer);
    setEditDrafts(buildChunkIndexDrafts(indexesByChunk[chunk.id] ?? []));
    setEditFolded({});
    setEditTab('chunk');
    setEditError(null);
    setEditOpen(true);
  };

  const openCreateChunk = () => {
    if (doc && doc.status !== 'indexed') {
      showToast('资料处理中，暂不可新增数据', 'error');
      return;
    }
    setEditChunkId(null);
    setEditText('');
    setEditQuestion('');
    setEditAnswer('');
    setEditDrafts([]);
    setEditFolded({});
    setEditTab('chunk');
    setEditError(null);
    setEditOpen(true);
  };

  const openImageInsert = () => {
    if (doc && doc.status !== 'indexed') {
      showToast('资料处理中，暂不可新增图片', 'error');
      return;
    }
    setImageItems([]);
    setImageError(null);
    setImageOpen(true);
  };

  const closeImageInsert = () => {
    if (imageBusy) return;
    for (const item of imageItems) URL.revokeObjectURL(item.url);
    setImageItems([]);
    setImageOpen(false);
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

  const addIndexDraft = () => {
    if (editDrafts.length >= MAX_CHUNK_INDEXES_PER_CHUNK) {
      setEditError(`每个分块最多 ${MAX_CHUNK_INDEXES_PER_CHUNK} 个自定义索引`);
      return;
    }
    draftSeqRef.current += 1;
    setEditError(null);
    setEditDrafts((prev) => [
      ...prev,
      {
        key: `draft-${draftSeqRef.current}`,
        id: null,
        type: 'custom',
        text: '',
      },
    ]);
  };

  const removeIndexDraft = (key: string) => {
    setEditDrafts((prev) => prev.filter((draft) => draft.key !== key));
  };

  const updateIndexDraft = (key: string, text: string) => {
    setEditDrafts((prev) => prev.map((draft) => (draft.key === key ? { ...draft, text } : draft)));
  };

  const toggleIndexFold = (key: string) => {
    setEditFolded((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const saveChunk = async () => {
    if (editSaving || !doc) return;
    let nextText = '';
    if (isImage) {
      nextText = editText.trim();
      if (!nextText) {
        setEditError('请填写图片描述');
        return;
      }
    } else if (editTab === 'qa') {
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
    } else {
      nextText = editText.trim();
      if (!nextText) {
        setEditError('请填写内容');
        return;
      }
    }

    if (editChunkId) {
      const draftError = validateChunkIndexDrafts(editOriginalIndexes, editDrafts);
      if (draftError) {
        setEditError(draftError);
        return;
      }
      if (!editChunk) {
        setEditError('数据不存在或已被删除');
        return;
      }
    }

    setEditSaving(true);
    setEditError(null);
    try {
      if (!editChunkId) {
        const indexes = buildNewChunkIndexPayload(editDrafts);
        const result = await apiRequest<ChunkCreateResult>(
          `/api/v1/documents/${encodeURIComponent(doc.id)}/chunks`,
          {
            method: 'POST',
            body: { text: nextText, indexes },
          },
        );
        setEditOpen(false);
        showToast('新增成功', 'success');
        afterChunkCountChange(result.chunk_count);
        return;
      }

      const diff = diffChunkIndexDrafts(editOriginalIndexes, editDrafts);
      if (editChunk && nextText !== editChunk.text) {
        await apiRequest<ChunkItem>(`/api/v1/chunks/${encodeURIComponent(editChunkId)}`, {
          method: 'PATCH',
          body: { text: nextText },
        });
      }
      for (const indexId of diff.deletes) {
        await apiRequest<ChunkDeleteResult>(
          `/api/v1/chunks/${encodeURIComponent(editChunkId)}/indexes/${encodeURIComponent(indexId)}`,
          { method: 'DELETE' },
        );
      }
      for (const item of diff.updates) {
        await apiRequest<ChunkItem>(
          `/api/v1/chunks/${encodeURIComponent(editChunkId)}/indexes/${encodeURIComponent(item.id)}`,
          { method: 'PATCH', body: { text: item.text } },
        );
      }
      for (const item of diff.creates) {
        await apiRequest<ChunkItem>(`/api/v1/chunks/${encodeURIComponent(editChunkId)}/indexes`, {
          method: 'POST',
          body: { type: item.type, text: item.text },
        });
      }
      setEditOpen(false);
      showToast('更新成功', 'success');
      refreshChunks();
    } catch (error) {
      setEditError(getApiErrorMessage(error, '保存失败，请稍后重试'));
    } finally {
      setEditSaving(false);
    }
  };

  const deleteChunk = async (chunk: ChunkItem) => {
    if (deletingId) return;
    setDeletingId(chunk.id);
    try {
      const result = await apiRequest<ChunkDeleteResult>(
        `/api/v1/chunks/${encodeURIComponent(chunk.id)}`,
        { method: 'DELETE' },
      );
      setDeleteConfirmId(null);
      if (editOpen && editChunkId === chunk.id) setEditOpen(false);
      showToast('删除成功', 'success');
      afterChunkCountChange(result.chunk_count);
    } catch (error) {
      showToast(getApiErrorMessage(error, '删除失败，请稍后重试'), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const handleImagePick = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImageError(null);
    const next: ImageDraft[] = [];
    for (const file of Array.from(fileList)) {
      if (!/\.(jpe?g|png)$/i.test(file.name)) {
        setImageError('支持 .jpg, .jpeg, .png 类型文件');
        continue;
      }
      if (file.size > IMPORT_MAX_IMAGE_BYTES) {
        setImageError('单张图片不能超过 10 MB');
        continue;
      }
      if (imageItems.length + next.length >= MAX_CHUNK_IMAGE_FILES) {
        setImageError(`单次最多新增 ${MAX_CHUNK_IMAGE_FILES} 张图片`);
        break;
      }
      imageSeqRef.current += 1;
      next.push({
        id: `img-${imageSeqRef.current}`,
        file,
        url: URL.createObjectURL(file),
      });
    }
    if (next.length > 0) setImageItems((prev) => [...prev, ...next]);
  };

  const removeImageDraft = (id: string) => {
    setImageItems((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((item) => item.id !== id);
    });
  };

  const confirmInsertImages = async () => {
    if (imageBusy || !doc || imageItems.length === 0) return;
    setImageBusy(true);
    setImageError(null);
    try {
      const form = new FormData();
      for (const item of imageItems) {
        form.append('files', item.file, item.file.name);
      }
      const result = await apiRequest<ChunkCreateResult>(
        `/api/v1/documents/${encodeURIComponent(doc.id)}/chunks`,
        { method: 'POST', body: form },
      );
      for (const item of imageItems) URL.revokeObjectURL(item.url);
      setImageItems([]);
      setImageOpen(false);
      showToast('图片已插入', 'success');
      afterChunkCountChange(result.chunk_count);
    } catch (error) {
      setImageError(getApiErrorMessage(error, '新增图片失败，请稍后重试'));
    } finally {
      setImageBusy(false);
    }
  };

  const openRetrain = () => {
    if (!doc) return;
    setRetrainParams(importUiParamsFromParseConfig(doc.parse_config));
    setRetrainError(null);
    setRetrainOpen(true);
  };

  const submitRetrain = async () => {
    if (retrainBusy) return;
    const validation = validateRetrainParams(retrainParams);
    if (validation) {
      setRetrainError(validation);
      return;
    }
    setRetrainBusy(true);
    setRetrainError(null);
    try {
      await apiRequest<unknown>(`/api/v1/documents/${encodeURIComponent(itemId)}/reindex`, {
        method: 'POST',
        body: buildImportPayload(retrainParams),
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
  const defaultIndexText = isImage
    ? editText
    : editTab === 'qa'
      ? `${editQuestion}${editAnswer ? `\n${editAnswer}` : ''}`
      : editText;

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
            <button type="button" className="fgd-btn" onClick={openRetrain}>
              <Icon name="settings" size={14} />
              <span>调整训练参数</span>
            </button>
            <button
              type="button"
              className="fgd-btn primary"
              onClick={() => (isImage ? openImageInsert() : openCreateChunk())}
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

        {truncated ? (
          <div className={styles.chunkNotice}>
            <NoticeStrip tone="info" className={styles.chunkNoticeStrip}>
              共 {listTotal} 组数据，已截断：当前仅展示前 {MAX_CHUNK_LIST_SIZE}{' '}
              组，使用下方分页或搜索查看其余内容。
            </NoticeStrip>
          </div>
        ) : null}

        <div
          className={`fgd-list${chunkLoading && chunks.length > 0 ? ` ${styles.chunkListBusy}` : ''}`}
          id="fgDataList"
          ref={listRef}
          aria-busy={chunkLoading}
        >
          {chunkError ? (
            <div className="fgd-empty" role="alert">
              <Icon name="circle-alert" size={24} />
              <span>{chunkError}</span>
              <button type="button" className="fgd-btn" onClick={refreshChunks}>
                重试
              </button>
            </div>
          ) : chunkLoading && chunks.length === 0 ? (
            <div className="fgd-empty">
              <span className="spinner" aria-hidden="true" />
              <span>正在加载数据…</span>
            </div>
          ) : chunks.length === 0 ? (
            <div className="fgd-empty">
              <Icon name={searchTerm ? 'search' : 'inbox'} size={24} />
              <span>{searchTerm ? '没有找到相关数据' : '这个集合还没有数据~'}</span>
            </div>
          ) : null}
          {!chunkError &&
            chunks.map((chunk, index) => {
              const st = CHUNK_STATUS_META[chunk.index_status] ?? CHUNK_STATUS_META.indexed;
              const focused = focusChunk === chunk.id;
              const supplemental = indexesByChunk[chunk.id] ?? [];
              const tokenLabel = formatChunkTokenCount(
                (chunk as ChunkItem & ChunkTokenCountCarrier).token_count,
              );
              return (
                <div
                  key={chunk.id}
                  className={`fgd-card${focused ? ' fgd-card-focus' : ''}`}
                  data-chunk-id={chunk.id}
                >
                  <button
                    type="button"
                    className={styles.cardButton}
                    onClick={() => openEdit(chunk)}
                  >
                    <div className="fgd-card-top">
                      <span className="fgd-card-meta">
                        #{(loadedPage - 1) * CHUNK_PAGE_SIZE + index + 1} &nbsp; ID:{chunk.id}
                      </span>
                      <span className={`fgd-status ${st.className}`}>{st.label}</span>
                    </div>
                    <div className="fgd-card-content">
                      {chunk.text ? chunk.text : <span>（空内容）</span>}
                    </div>
                  </button>
                  <div className="fgd-card-foot">
                    <span className="fgd-card-token">
                      {formatChunkCharCount(chunk.text)}
                      {tokenLabel ? ` · ${tokenLabel}` : ''}
                    </span>
                    <button
                      type="button"
                      className="fgd-card-del"
                      title="删除"
                      aria-label="删除"
                      disabled={deletingId === chunk.id}
                      onClick={(event) => {
                        event.stopPropagation();
                        setDeleteConfirmId(chunk.id);
                      }}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                  {deleteConfirmId === chunk.id ? (
                    <div className="fgd-delpop" onClick={(event) => event.stopPropagation()}>
                      <span>确认删除该数据？</span>
                      <button
                        type="button"
                        className="danger"
                        disabled={deletingId === chunk.id}
                        onClick={() => void deleteChunk(chunk)}
                      >
                        确认
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === chunk.id}
                        onClick={() => setDeleteConfirmId(null)}
                      >
                        取消
                      </button>
                    </div>
                  ) : null}
                  {supplemental.length > 0 ? (
                    <details className={`${styles.indexes} fgd-card-indexes`}>
                      <summary className={`${styles.indexesSummary} fgd-card-indexes-summary`}>
                        补充索引 {supplemental.length} 组
                      </summary>
                      <div className={styles.indexesBody}>
                        {supplemental.map((item) => (
                          <div className={styles.readonlyIndex} key={item.id}>
                            <div className={styles.readonlyHead}>
                              <span className="fgd-index-title">
                                {supplementalIndexKindLabel(item.metadata) ?? '补充索引'}
                              </span>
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
        </div>

        {!chunkError && listTotal > CHUNK_PAGE_SIZE ? (
          <div className={styles.chunkPaginationWrap}>
            <div className="fg-coll-pagination">
              <span className="fg-pager-total">总数: {listTotal}</span>
              <div className="fg-pager">
                <button
                  type="button"
                  aria-label="第一页"
                  disabled={chunkLoading || page <= 1}
                  onClick={() => goToPage(1)}
                >
                  «
                </button>
                <button
                  type="button"
                  aria-label="上一页"
                  disabled={chunkLoading || page <= 1}
                  onClick={() => goToPage(page - 1)}
                >
                  ‹
                </button>
                <span className="fg-pager-num">{page}</span>
                <span className="fg-pager-sep">/</span>
                <span className="fg-pager-max">{maxPage}</span>
                <button
                  type="button"
                  aria-label="下一页"
                  disabled={chunkLoading || page >= maxPage}
                  onClick={() => goToPage(page + 1)}
                >
                  ›
                </button>
                <button
                  type="button"
                  aria-label="最后一页"
                  disabled={chunkLoading || page >= maxPage}
                  onClick={() => goToPage(maxPage)}
                >
                  »
                </button>
              </div>
              <span className="fg-pager-size">
                <b>{CHUNK_PAGE_SIZE}</b> / 页
              </span>
            </div>
          </div>
        ) : null}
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
                  const [q, a] = splitQaText(editText);
                  setEditQuestion(q);
                  setEditAnswer(a);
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
              <span>数据索引({editIndexCount})</span>
              <button
                type="button"
                className="fgd-add"
                disabled={editDrafts.length >= MAX_CHUNK_INDEXES_PER_CHUNK}
                title={
                  editDrafts.length >= MAX_CHUNK_INDEXES_PER_CHUNK
                    ? `每个分块最多 ${MAX_CHUNK_INDEXES_PER_CHUNK} 个自定义索引`
                    : '新增索引'
                }
                onClick={addIndexDraft}
              >
                <Icon name="plus" size={14} />
                <span>新增</span>
              </button>
            </div>
            <div className="fgd-index-list">
              {editChunkId ? (
                <div className="fgd-index-card">
                  <div className="fgd-index-head">
                    <span className="fgd-index-title">默认索引</span>
                    {editIndexCount > 1 ? (
                      <span className="fgd-index-actions">
                        <button
                          type="button"
                          className="fgd-index-btn fold"
                          title={editFolded.default ? '展开' : '折叠'}
                          aria-label={editFolded.default ? '展开' : '折叠'}
                          onClick={() => toggleIndexFold('default')}
                        >
                          <Icon
                            name={editFolded.default ? 'chevron-down' : 'chevron-up'}
                            size={14}
                          />
                        </button>
                      </span>
                    ) : null}
                  </div>
                  {editFolded.default ? null : <textarea readOnly value={defaultIndexText} />}
                </div>
              ) : null}
              {editDrafts.map((draft) => {
                const folded = Boolean(editFolded[draft.key]);
                const label = INDEX_TYPE_LABELS[draft.type] ?? '自定义索引';
                return (
                  <div className="fgd-index-card" key={draft.key}>
                    <div className="fgd-index-head">
                      <span className="fgd-index-title">{label}</span>
                      <span className="fgd-index-actions">
                        {editIndexCount > 1 ? (
                          <button
                            type="button"
                            className="fgd-index-btn fold"
                            title={folded ? '展开' : '折叠'}
                            aria-label={folded ? '展开' : '折叠'}
                            onClick={() => toggleIndexFold(draft.key)}
                          >
                            <Icon name={folded ? 'chevron-down' : 'chevron-up'} size={14} />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="fgd-index-btn"
                          title="删除"
                          aria-label="删除索引"
                          onClick={() => removeIndexDraft(draft.key)}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </span>
                    </div>
                    {folded ? null : (
                      <textarea
                        placeholder="输入索引文本内容"
                        value={draft.text}
                        onChange={(event) => updateIndexDraft(draft.key, event.target.value)}
                      />
                    )}
                  </div>
                );
              })}
              {!editChunkId && editDrafts.length === 0 ? (
                <div
                  style={{ fontSize: 12, color: 'var(--color-text-subtle)', padding: '8px 2px' }}
                >
                  暂无索引，点击「新增」添加自定义索引
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={imageOpen}
        title="新增图片"
        panelClassName={`fg-modal ${styles.insertModal}`}
        onClose={closeImageInsert}
        hideClose={imageBusy}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={imageBusy}
              onClick={closeImageInsert}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-primary"
              disabled={imageBusy || imageItems.length === 0}
              onClick={() => void confirmInsertImages()}
            >
              {imageBusy ? '上传中…' : '确认'}
            </button>
          </>
        }
      >
        <div className={styles.insertBody}>
          <label
            className={styles.dropzone}
            htmlFor="fgdInsertImagesInput"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              handleImagePick(event.dataTransfer.files);
            }}
          >
            <Icon name="upload" size={26} />
            <b className={styles.dropText}>点击或拖动文件到此处上传</b>
            <span className={styles.dropHint}>支持 .jpg, .jpeg, .png 类型文件</span>
          </label>
          <input
            ref={imageInputRef}
            id="fgdInsertImagesInput"
            type="file"
            accept=".jpg,.jpeg,.png"
            multiple
            hidden
            onChange={(event) => {
              handleImagePick(event.target.files);
              event.target.value = '';
            }}
          />
          {imageItems.length > 0 ? (
            <div className={styles.thumbs}>
              {imageItems.map((item) => (
                <div className={styles.thumb} key={item.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.url} alt={item.file.name} />
                  <button
                    type="button"
                    className={styles.thumbRemove}
                    title="移除"
                    aria-label="移除"
                    onClick={() => removeImageDraft(item.id)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {imageError ? (
            <p className="kb-form-error" role="alert" style={{ marginTop: 8 }}>
              {imageError}
            </p>
          ) : null}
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
        panelClassName="fg-modal fg-modal-lg"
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
        <div className={styles.retrainBody}>
          <p className="fg-confirm-text" style={{ marginBottom: 12 }}>
            按当前资料已保存的解析与分块参数回填，可修改后重新索引；已有分块在重建完成前仍可检索。
          </p>
          <RetrainParamsForm params={retrainParams} onChange={setRetrainParams} />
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
