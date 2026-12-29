'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { NoticeStrip } from '@/components/ui/notice_strip';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  buildSearchRequestBody,
  childCollections,
  buildKnowledgeBaseModelPatch,
  resolveEmbeddingChunkLimit,
  resolveKbEmbeddingModelItem,
  documentStatusMeta,
  effectiveSearchConfig,
  fileIconKind,
  formatDetailDate,
  formatSearchDuration,
  hasActiveDocuments,
  normalizeSearchQuery,
  parseCollections,
  parseDocumentPage,
  parseSearchResponse,
  pushSearchHistory,
  resolveModelNames,
  resultExcerpt,
  searchModeLabel,
  sortDocuments,
  tokensEstimate,
  toggleId,
  validateSearchConfig,
} from '@/lib/ui/kb_detail';
import type {
  CollectionItem,
  DocumentItem,
  DocumentSortKey,
  KnowledgeBaseDetailItem,
  ModelListItem,
  SearchConfig,
  SearchHistoryEntry,
  SearchResponse,
  SortDirection,
} from '@/lib/ui/kb_detail';

interface KnowledgeBaseDetailClientProps {
  kbId: string;
}

interface BindingsState {
  chat: string | null;
  embedding: string | null;
  fallback_chat?: string | null;
}

interface FiltersState {
  query: string;
  folderId: string | null;
}

type ActiveTab = 'items' | 'search';

type DetailModal =
  | { type: 'none' }
  | { type: 'edit' }
  | { type: 'folder' }
  | { type: 'failed' }
  | { type: 'state'; documentId: string }
  | { type: 'searchcfg' }
  | { type: 'batch_delete' }
  | { type: 'batch_move' }
  | { type: 'row_rename'; documentId: string }
  | { type: 'row_move'; documentId: string }
  | { type: 'row_delete'; documentId: string }
  | { type: 'document'; documentId: string };

const POLL_INTERVAL_MS = 2500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function fileIconName(
  format: string,
  name: string,
): 'file-text' | 'file-spreadsheet' | 'file-image' | 'presentation' | 'globe' {
  const kind = fileIconKind(format, name);
  if (kind === 'sheet') return 'file-spreadsheet';
  if (kind === 'image') return 'file-image';
  if (kind === 'web') return 'globe';
  if (kind === 'pdf' || kind === 'doc' || kind === 'md') return 'file-text';
  return 'file-text';
}

function fileIconColor(format: string, name: string): string {
  const kind = fileIconKind(format, name);
  if (kind === 'pdf') return '#e5484d';
  if (kind === 'doc' || kind === 'web') return '#3370ff';
  if (kind === 'sheet' || kind === 'image') return '#00a870';
  if (kind === 'md') return '#3370ff';
  return '#64748b';
}

function OfficeFileIcon({
  format,
  name,
  size = 20,
}: {
  format: string;
  name: string;
  size?: number;
}) {
  const kind = fileIconKind(format, name);
  const paper = (
    <>
      <path
        d="M5.2 2.2h8.2l5 5V20a1.8 1.8 0 0 1-1.8 1.8H5.2A1.8 1.8 0 0 1 3.4 20V4a1.8 1.8 0 0 1 1.8-1.8Z"
        fill="#fff"
        stroke="#c3ccd9"
        strokeWidth="1"
      />
      <path
        d="M13.4 2.2v3.8a1.1 1.1 0 0 0 1.1 1.1h4.9"
        fill="#eaf0f8"
        stroke="#c3ccd9"
        strokeWidth="1"
      />
    </>
  );
  let body: ReactNode;
  if (kind === 'doc') {
    body = (
      <>
        {paper}
        <rect x="1.6" y="8.2" width="12.6" height="11.6" rx="2.2" fill="#185ABD" />
        <text
          x="7.9"
          y="16.4"
          textAnchor="middle"
          fontFamily="Segoe UI,Arial,sans-serif"
          fontSize="7.8"
          fontWeight="700"
          fill="#fff"
        >
          W
        </text>
      </>
    );
  } else if (kind === 'sheet') {
    body = (
      <>
        {paper}
        <rect x="1.6" y="8.2" width="12.6" height="11.6" rx="2.2" fill="#107C41" />
        <text
          x="7.9"
          y="16.4"
          textAnchor="middle"
          fontFamily="Segoe UI,Arial,sans-serif"
          fontSize="7.8"
          fontWeight="700"
          fill="#fff"
        >
          X
        </text>
      </>
    );
  } else if (kind === 'pdf') {
    body = (
      <>
        {paper}
        <rect x="1.6" y="8.2" width="14" height="11.6" rx="2.2" fill="#D93025" />
        <text
          x="8.6"
          y="16.1"
          textAnchor="middle"
          fontFamily="Segoe UI,Arial,sans-serif"
          fontSize="5.1"
          fontWeight="700"
          fill="#fff"
          letterSpacing=".3"
        >
          PDF
        </text>
      </>
    );
  } else if (kind === 'md') {
    body = (
      <>
        {paper}
        <path
          d="M7.6 17V10l2.7 3.4L13 10v7"
          fill="none"
          stroke="#2563EB"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M16.8 10v6.4m0 0-1.7-1.7m1.7 1.7 1.7-1.7"
          fill="none"
          stroke="#2563EB"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    );
  } else if (kind === 'image') {
    body = (
      <>
        <rect
          x="2.2"
          y="3.4"
          width="19.6"
          height="17.2"
          rx="3"
          fill="#fff"
          stroke="#c3ccd9"
          strokeWidth="1"
        />
        <rect x="4.2" y="5.4" width="15.6" height="13.2" rx="1.8" fill="#D9EEFF" />
        <circle cx="8.4" cy="9.4" r="1.8" fill="#FFC83D" />
        <path
          d="M4.7 17.1l4.8-4.6 3.2 3.1 2.5-2.3 4.4 4v.9a.8.8 0 0 1-.8.8H5.5a.8.8 0 0 1-.8-.8Z"
          fill="#2FA45B"
        />
      </>
    );
  } else if (kind === 'web') {
    body = (
      <>
        <circle cx="12" cy="12" r="9.6" fill="#1B7FF2" />
        <circle cx="12" cy="12" r="3.4" fill="none" stroke="#fff" strokeWidth="1.3" />
        <path
          d="M2.6 12h18.8M12 2.4c2.6 2.6 4 5.9 4 9.6s-1.4 7-4 9.6c-2.6-2.6-4-5.9-4-9.6s1.4-7 4-9.6Z"
          fill="none"
          stroke="#fff"
          strokeWidth="1.2"
        />
      </>
    );
  } else {
    body = (
      <>
        {paper}
        <rect x="6.6" y="10.4" width="10.8" height="1.2" rx=".6" fill="#C2CDDA" />
        <rect x="6.6" y="13" width="10.8" height="1.2" rx=".6" fill="#C2CDDA" />
        <rect x="6.6" y="15.6" width="7.4" height="1.2" rx=".6" fill="#C2CDDA" />
      </>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ display: 'block' }}
    >
      {body}
    </svg>
  );
}

function relativeHistoryTime(iso: string, nowMs: number): string {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return '—';
  const diff = Math.max(0, nowMs - at);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

function citationLocation(metadata: Record<string, unknown> | null | undefined): string | null {
  if (!metadata) return null;
  const page = metadata.page ?? metadata.page_number;
  const section = metadata.section ?? metadata.heading;
  const parts: string[] = [];
  if (typeof page === 'number' || typeof page === 'string') parts.push(`第${String(page)}页`);
  if (typeof section === 'string' && section.trim()) parts.push(section.trim());
  return parts.length ? parts.join(' | ') : null;
}

function FieldError({ children }: { children: string | null }) {
  if (!children) return null;
  return <p className="kb-field-error">{children}</p>;
}

export function KnowledgeBaseDetailClient({ kbId }: KnowledgeBaseDetailClientProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const [kb, setKb] = useState<KnowledgeBaseDetailItem | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [collections, setCollections] = useState<CollectionItem[]>([]);
  const [models, setModels] = useState<ModelListItem[]>([]);
  const [bindings, setBindings] = useState<BindingsState>({ chat: null, embedding: null });
  const [bootState, setBootState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [bootError, setBootError] = useState<string | null>(null);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docActionError, setDocActionError] = useState<string | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [tab, setTab] = useState<ActiveTab>('items');
  const [filters, setFilters] = useState<FiltersState>({ query: '', folderId: null });
  const [queryInput, setQueryInput] = useState('');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [sortKey, setSortKey] = useState<DocumentSortKey>('time');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [sortMenuPos, setSortMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [rowMenuPos, setRowMenuPos] = useState<{
    docId: string;
    x: number;
    y: number;
  } | null>(null);
  const [rowName, setRowName] = useState('');
  const [rowFieldError, setRowFieldError] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [togglingIds, setTogglingIds] = useState<string[]>([]);
  const [modal, setModal] = useState<DetailModal>({ type: 'none' });
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modelPicker, setModelPicker] = useState<'embedding' | 'text' | 'image' | null>(null);
  const [embeddingConfirmId, setEmbeddingConfirmId] = useState<string | null>(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  // Edit knowledge base modal fields
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editFieldError, setEditFieldError] = useState<string | null>(null);
  // Folder modal
  const [folderName, setFolderName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  // Batch move
  const [moveTarget, setMoveTarget] = useState('');

  // Search test state
  const [searchConfig, setSearchConfig] = useState<SearchConfig>(effectiveSearchConfig(null));
  const [configDraft, setConfigDraft] = useState<SearchConfig>(effectiveSearchConfig(null));
  const [configTab, setConfigTab] = useState<'search' | 'rerank' | 'optimize'>('search');
  const [configError, setConfigError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const requestSeqRef = useRef(0);
  const filtersRef = useRef(filters);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const latestKbRef = useRef(kb);
  const latestFiltersRef = useRef(filters);

  useEffect(() => {
    filtersRef.current = filters;
    latestFiltersRef.current = filters;
  }, [filters]);
  useEffect(() => {
    latestKbRef.current = kb;
  }, [kb]);

  const loadDocuments = useCallback(
    async (nextFilters?: FiltersState, options?: { silent?: boolean }) => {
      const activeFilters = nextFilters ?? filtersRef.current;
      const seq = ++requestSeqRef.current;
      if (!options?.silent) setDocsLoading(true);
      try {
        const query = buildQuery({
          page: 1,
          page_size: 100,
          q: activeFilters.query || null,
          collection_id: activeFilters.folderId || null,
        });
        const payload = await apiRequest<unknown>(
          `/api/v1/knowledge-bases/${kbId}/documents${query}`,
        );
        if (seq !== requestSeqRef.current) return;
        const page = parseDocumentPage(payload);
        setDocuments(page.items);
        setDocsError(null);
        setSelectedIds((prev) => prev.filter((id) => page.items.some((doc) => doc.id === id)));
      } catch (error) {
        if (seq !== requestSeqRef.current) return;
        setDocsError(getApiErrorMessage(error));
      } finally {
        if (seq === requestSeqRef.current) setDocsLoading(false);
      }
    },
    [kbId],
  );

  const bootstrap = useCallback(async () => {
    try {
      const [kbRaw, docsRaw, collectionsRaw, modelsRaw, bindingsRaw] = await Promise.all([
        apiRequest<unknown>(`/api/v1/knowledge-bases/${kbId}`),
        apiRequest<unknown>(
          `/api/v1/knowledge-bases/${kbId}/documents${buildQuery({ page: 1, page_size: 100 })}`,
        ),
        apiRequest<unknown>(`/api/v1/knowledge-bases/${kbId}/collections`),
        apiRequest<unknown>('/api/v1/models'),
        apiRequest<unknown>('/api/v1/model-bindings'),
      ]);
      if (!isRecord(kbRaw) || typeof kbRaw.id !== 'string') {
        throw new Error('知识库响应格式不正确');
      }
      const kbItem = kbRaw as unknown as KnowledgeBaseDetailItem;
      const page = parseDocumentPage(docsRaw);
      const cols = parseCollections(collectionsRaw);
      const modelItems = Array.isArray(modelsRaw)
        ? (modelsRaw as ModelListItem[])
        : isRecord(modelsRaw) && Array.isArray(modelsRaw.items)
          ? (modelsRaw.items as ModelListItem[])
          : [];
      const bindingsValue: BindingsState =
        isRecord(bindingsRaw) && typeof bindingsRaw.chat !== 'undefined'
          ? (bindingsRaw as unknown as BindingsState)
          : { chat: null, embedding: null };
      setKb(kbItem);
      setDocuments(page.items);
      setCollections(cols);
      setModels(modelItems);
      setBindings({ chat: bindingsValue.chat ?? null, embedding: bindingsValue.embedding ?? null });
      setSearchConfig(effectiveSearchConfig(kbItem.settings));
      setConfigDraft(effectiveSearchConfig(kbItem.settings));
      setFilters({ query: '', folderId: null });
      setQueryInput('');
      setSelectedIds([]);
      setBootState('ready');
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
        setBootState('missing');
      } else {
        setBootError(getApiErrorMessage(error));
        setBootState('error');
      }
    }
  }, [kbId]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      await Promise.resolve();
      if (!active) return;
      await bootstrap();
    };
    void run();
    return () => {
      active = false;
      searchAbortRef.current?.abort();
    };
  }, [bootstrap]);

  // Debounced query input -> server-side q filter.
  useEffect(() => {
    if (bootState !== 'ready') return;
    const next = queryInput.trim();
    if (next === filtersRef.current.query) return;
    const timer = window.setTimeout(() => {
      setFilters((prev) => ({ ...prev, query: next }));
    }, 280);
    return () => window.clearTimeout(timer);
  }, [queryInput, bootState]);

  // Server-side filtering whenever query/tag/folder changes after bootstrap.
  const firstFilterRunRef = useRef(true);
  useEffect(() => {
    if (bootState !== 'ready') return;
    if (firstFilterRunRef.current) {
      firstFilterRunRef.current = false;
      return;
    }
    void loadDocuments(filters, { silent: false });
  }, [filters, bootState, loadDocuments]);

  // Keep real import job statuses fresh while documents are pending/processing.
  useEffect(() => {
    if (bootState !== 'ready' || !hasActiveDocuments(documents)) return;
    const timer = window.setInterval(() => {
      void loadDocuments(latestFiltersRef.current, { silent: true });
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [documents, bootState, loadDocuments]);

  // Close transient popovers on outside click / Escape.
  useEffect(() => {
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (createMenuRef.current && target && !createMenuRef.current.contains(target)) {
        setCreateMenuOpen(false);
      }
      if (sortMenuRef.current && target && !sortMenuRef.current.contains(target)) {
        setSortMenuPos(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCreateMenuOpen(false);
        setSortMenuPos(null);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Refresh relative search history timestamps while the search tab is visible.
  useEffect(() => {
    if (tab !== 'search' || searchHistory.length === 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [tab, searchHistory.length]);

  const childFolders = useMemo(
    () => childCollections(collections, filters.folderId),
    [collections, filters.folderId],
  );
  const sortedDocs = useMemo(
    () => sortDocuments(documents, sortKey, sortDir),
    [documents, sortKey, sortDir],
  );
  const modelNames = useMemo(
    () => (kb ? resolveModelNames(kb, models, bindings) : { embedding: '', text: '', image: '' }),
    [kb, models, bindings],
  );
  const embeddingModelItem = useMemo(
    () => (kb ? resolveKbEmbeddingModelItem(kb, models, bindings) : null),
    [kb, models, bindings],
  );
  const chunkLimit = resolveEmbeddingChunkLimit(embeddingModelItem);

  const openModelPicker = (kind: 'embedding' | 'text' | 'image') => {
    setModelPicker(kind);
    setEmbeddingConfirmId(null);
    setModelError(null);
  };

  const applyModelSelection = async (kind: 'embedding' | 'text' | 'image', modelId: string) => {
    if (!kb) return;
    setModelSaving(true);
    setModelError(null);
    try {
      const body = buildKnowledgeBaseModelPatch(kind, modelId, kb.settings ?? {});
      const updated = await apiRequest<KnowledgeBaseDetailItem>(`/api/v1/knowledge-bases/${kbId}`, {
        method: 'PATCH',
        body,
      });
      setKb(updated);
      setModelPicker(null);
      setEmbeddingConfirmId(null);
      if (kind === 'embedding') {
        showToast('索引模型已切换，正在后台重建全库向量', 'success');
        void loadDocuments(filtersRef.current, { silent: true });
      } else {
        showToast(kind === 'text' ? '文本理解模型已更新' : '图片理解模型已更新', 'success');
      }
    } catch (error) {
      setModelError(getApiErrorMessage(error));
    } finally {
      setModelSaving(false);
    }
  };
  const failedDocs = useMemo(() => documents.filter((doc) => doc.status === 'failed'), [documents]);
  const modalDocument = useMemo(() => {
    if (modal.type !== 'state' && modal.type !== 'document') return null;
    return documents.find((doc) => doc.id === modal.documentId) ?? null;
  }, [modal, documents]);
  const allVisibleSelected = useMemo(
    () => sortedDocs.length > 0 && sortedDocs.every((doc) => selectedIds.includes(doc.id)),
    [sortedDocs, selectedIds],
  );
  const totalVisibleCount = sortedDocs.length + childFolders.length;
  const hasFilter = Boolean(filters.query || filters.folderId);

  const refreshAfterMutation = useCallback(async () => {
    await loadDocuments(filtersRef.current, { silent: false });
  }, [loadDocuments]);

  const openEditModal = () => {
    if (!kb) return;
    setEditName(kb.name);
    setEditDesc(kb.description ?? '');
    setEditFieldError(null);
    setModalError(null);
    setModal({ type: 'edit' });
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!kb) return;
    const name = editName.trim();
    if (!name) {
      setEditFieldError('请输入知识库名称');
      return;
    }
    if (name.length > 120) {
      setEditFieldError('名称不能超过 120 个字符');
      return;
    }
    if (editDesc.trim().length > 2000) {
      setEditFieldError('介绍不能超过 2000 个字符');
      return;
    }
    setBusy(true);
    setModalError(null);
    try {
      const updated = await apiRequest<KnowledgeBaseDetailItem>(`/api/v1/knowledge-bases/${kbId}`, {
        method: 'PATCH',
        body: { name, description: editDesc.trim() },
      });
      setKb(updated);
      setModal({ type: 'none' });
      showToast('知识库信息已更新', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openFolderModal = () => {
    setCreateMenuOpen(false);
    setFolderName('');
    setFolderError(null);
    setModalError(null);
    setModal({ type: 'folder' });
  };

  const submitFolder = async (event: FormEvent) => {
    event.preventDefault();
    const name = folderName.trim();
    if (!name) {
      setFolderError('请输入文件夹名称');
      return;
    }
    if (name.length > 120) {
      setFolderError('文件夹名称不能超过 120 个字符');
      return;
    }
    setBusy(true);
    setModalError(null);
    try {
      const created = await apiRequest<CollectionItem>(
        `/api/v1/knowledge-bases/${kbId}/collections`,
        {
          method: 'POST',
          body: { name, parent_id: filters.folderId ?? undefined },
        },
      );
      setCollections((prev) => [...prev, created]);
      setModal({ type: 'none' });
      showToast('文件夹已创建', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const toggleDisabled = async (doc: DocumentItem) => {
    if (togglingIds.includes(doc.id)) return;
    setTogglingIds((prev) => [...prev, doc.id]);
    setDocActionError(null);
    try {
      const updated = await apiRequest<DocumentItem>(`/api/v1/documents/${doc.id}`, {
        method: 'PATCH',
        body: { is_disabled: !doc.is_disabled },
      });
      setDocuments((prev) => prev.map((item) => (item.id === doc.id ? updated : item)));
      showToast(
        updated.is_disabled ? `已停用「${updated.name}」` : `已启用「${updated.name}」`,
        'success',
      );
    } catch (error) {
      setDocActionError(getApiErrorMessage(error));
    } finally {
      setTogglingIds((prev) => prev.filter((id) => id !== doc.id));
    }
  };

  const openBatchDelete = () => {
    setModalError(null);
    setModal({ type: 'batch_delete' });
  };

  const submitBatchDelete = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>('/api/v1/documents/batch', {
        method: 'POST',
        body: { ids: selectedIds, action: 'delete' },
      });
      const count = selectedIds.length;
      setSelectedIds([]);
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast(`已删除 ${count} 份资料`, 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openBatchMove = () => {
    setMoveTarget(filters.folderId ?? '');
    setModalError(null);
    setModal({ type: 'batch_move' });
  };

  const submitBatchMove = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>('/api/v1/documents/batch', {
        method: 'POST',
        body: { ids: selectedIds, action: 'move', collection_id: moveTarget || null },
      });
      setSelectedIds([]);
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast('资料已移动', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openRowRename = (doc: DocumentItem) => {
    setRowMenuPos(null);
    setRowName(doc.name);
    setRowFieldError(null);
    setModalError(null);
    setModal({ type: 'row_rename', documentId: doc.id });
  };

  const submitRowRename = async () => {
    if (modal.type !== 'row_rename') return;
    const name = rowName.trim();
    if (!name) {
      setRowFieldError('请输入资料名称');
      return;
    }
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>(`/api/v1/documents/${modal.documentId}`, {
        method: 'PATCH',
        body: { name },
      });
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast('已重命名', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openRowMove = (doc: DocumentItem) => {
    setRowMenuPos(null);
    setMoveTarget(doc.collection_id ?? '');
    setModalError(null);
    setModal({ type: 'row_move', documentId: doc.id });
  };

  const submitRowMove = async () => {
    if (modal.type !== 'row_move') return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>(`/api/v1/documents/${modal.documentId}`, {
        method: 'PATCH',
        body: { collection_id: moveTarget || null },
      });
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast('资料已移动', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openRowDelete = (doc: DocumentItem) => {
    setRowMenuPos(null);
    setModalError(null);
    setModal({ type: 'row_delete', documentId: doc.id });
  };

  const submitRowDelete = async () => {
    if (modal.type !== 'row_delete') return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>(`/api/v1/documents/${modal.documentId}`, {
        method: 'DELETE',
      });
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast('已删除资料', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  /** 导出当前行资料的分块为 XLSX（表头 q/a），只导这一份，不做批量。 */
  const exportRowChunks = async (doc: DocumentItem) => {
    setRowMenuPos(null);
    if (exportingId) return;
    setExportingId(doc.id);
    try {
      const response = await fetch(`/api/v1/documents/${doc.id}/chunks/export`, {
        credentials: 'same-origin',
      });
      if (!response.ok) {
        throw new Error(`导出失败（HTTP ${response.status}）`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${doc.name.replace(/\.[a-z0-9]{1,6}$/i, '')}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast('已导出分块', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '导出失败', 'error');
    } finally {
      setExportingId(null);
    }
  };

  const openSearchConfig = () => {
    setConfigDraft(searchConfig);
    setConfigTab('search');
    setConfigError(null);
    setModalError(null);
    setModal({ type: 'searchcfg' });
  };

  const saveSearchConfig = async () => {
    if (!kb) return;
    const checked = validateSearchConfig(configDraft);
    if (!checked.valid) {
      setConfigError(checked.error);
      return;
    }
    setBusy(true);
    setConfigError(null);
    try {
      const updated = await apiRequest<KnowledgeBaseDetailItem>(`/api/v1/knowledge-bases/${kbId}`, {
        method: 'PATCH',
        body: { settings: { ...(kb.settings ?? {}), search: checked.value } },
      });
      setKb(updated);
      setSearchConfig(checked.value);
      setModal({ type: 'none' });
      showToast('搜索配置已保存', 'success');
    } catch (error) {
      setConfigError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const runSearch = async () => {
    if (searchLoading) return;
    const normalized = normalizeSearchQuery(searchQuery);
    if (!normalized.ok) {
      setSearchError(normalized.error);
      return;
    }
    const checked = validateSearchConfig(searchConfig);
    if (!checked.valid) {
      setSearchError(checked.error);
      return;
    }
    setSearchError(null);
    setSearchLoading(true);
    setSearchResult(null);
    setActiveHistoryId(null);
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const startedAt = Date.now();
    try {
      const raw = await apiRequest<unknown>(`/api/v1/knowledge-bases/${kbId}/search`, {
        method: 'POST',
        body: buildSearchRequestBody(normalized.query, checked.value),
        signal: controller.signal,
      });
      const response = parseSearchResponse(raw);
      const elapsed = Math.max(0, Date.now() - startedAt);
      const entry: SearchHistoryEntry = {
        id: `${elapsed}-${Math.random().toString(36).slice(2, 9)}`,
        query: normalized.query,
        at: new Date().toISOString(),
        duration: formatSearchDuration(response.latency_ms || elapsed),
        response,
      };
      const actualDuration = formatSearchDuration(response.latency_ms || elapsed);
      entry.duration = actualDuration;
      setSearchResult(response);
      if (response.citations.length > 0) {
        setSearchHistory((prev) => pushSearchHistory(prev, entry));
        setActiveHistoryId(entry.id);
      } else {
        setActiveHistoryId(null);
      }
      setNowMs(Date.now());
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setSearchError(getApiErrorMessage(error));
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
        setSearchLoading(false);
      }
    }
  };

  const openDocumentModal = (documentId: string) => {
    setModal({ type: 'document', documentId });
  };

  if (bootState === 'loading') {
    return (
      <div className="fg-kb-detail" aria-busy="true" aria-label="正在加载知识库">
        <div className="fg-kb-main">
          <div className="fg-detail-loading">
            <div className="fg-detail-skeleton" style={{ width: '28%', height: 24 }} />
            <div className="fg-detail-skeleton" style={{ width: '100%', height: 42 }} />
            <div className="fg-detail-skeleton" style={{ width: '92%' }} />
            <div className="fg-detail-skeleton" style={{ width: '86%' }} />
            <div className="fg-detail-skeleton" style={{ width: '88%' }} />
          </div>
        </div>
      </div>
    );
  }

  if (bootState === 'missing') {
    return (
      <div className="fg-kb-detail">
        <div className="fg-kb-main">
          <div className="fg-detail-error-state">
            <Icon name="inbox" size={40} />
            <b>知识库不存在或已删除</b>
            <span>请返回知识库列表，选择一个仍然有效的知识库。</span>
            <Link
              href="/knowledge-bases"
              className="fg-btn-primary"
              style={{ textDecoration: 'none' }}
            >
              返回知识库
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (bootState === 'error' || !kb) {
    return (
      <div className="fg-kb-detail">
        <div className="fg-kb-main">
          <div className="fg-detail-error-state" role="alert">
            <Icon name="circle-alert" size={36} />
            <b>知识库加载失败</b>
            <span>{bootError ?? '请稍后重试'}</span>
            <button
              type="button"
              className="fg-btn-primary"
              onClick={() => {
                setBootState('loading');
                setBootError(null);
                void bootstrap();
              }}
            >
              <Icon name="refresh-cw" size={14} />
              重试
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeHistory = searchHistory.find((entry) => entry.id === activeHistoryId) ?? null;
  const activeResult = searchResult ?? activeHistory?.response ?? null;
  const contextDocument = modalDocument;

  return (
    <div className="fg-kb-detail">
      <section className="fg-kb-main">
        <header className="fg-kb-nav">
          <div className="fg-kb-nav-left">
            <div className="fg-kb-crumb">
              <Link
                href="/knowledge-bases"
                className="fg-crumb-btn"
                style={{ textDecoration: 'none' }}
              >
                根目录
              </Link>
              <span className="fg-crumb-sep">
                <Icon name="chevron-right" size={14} />
              </span>
              <span className="fg-crumb-current" title={kb.name}>
                {kb.name}
              </span>
            </div>
          </div>
          <div className="fg-kb-tabs" role="tablist" aria-label="知识库视图">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'items'}
              className={`fg-kb-tab${tab === 'items' ? ' active' : ''}`}
              onClick={() => setTab('items')}
            >
              数据集
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'search'}
              className={`fg-kb-tab${tab === 'search' ? ' active' : ''}`}
              onClick={() => setTab('search')}
            >
              搜索测试
            </button>
          </div>
          <div />
        </header>

        <div className="fg-kb-mainbody">
          {tab === 'items' ? (
            <div className="fg-coll-pane">
              <div className="fg-coll-head">
                <div className="fg-coll-head-left">
                  <div className="fg-coll-titlewrap">
                    <div className="fg-coll-title">
                      <Icon name="list" size={15} />
                      <span>文件({totalVisibleCount})</span>
                    </div>
                  </div>
                </div>
                <div className="fg-coll-head-right">
                  <div className="fg-coll-inline-search">
                    <Icon name="search" size={14} />
                    <input
                      type="search"
                      value={queryInput}
                      maxLength={80}
                      placeholder="搜索资料"
                      aria-label="搜索资料"
                      onChange={(event) => setQueryInput(event.target.value)}
                    />
                    {filters.query ? (
                      <button
                        type="button"
                        className="clear-search"
                        aria-label="清空搜索"
                        title="清空搜索"
                        onClick={() => {
                          setQueryInput('');
                          setFilters((prev) => ({ ...prev, query: '' }));
                        }}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    ) : null}
                  </div>
                  {failedDocs.length > 0 ? (
                    <button
                      type="button"
                      className="fg-coll-err-btn"
                      onClick={() => {
                        setModalError(null);
                        setModal({ type: 'failed' });
                      }}
                    >
                      失败记录
                    </button>
                  ) : null}
                  <div className="fg-coll-menu-wrap" ref={createMenuRef}>
                    <button
                      type="button"
                      className="fg-btn-primary"
                      aria-haspopup="menu"
                      aria-expanded={createMenuOpen}
                      onClick={() => setCreateMenuOpen((prev) => !prev)}
                    >
                      <Icon name="plus" size={14} />
                      新建/导入
                      <Icon name="chevron-down" size={12} />
                    </button>
                    {createMenuOpen ? (
                      <div className="fg-coll-menu" role="menu">
                        <button
                          type="button"
                          role="menuitem"
                          className="fg-coll-menu-item"
                          onClick={openFolderModal}
                        >
                          <Icon name="folder" size={15} />
                          <span>新建文件夹</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="fg-coll-menu-item"
                          onClick={() => {
                            setCreateMenuOpen(false);
                            router.push(`/knowledge-bases/${kbId}/import?source=local`);
                          }}
                        >
                          <Icon name="upload" size={15} />
                          <span>
                            本地文件
                            <small>上传 PDF、Office、TXT/Markdown 等文档</small>
                          </span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="fg-coll-menu-item"
                          onClick={() => {
                            setCreateMenuOpen(false);
                            router.push(`/knowledge-bases/${kbId}/import?source=url`);
                          }}
                        >
                          <Icon name="globe" size={15} />
                          <span>
                            网页链接
                            <small>抓取公开网页正文建立索引</small>
                          </span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="fg-coll-menu-item"
                          onClick={() => {
                            setCreateMenuOpen(false);
                            router.push(`/knowledge-bases/${kbId}/import?source=custom`);
                          }}
                        >
                          <Icon name="file-text" size={15} />
                          <span>
                            自定义文本
                            <small>粘贴或输入文本直接建库</small>
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              {docActionError ? (
                <div className="kb-action-error" role="alert" aria-live="assertive">
                  <Icon name="alert-triangle" size={15} />
                  <span>{docActionError}</span>
                  <button
                    type="button"
                    className="kb-action-error-close"
                    aria-label="关闭提示"
                    onClick={() => setDocActionError(null)}
                  >
                    <Icon name="x" size={14} />
                  </button>
                </div>
              ) : null}

              <div className="fg-coll-tablewrap">
                {docsError ? (
                  <div className="fg-coll-empty" role="alert">
                    <Icon name="circle-alert" size={40} />
                    <b>资料列表加载失败</b>
                    <span>{docsError}</span>
                    <button
                      type="button"
                      className="fg-btn-default"
                      onClick={() => void loadDocuments(filters, { silent: false })}
                    >
                      重试
                    </button>
                  </div>
                ) : (
                  <table
                    className="fg-coll-table"
                    aria-label="知识库资料列表"
                    aria-busy={docsLoading}
                  >
                    <colgroup>
                      <col style={{ width: 42 }} />
                      <col />
                      <col style={{ width: 96 }} />
                      <col style={{ width: 72 }} />
                      <col style={{ width: 122 }} />
                      <col style={{ width: 104 }} />
                      <col style={{ width: 60 }} />
                      <col style={{ width: 44 }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th />
                        <th>名称</th>
                        <th>处理模式</th>
                        <th>数据量</th>
                        <th>
                          <button
                            type="button"
                            className="fg-sort-btn"
                            aria-haspopup="menu"
                            aria-expanded={Boolean(sortMenuPos)}
                            onClick={(event) => {
                              const rect = event.currentTarget.getBoundingClientRect();
                              setSortMenuPos(
                                sortMenuPos ? null : { x: rect.left, y: rect.bottom + 4 },
                              );
                            }}
                          >
                            创建/更新时间
                            <Icon name={sortDir === 'desc' ? 'arrow-down' : 'arrow-up'} size={11} />
                          </button>
                        </th>
                        <th>状态</th>
                        <th>启用</th>
                        <th aria-label="更多操作" />
                      </tr>
                    </thead>
                    <tbody>
                      {childFolders.length === 0 && sortedDocs.length === 0 ? (
                        <tr>
                          <td colSpan={8}>
                            <div className="fg-coll-empty">
                              <Icon name="inbox" size={40} />
                              <b>{hasFilter ? '没有找到匹配的文件' : '还没有文件'}</b>
                              <span>
                                {hasFilter ? '换个关键词试试' : '点击右上角「新建/导入」添加文件'}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        <>
                          {childFolders.map((folder) => (
                            <tr
                              key={folder.id}
                              className="clickable"
                              onClick={() => {
                                setSelectedIds([]);
                                setFilters((prev) => ({ ...prev, folderId: folder.id }));
                              }}
                            >
                              <td className="col-check" />
                              <td>
                                <div className="fg-coll-namewrap">
                                  <div className="fg-coll-name">
                                    <span className="fg-file-ico folder">
                                      <Icon name="folder" size={18} />
                                    </span>
                                    <span className="name" title={folder.name}>
                                      {folder.name}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td />
                              <td />
                              <td>
                                <div className="fg-coll-time">
                                  {formatDetailDate(folder.created_at)}
                                  <br />
                                  {formatDetailDate(folder.updated_at)}
                                </div>
                              </td>
                              <td />
                              <td />
                              <td />
                            </tr>
                          ))}
                          {sortedDocs.map((doc) => {
                            const status = documentStatusMeta(doc.status);
                            const checked = selectedIds.includes(doc.id);
                            return (
                              <tr
                                key={doc.id}
                                className="clickable"
                                onClick={() => openDocumentModal(doc.id)}
                              >
                                <td className="col-check">
                                  <button
                                    type="button"
                                    className={`fg-checkbox${checked ? ' on' : ''}`}
                                    title={`选择 ${doc.name}`}
                                    aria-label={`选择 ${doc.name}`}
                                    aria-pressed={checked}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      setSelectedIds((prev) => toggleId(prev, doc.id));
                                    }}
                                  >
                                    {checked ? <Icon name="check" size={11} /> : null}
                                  </button>
                                </td>
                                <td>
                                  <div className="fg-coll-namewrap">
                                    <div className="fg-coll-name">
                                      <span className="fg-file-ico v13-office-ico">
                                        <OfficeFileIcon
                                          format={doc.format}
                                          name={doc.name}
                                          size={20}
                                        />
                                      </span>
                                      <span className="name" title={doc.name}>
                                        {doc.name}
                                      </span>
                                    </div>
                                  </div>
                                </td>
                                <td>分块存储</td>
                                <td>{doc.chunk_count}</td>
                                <td>
                                  <div className="fg-coll-time">
                                    {formatDetailDate(doc.created_at)}
                                    <br />
                                    {formatDetailDate(doc.updated_at)}
                                  </div>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className={`fg-status ${status.cls}${status.expandable ? ' expandable' : ''}`}
                                    title={status.expandable ? '查看处理状态' : undefined}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (status.expandable) {
                                        setModalError(null);
                                        setModal({ type: 'state', documentId: doc.id });
                                      }
                                    }}
                                  >
                                    <span className="dot" />
                                    <span>{status.label}</span>
                                    {status.expandable ? <Icon name="maximize" size={10} /> : null}
                                  </button>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className={`fg-switch${doc.is_disabled ? '' : ' on'}`}
                                    disabled={togglingIds.includes(doc.id)}
                                    title={
                                      doc.is_disabled ? '已禁用，点击启用' : '已启用，点击禁用'
                                    }
                                    aria-label={
                                      doc.is_disabled ? `启用 ${doc.name}` : `禁用 ${doc.name}`
                                    }
                                    aria-pressed={!doc.is_disabled}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void toggleDisabled(doc);
                                    }}
                                  />
                                </td>
                                <td className="col-more">
                                  <button
                                    type="button"
                                    className="fg-row-more"
                                    aria-haspopup="menu"
                                    aria-expanded={rowMenuPos?.docId === doc.id}
                                    aria-label={`更多操作：${doc.name}`}
                                    title="更多"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      const rect = event.currentTarget.getBoundingClientRect();
                                      setRowMenuPos(
                                        rowMenuPos?.docId === doc.id
                                          ? null
                                          : {
                                              docId: doc.id,
                                              x: rect.right - 150,
                                              y: rect.bottom + 4,
                                            },
                                      );
                                    }}
                                  >
                                    <Icon name="more-horizontal" size={15} />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </>
                      )}
                    </tbody>
                  </table>
                )}
              </div>

              {selectedIds.length > 0 ? (
                <div className="fg-float-bar" role="region" aria-label="批量操作">
                  <span className="selected-n">已选 ({selectedIds.length}) 项</span>
                  <span className="sep" />
                  <button type="button" className="link" onClick={() => setSelectedIds([])}>
                    取消选择
                  </button>
                  <button
                    type="button"
                    className="link"
                    onClick={() => setSelectedIds(sortedDocs.map((doc) => doc.id))}
                  >
                    {allVisibleSelected ? '取消全选' : '全选'}
                  </button>
                  <button type="button" className="link" onClick={openBatchMove}>
                    批量移动
                  </button>
                  <button type="button" className="link danger" onClick={openBatchDelete}>
                    <Icon name="trash" size={13} /> 批量删除
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === 'search' ? (
            <div className="fg-test">
              <div className="fg-test-left">
                <div className="fg-test-title-row">
                  <div className="fg-test-title">输入测试内容</div>
                  <button type="button" className="fg-test-cfg-btn" onClick={openSearchConfig}>
                    <Icon name="settings" size={13} />
                    搜索配置
                  </button>
                </div>
                <div className="fg-test-inputbox">
                  <textarea
                    value={searchQuery}
                    placeholder="输入需要测试的内容"
                    aria-label="测试内容"
                    maxLength={4000}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                        event.preventDefault();
                        void runSearch();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="fg-test-imgbtn"
                    disabled
                    title="图片资料仅存档，不参与检索"
                    aria-label="图片资料仅存档，不参与检索"
                  >
                    <Icon name="image" size={16} />
                  </button>
                </div>
                {searchError ? (
                  <p className="kb-form-error" role="alert">
                    {searchError}
                  </p>
                ) : null}
                <button
                  type="button"
                  className="fg-test-run"
                  disabled={searchLoading}
                  onClick={() => void runSearch()}
                >
                  {searchLoading ? (
                    <>
                      <span className="spinner" aria-hidden="true" />
                      测试中…
                    </>
                  ) : (
                    <>
                      <Icon name="play" size={13} />
                      测试
                    </>
                  )}
                </button>
                {searchHistory.length > 0 ? (
                  <div className="fg-test-history-title">
                    <span>测试历史</span>
                    <small>仅保留本次会话</small>
                  </div>
                ) : null}
                {searchHistory.length > 0 ? (
                  <div className="fg-test-history">
                    {searchHistory.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        className={`fg-history-item${entry.id === activeHistoryId ? ' active' : ''}`}
                        onClick={() => {
                          setActiveHistoryId(entry.id);
                          setSearchResult(null);
                          setSearchQuery(entry.query);
                          setSearchError(null);
                        }}
                      >
                        <span className="hq">{entry.query}</span>
                        <span className="htime">{relativeHistoryTime(entry.at, nowMs)}</span>
                        <span
                          className="hdel"
                          role="button"
                          tabIndex={0}
                          aria-label={`删除测试记录：${entry.query}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setSearchHistory((prev) => prev.filter((item) => item.id !== entry.id));
                            if (activeHistoryId === entry.id) {
                              setActiveHistoryId(null);
                              setSearchResult(null);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              event.stopPropagation();
                              setSearchHistory((prev) =>
                                prev.filter((item) => item.id !== entry.id),
                              );
                              if (activeHistoryId === entry.id) {
                                setActiveHistoryId(null);
                                setSearchResult(null);
                              }
                            }
                          }}
                        >
                          <Icon name="trash" size={13} />
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="fg-test-right">
                {activeResult ? (
                  <>
                    {activeResult.degraded ? (
                      <NoticeStrip tone="warning" className="fg-degraded-strip">
                        向量模型不可用，已降级为全文检索
                      </NoticeStrip>
                    ) : null}
                    <div className="fg-params-title-row">
                      <h3 className="fg-params-title">测试参数</h3>
                    </div>
                    <div className="fg-params-card">
                      <table className="fg-params-table">
                        <thead>
                          <tr>
                            <th>搜索方式</th>
                            <th>引用上限</th>
                            <th>最低相关度</th>
                            <th>结果重排</th>
                            <th>问题优化</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td>{searchModeLabel(activeResult.search_mode)}</td>
                            <td>{activeResult.top_k}</td>
                            <td>{activeResult.threshold}</td>
                            <td className="close">关闭</td>
                            <td className="close">关闭</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    <div className="fg-test-result-head">
                      测试结果
                      <span className="dur">({formatSearchDuration(activeResult.latency_ms)})</span>
                    </div>
                    {activeResult.citations.length === 0 ? (
                      <div className="fg-coll-empty">
                        <Icon name="search" size={36} />
                        <b>没有符合条件的检索结果</b>
                        <span>可以尝试降低最低相关度或更换搜索方式</span>
                      </div>
                    ) : (
                      activeResult.citations.map((citation, index) => {
                        const location = citationLocation(citation.metadata);
                        return (
                          <article className="fg-result-card" key={`${citation.chunk_id}-${index}`}>
                            <div className="fg-result-chip">
                              #{index + 1} | {searchModeLabel(activeResult.search_mode)}{' '}
                              {citation.similarity.toFixed(4)}
                              {location ? ` | ${location}` : ''}
                            </div>
                            <div className="fg-result-text">{resultExcerpt(citation.text)}</div>
                            <div className="fg-result-foot">
                              <span className="fg-result-actions">
                                <button
                                  type="button"
                                  onClick={() =>
                                    showToast('资料详情与分块编辑将在后续版本开放', 'info')
                                  }
                                >
                                  <Icon name="pencil" size={12} /> 编辑数据
                                </button>
                                {citation.document_deleted ? (
                                  <span className="fg-result-deleted" title="该资料已被删除">
                                    <Icon name="alert-triangle" size={12} /> 资料已删除
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openDocumentModal(citation.document_id)}
                                  >
                                    <Icon name="external-link" size={12} /> 查看资料
                                  </button>
                                )}
                              </span>
                              <span className="fg-token-badge">T</span>
                              <span>{citation.token_count ?? tokensEstimate(citation.text)}</span>
                              <span className="fg-result-fileicon" style={{ marginLeft: 4 }}>
                                <Icon name="file-text" size={13} />
                              </span>
                              <span className="file" title={citation.document_name}>
                                {citation.document_name}
                              </span>
                            </div>
                          </article>
                        );
                      })
                    )}
                  </>
                ) : (
                  <div className="fg-test-empty">
                    <Icon name="search" size={46} />
                    <span>测试结果将在这里展示</span>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <aside className="fg-kb-right" aria-label="知识库信息">
        <div className="fg-kb-info-head">
          <span className="fg-kb-avatar">
            <Icon name="book-open" size={13} />
          </span>
          <span className="fg-kb-info-name" title={kb.name}>
            {kb.name}
          </span>
          <button
            type="button"
            className="fg-kb-info-edit"
            title="编辑知识库信息"
            aria-label="编辑知识库信息"
            onClick={openEditModal}
          >
            <Icon name="pencil" size={13} />
          </button>
        </div>
        <div className="fg-kb-info-intro">{kb.description || '暂无介绍'}</div>
        <div className="fg-kb-info-divider" />
        <div className="fg-kb-info-field">
          <div className="fg-kb-info-label">知识库 ID</div>
          <div className="fg-kb-id-text">{kb.id}</div>
        </div>
        <div className="fg-kb-info-field">
          <div className="fg-kb-info-label">分块上限</div>
          <div className="fg-kb-info-value">{chunkLimit}</div>
        </div>
        <div className="fg-kb-info-field">
          <div className="fg-kb-info-label">索引模型</div>
          <button
            type="button"
            className="fg-model-select"
            title={modelNames.embedding ? `当前库使用 ${modelNames.embedding}` : '选择索引模型'}
            onClick={() => openModelPicker('embedding')}
          >
            <span className="fg-brand-glyph" aria-hidden="true">
              <Icon name="sparkle" size={16} />
            </span>
            <span className={`m-name${modelNames.embedding ? '' : ' unset'}`}>
              {modelNames.embedding || '未配置'}
            </span>
            <span className="chev">
              <Icon name="chevron-down" size={12} />
            </span>
          </button>
        </div>
        <div className="fg-kb-info-field">
          <div className="fg-kb-info-label">文本理解模型</div>
          <button
            type="button"
            className="fg-model-select"
            title={modelNames.text ? `当前库使用 ${modelNames.text}` : '选择文本理解模型'}
            onClick={() => openModelPicker('text')}
          >
            <span className="fg-brand-glyph" aria-hidden="true">
              <Icon name="sparkle" size={16} />
            </span>
            <span className={`m-name${modelNames.text ? '' : ' unset'}`}>
              {modelNames.text || '未配置'}
            </span>
            <span className="chev">
              <Icon name="chevron-down" size={12} />
            </span>
          </button>
        </div>
        <div className="fg-kb-info-field">
          <div className="fg-kb-info-label">图片理解模型</div>
          <button
            type="button"
            className="fg-model-select"
            title={modelNames.image ? `当前库使用 ${modelNames.image}` : '选择图片理解模型'}
            onClick={() => openModelPicker('image')}
          >
            <span className="fg-brand-glyph" aria-hidden="true">
              <Icon name="sparkle" size={16} />
            </span>
            <span className={`m-name${modelNames.image ? '' : ' unset'}`}>
              {modelNames.image || '未配置'}
            </span>
            <span className="chev">
              <Icon name="chevron-down" size={12} />
            </span>
          </button>
        </div>
      </aside>

      {rowMenuPos
        ? (() => {
            const rowDoc = documents.find((item) => item.id === rowMenuPos.docId);
            if (!rowDoc) return null;
            return (
              <div
                className="fg-sort-menu fg-row-menu"
                role="menu"
                style={{ left: Math.min(rowMenuPos.x, window.innerWidth - 190), top: rowMenuPos.y }}
              >
                <button type="button" role="menuitem" onClick={() => openRowRename(rowDoc)}>
                  重命名
                </button>
                <button type="button" role="menuitem" onClick={() => void exportRowChunks(rowDoc)}>
                  导出分块
                </button>
                <button type="button" role="menuitem" onClick={() => openRowMove(rowDoc)}>
                  移动
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  onClick={() => openRowDelete(rowDoc)}
                >
                  删除
                </button>
              </div>
            );
          })()
        : null}

      {sortMenuPos ? (
        <div
          ref={sortMenuRef}
          className="fg-sort-menu"
          role="menu"
          style={{ left: Math.min(sortMenuPos.x, window.innerWidth - 190), top: sortMenuPos.y }}
        >
          {(
            [
              ['time', 'desc', '最近更新'],
              ['time', 'asc', '最早更新'],
              ['name', 'asc', '名称 A → Z'],
              ['name', 'desc', '名称 Z → A'],
            ] as Array<[DocumentSortKey, SortDirection, string]>
          ).map(([key, dir, label]) => (
            <button
              key={`${key}-${dir}`}
              type="button"
              role="menuitemradio"
              aria-checked={sortKey === key && sortDir === dir}
              className={sortKey === key && sortDir === dir ? 'active' : ''}
              onClick={() => {
                setSortKey(key);
                setSortDir(dir);
                setSortMenuPos(null);
              }}
            >
              {label}
              {sortKey === key && sortDir === dir ? <Icon name="check" size={13} /> : null}
            </button>
          ))}
        </div>
      ) : null}

      <Modal
        open={modal.type === 'edit'}
        title="编辑知识库"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="submit"
              form="kb-detail-edit-form"
              className="fg-btn-primary"
              disabled={busy}
            >
              {busy ? '保存中…' : '保存'}
            </button>
          </>
        }
      >
        <form
          id="kb-detail-edit-form"
          className="kb-form"
          onSubmit={(event) => void submitEdit(event)}
        >
          <div className="kb-field">
            <label className="kb-field-label" htmlFor="kb-detail-edit-name">
              名称
            </label>
            <input
              id="kb-detail-edit-name"
              className="kb-input"
              value={editName}
              maxLength={120}
              onChange={(event) => setEditName(event.target.value)}
            />
          </div>
          <div className="kb-field">
            <label className="kb-field-label" htmlFor="kb-detail-edit-desc">
              介绍
            </label>
            <textarea
              id="kb-detail-edit-desc"
              className="kb-textarea"
              value={editDesc}
              maxLength={2000}
              onChange={(event) => setEditDesc(event.target.value)}
            />
          </div>
          <FieldError>{editFieldError}</FieldError>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </form>
      </Modal>

      <Modal
        open={modal.type === 'folder'}
        title="新建文件夹"
        size="narrow"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="submit"
              form="kb-detail-folder-form"
              className="fg-btn-primary"
              disabled={busy}
            >
              {busy ? '创建中…' : '创建'}
            </button>
          </>
        }
      >
        <form
          id="kb-detail-folder-form"
          className="kb-form"
          onSubmit={(event) => void submitFolder(event)}
        >
          <div className="kb-field">
            <label className="kb-field-label" htmlFor="kb-detail-folder-name">
              文件夹名称
            </label>
            <input
              id="kb-detail-folder-name"
              className="kb-input"
              value={folderName}
              maxLength={120}
              placeholder="给文件夹取一个名字"
              onChange={(event) => setFolderName(event.target.value)}
            />
          </div>
          <FieldError>{folderError}</FieldError>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </form>
      </Modal>

      <Modal
        open={modal.type === 'failed'}
        title={`${kb.name} · 失败记录`}
        onClose={() => setModal({ type: 'none' })}
        footer={
          <button
            type="button"
            className="fg-btn-default"
            onClick={() => setModal({ type: 'none' })}
          >
            关闭
          </button>
        }
      >
        {failedDocs.length === 0 ? (
          <div className="fg-coll-empty">
            <Icon name="circle-check" size={36} />
            <b>暂无失败记录</b>
            <span>所有资料均已成功处理</span>
          </div>
        ) : (
          <div className="fg-train-err-list">
            {failedDocs.map((doc) => (
              <div className="fg-train-err-row" key={doc.id}>
                <div className="fg-train-err-main">
                  <span
                    className="fg-file-ico"
                    style={{ color: fileIconColor(doc.format, doc.name) }}
                  >
                    <Icon name={fileIconName(doc.format, doc.name)} size={17} />
                  </span>
                  <div>
                    <div className="fg-train-err-name">{doc.name}</div>
                    <div className="fg-train-err-msg">
                      {doc.error_message || '处理失败：文件解析或文本提取未完成。'}
                      {doc.error_code ? `（${doc.error_code}）` : ''}
                    </div>
                  </div>
                </div>
                <div className="fg-train-err-actions">
                  <button
                    type="button"
                    className="fg-btn-default"
                    onClick={() => setModal({ type: 'state', documentId: doc.id })}
                  >
                    查看
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal
        open={modal.type === 'state' || modal.type === 'document'}
        title={modal.type === 'document' ? '资料信息' : '处理状态'}
        size={modal.type === 'state' ? 'narrow' : 'default'}
        onClose={() => setModal({ type: 'none' })}
        footer={
          <button
            type="button"
            className="fg-btn-default"
            onClick={() => setModal({ type: 'none' })}
          >
            关闭
          </button>
        }
      >
        {contextDocument ? (
          modal.type === 'state' ? (
            <>
              <div className="fg-detail-state-steps">
                {(
                  [
                    ['获取数据', 'done', `已读取文件内容（${contextDocument.size_bytes} 字节）`],
                    [
                      '分割数据',
                      contextDocument.status === 'failed'
                        ? 'done'
                        : contextDocument.status === 'pending'
                          ? 'waiting'
                          : contextDocument.status === 'processing'
                            ? 'running'
                            : 'done',
                      '按照解析配置切分文本并生成分块',
                    ],
                    [
                      '生成索引',
                      contextDocument.status === 'failed'
                        ? 'error'
                        : contextDocument.status === 'pending'
                          ? 'waiting'
                          : contextDocument.status === 'processing'
                            ? 'running'
                            : 'done',
                      contextDocument.status === 'failed'
                        ? contextDocument.error_message || '索引处理失败，请检查模型配置或文件内容'
                        : contextDocument.status === 'pending'
                          ? '任务已进入队列，等待调度'
                          : contextDocument.status === 'processing'
                            ? '正在解析文本并写入向量索引'
                            : '已生成向量索引，可被检索',
                    ],
                  ] as Array<[string, 'done' | 'waiting' | 'running' | 'error', string]>
                ).map(([label, state, desc]) => (
                  <div className="fg-detail-step" key={label}>
                    <span
                      style={{
                        color:
                          state === 'done'
                            ? '#00a870'
                            : state === 'error'
                              ? '#e5484d'
                              : state === 'running'
                                ? '#3370ff'
                                : 'var(--fg-gray-400)',
                      }}
                    >
                      {state === 'error' ? (
                        <Icon name="circle-alert" size={17} />
                      ) : state === 'running' ? (
                        <span
                          className="spinner"
                          style={{ width: 15, height: 15 }}
                          aria-hidden="true"
                        />
                      ) : (
                        <Icon name={state === 'done' ? 'circle-check' : 'circle-dot'} size={17} />
                      )}
                    </span>
                    <div>
                      <div className="fg-detail-step-title">{label}</div>
                      <div className="fg-detail-step-desc">{desc}</div>
                    </div>
                    <span className="fg-detail-step-status">
                      {state === 'done'
                        ? '已完成'
                        : state === 'running'
                          ? '进行中'
                          : state === 'error'
                            ? '失败'
                            : state === 'waiting'
                              ? '排队中'
                              : '等待中'}
                    </span>
                  </div>
                ))}
              </div>
              <div className="fg-detail-state-meta">
                <span>处理模式：分块存储</span>
                <span>资料 ID：{contextDocument.id}</span>
              </div>
            </>
          ) : (
            <div className="kb-form">
              <div className="fg-kb-info-field" style={{ marginBottom: 8 }}>
                <div className="fg-kb-info-label">名称</div>
                <div className="fg-kb-info-value" style={{ wordBreak: 'break-all' }}>
                  {contextDocument.name}
                </div>
              </div>
              <div className="fg-kb-info-field" style={{ marginBottom: 8 }}>
                <div className="fg-kb-info-label">格式 / 大小</div>
                <div className="fg-kb-info-value">
                  {contextDocument.format.toUpperCase()} · {contextDocument.size_bytes} 字节
                </div>
              </div>
              <div className="fg-kb-info-field" style={{ marginBottom: 8 }}>
                <div className="fg-kb-info-label">状态 / 分块数</div>
                <div className="fg-kb-info-value">
                  {documentStatusMeta(contextDocument.status).label} · {contextDocument.chunk_count}{' '}
                  个分块
                </div>
              </div>
              <div className="fg-kb-info-field" style={{ marginBottom: 0 }}>
                <div className="fg-kb-info-label">更新时间</div>
                <div className="fg-kb-info-value">
                  {formatDetailDate(contextDocument.updated_at)}
                </div>
              </div>
              <p className="fg-detail-modal-hint">资料详情、分块查看与编辑将在后续版本开放。</p>
            </div>
          )
        ) : (
          <div className="fg-coll-empty">
            <b>资料不存在或已删除</b>
          </div>
        )}
      </Modal>

      <Modal
        open={modal.type === 'row_rename'}
        title="重命名"
        size="narrow"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-primary"
              disabled={busy}
              onClick={() => void submitRowRename()}
            >
              {busy ? '保存中…' : '保存'}
            </button>
          </>
        }
      >
        <div className="kb-form">
          <div className="kb-field">
            <label className="kb-field-label" htmlFor="kb-row-rename">
              资料名称
            </label>
            <input
              id="kb-row-rename"
              className="kb-input"
              value={rowName}
              maxLength={120}
              onChange={(event) => setRowName(event.target.value)}
            />
          </div>
          <FieldError>{rowFieldError}</FieldError>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'row_move'}
        title="移动资料"
        size="narrow"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-primary"
              disabled={busy}
              onClick={() => void submitRowMove()}
            >
              {busy ? '移动中…' : '确认移动'}
            </button>
          </>
        }
      >
        <div className="kb-form">
          <div className="kb-field">
            <label className="kb-field-label" htmlFor="kb-row-move-target">
              选择目标文件夹
            </label>
            <select
              id="kb-row-move-target"
              className="kb-input"
              value={moveTarget}
              onChange={(event) => setMoveTarget(event.target.value)}
            >
              <option value="">资料根目录</option>
              {collections.map((collection) => (
                <option key={collection.id} value={collection.id}>
                  {collection.name}
                </option>
              ))}
            </select>
          </div>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'row_delete'}
        title="删除资料"
        size="narrow"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-danger"
              disabled={busy}
              onClick={() => void submitRowDelete()}
            >
              {busy ? '删除中…' : '删除'}
            </button>
          </>
        }
      >
        <div className="kb-delete-content">
          <p className="kb-confirm-text">
            确定要删除「
            {documents.find(
              (item) => item.id === (modal.type === 'row_delete' ? modal.documentId : ''),
            )?.name ?? ''}
            」吗？
          </p>
          <p className="kb-del-warn">删除后其分块与索引将一并移除，且无法恢复。</p>
          {modalError ? (
            <p className="kb-form-error" style={{ marginTop: 10 }}>
              {modalError}
            </p>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'batch_delete'}
        title="批量删除资料"
        size="narrow"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-danger"
              disabled={busy}
              onClick={() => void submitBatchDelete()}
            >
              {busy ? '删除中…' : '删除'}
            </button>
          </>
        }
      >
        <div className="kb-delete-content">
          <p className="kb-confirm-text">确定要删除选中的 {selectedIds.length} 份资料吗？</p>
          <p className="kb-del-warn">删除后其分块与索引将一并移除，且无法恢复。</p>
          {modalError ? (
            <p className="kb-form-error" style={{ marginTop: 10 }}>
              {modalError}
            </p>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'batch_move'}
        title="移动资料"
        size="narrow"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-primary"
              disabled={busy}
              onClick={() => void submitBatchMove()}
            >
              {busy ? '移动中…' : '确认移动'}
            </button>
          </>
        }
      >
        <div className="kb-form">
          <div className="kb-field">
            <label className="kb-field-label" htmlFor="kb-detail-move-target">
              选择目标文件夹
            </label>
            <select
              id="kb-detail-move-target"
              className="kb-input"
              value={moveTarget}
              onChange={(event) => setMoveTarget(event.target.value)}
            >
              <option value="">资料根目录</option>
              {collections.map((collection) => (
                <option key={collection.id} value={collection.id}>
                  {collection.name}
                </option>
              ))}
            </select>
          </div>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'searchcfg'}
        title="搜索配置"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-primary"
              disabled={busy}
              onClick={() => void saveSearchConfig()}
            >
              {busy ? '保存中…' : '保存配置'}
            </button>
          </>
        }
      >
        <div className="fg-searchcfg-tabs" role="tablist">
          {(
            [
              ['search', '搜索设置'],
              ['rerank', '结果重排'],
              ['optimize', '问题优化'],
            ] as Array<['search' | 'rerank' | 'optimize', string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={configTab === key}
              className={`fg-searchcfg-tab${configTab === key ? ' active' : ''}`}
              onClick={() => setConfigTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {configTab === 'search' ? (
          <>
            {('hybrid' as const,
            [
              ['hybrid', '混合检索', '结合语义与关键词召回，默认推荐'],
              ['vector', '语义检索', '仅使用向量相似度召回'],
              ['keyword', '全文检索', '仅使用关键词匹配召回'],
            ] as Array<['hybrid' | 'vector' | 'keyword', string, string]>).map(
              ([value, label, desc]) => (
                <button
                  key={value}
                  type="button"
                  className={`fg-radio-card${configDraft.search_mode === value ? ' active' : ''}`}
                  aria-pressed={configDraft.search_mode === value}
                  onClick={() => setConfigDraft((prev) => ({ ...prev, search_mode: value }))}
                >
                  <span className="fg-radio-dot" />
                  <span>
                    <b>{label}</b>
                    <small>{desc}</small>
                  </span>
                </button>
              ),
            )}
            <div className="fg-range-row" style={{ marginTop: 16 }}>
              <label className="lbl" htmlFor="kb-search-topk">
                引用上限
              </label>
              <input
                type="range"
                min={1}
                max={20}
                step={1}
                value={configDraft.top_k}
                aria-label="引用上限滑块"
                onChange={(event) =>
                  setConfigDraft((prev) => ({ ...prev, top_k: Number(event.target.value) }))
                }
              />
              <input
                id="kb-search-topk"
                type="number"
                className="num"
                min={1}
                max={20}
                step={1}
                value={configDraft.top_k}
                onChange={(event) =>
                  setConfigDraft((prev) => ({ ...prev, top_k: Number(event.target.value) }))
                }
              />
            </div>
            <div className="fg-range-row">
              <label className="lbl" htmlFor="kb-search-threshold">
                最低相关度
              </label>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={configDraft.threshold}
                aria-label="最低相关度滑块"
                onChange={(event) =>
                  setConfigDraft((prev) => ({ ...prev, threshold: Number(event.target.value) }))
                }
              />
              <input
                id="kb-search-threshold"
                type="number"
                className="num"
                min={0}
                max={1}
                step={0.01}
                value={configDraft.threshold}
                onChange={(event) =>
                  setConfigDraft((prev) => ({ ...prev, threshold: Number(event.target.value) }))
                }
              />
            </div>
            {configError ? <p className="kb-form-error">{configError}</p> : null}
          </>
        ) : null}
        {configTab === 'rerank' ? (
          <div className="fg-switch-row">
            <span>结果重排（当前版本未配置 Rerank 能力）</span>
            <input type="checkbox" disabled aria-label="结果重排暂不可用" />
          </div>
        ) : null}
        {configTab === 'optimize' ? (
          <div className="fg-switch-row">
            <span>问题优化（当前版本未开放）</span>
            <input type="checkbox" disabled aria-label="问题优化暂不可用" />
          </div>
        ) : null}
      </Modal>

      <Modal
        open={modelPicker !== null}
        title={
          modelPicker === 'embedding'
            ? '选择索引模型'
            : modelPicker === 'text'
              ? '选择文本理解模型'
              : '选择图片理解模型'
        }
        onClose={() => !modelSaving && setModelPicker(null)}
        footer={
          modelPicker === 'embedding' ? (
            <>
              <button
                type="button"
                className="fg-btn-default"
                disabled={modelSaving}
                onClick={() => setModelPicker(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="fg-btn-primary"
                disabled={modelSaving || !embeddingConfirmId}
                onClick={() => {
                  if (embeddingConfirmId) {
                    void applyModelSelection('embedding', embeddingConfirmId);
                  }
                }}
              >
                {modelSaving ? '切换中…' : '确认切换并重建向量'}
              </button>
            </>
          ) : null
        }
      >
        <div className="kb-form">
          {modelPicker === 'text' ? (
            <p className="fg-model-picker-hint">
              用于问答对提取、自动补充索引等文本处理；未指定时跟随系统默认对话模型。
            </p>
          ) : null}
          {modelPicker === 'image' ? (
            <p className="fg-model-picker-hint">
              用于图片自动索引与图片理解；未配置时图片资料仅存档、不参与检索。
            </p>
          ) : null}
          {modelPicker === 'embedding' && embeddingConfirmId ? (
            <p className="fg-model-picker-warning" role="alert">
              切换索引模型后将重建全库向量（后台执行，期间旧向量不参与检索）。
            </p>
          ) : null}
          <div className="fg-model-picker-list" role="listbox">
            {modelPicker !== 'embedding' ? (
              <button
                type="button"
                role="option"
                aria-selected={
                  modelPicker === 'text'
                    ? !kb?.settings?.dataset_text_model_id
                    : !kb?.settings?.dataset_image_model_id
                }
                className={`fg-model-option${
                  (
                    modelPicker === 'text'
                      ? !kb?.settings?.dataset_text_model_id
                      : !kb?.settings?.dataset_image_model_id
                  )
                    ? ' active'
                    : ''
                }`}
                disabled={modelSaving}
                onClick={() => void applyModelSelection(modelPicker!, '')}
              >
                <span className="m-name">{modelPicker === 'text' ? '跟随系统默认' : '未配置'}</span>
                <span className="m-sub">
                  {modelPicker === 'text'
                    ? modelNames.embedding && bindings.chat
                      ? (models.find((model) => model.id === bindings.chat)?.name ??
                        '系统默认对话模型')
                      : '系统默认对话模型'
                    : '关闭图片理解与图片自动索引'}
                </span>
              </button>
            ) : null}
            {models
              .filter((model) => model.model_type === modelPicker && model.enabled !== false)
              .map((model) => {
                const selected =
                  modelPicker === 'embedding'
                    ? embeddingConfirmId === model.id ||
                      (!embeddingConfirmId && kb?.embedding_model_id === model.id)
                    : modelPicker === 'text'
                      ? kb?.settings?.dataset_text_model_id === model.id
                      : kb?.settings?.dataset_image_model_id === model.id;
                return (
                  <button
                    key={model.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`fg-model-option${selected ? ' active' : ''}`}
                    disabled={modelSaving}
                    onClick={() => {
                      if (modelPicker === 'embedding') {
                        if (model.id === kb?.embedding_model_id) {
                          setModelPicker(null);
                        } else {
                          setEmbeddingConfirmId(model.id);
                        }
                      } else {
                        void applyModelSelection(modelPicker!, model.id);
                      }
                    }}
                  >
                    <span className="m-name">{model.name}</span>
                    <span className="m-sub">
                      {model.model_type === 'embedding'
                        ? `单块上限 ${resolveEmbeddingChunkLimit(model)} Token`
                        : model.model_type === 'image'
                          ? '图片理解'
                          : '文本理解'}
                    </span>
                  </button>
                );
              })}
            {models.filter((model) => model.model_type === modelPicker && model.enabled !== false)
              .length === 0 ? (
              <p className="fg-model-picker-hint">暂无可用模型，请先在模型服务中启用。</p>
            ) : null}
          </div>
          {modelError ? <p className="kb-form-error">{modelError}</p> : null}
        </div>
      </Modal>
    </div>
  );
}
