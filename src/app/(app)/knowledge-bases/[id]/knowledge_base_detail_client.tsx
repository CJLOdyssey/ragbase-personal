'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ChangeEvent, FormEvent, ReactNode } from 'react';
import { Icon } from '@/components/icons';
import { KbModelBadge } from '@/components/model/kb_model_badge';
import { NoticeStrip } from '@/components/ui/notice_strip';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  buildFolderTree,
  buildSearchRequestBody,
  childCollections,
  buildKnowledgeBaseModelPatch,
  resolveKbEmbeddingModelItem,
  documentStatusMeta,
  documentProcessingModeLabel,
  fileIconKind,
  formatByteSize,
  formatDetailDate,
  formatSearchDuration,
  hasActiveDocuments,
  kbHasTrainingDocuments,
  normalizeSearchQuery,
  parseCollections,
  parseDocumentPage,
  parseRetrievalLogPage,
  parseSearchResponse,
  searchConfigFromRetrievalSettings,
  documentServerSort,
  retrievalLogToHistoryEntry,
  resolveModelNames,
  resultExcerpt,
  SEARCH_MODE_OPTIONS,
  searchModeLabel,
  tokensEstimate,
  toggleId,
  validateSearchConfig,
} from '@/lib/ui/kb_detail';
import { buildKbModelOptions, kbModelOptionsByType } from '@/lib/ui/kb_models';
import type { KbModelOption, ModelServiceLike } from '@/lib/ui/kb_models';
import { avatarFromSettings, fileToAvatarDataUrl } from '@/lib/ui/kb_avatar';
import { validateKnowledgeBaseForm } from '@/lib/ui/kb_list';
import { KB_FORM_VISIBLE_LIMITS } from '@/lib/shared/kb_limits';
import { IMAGE_INDEX_HINT } from '@/lib/ui/kb_import';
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

const DOC_PAGE_SIZE = 20;
const HISTORY_PAGE_SIZE = 8;

interface KnowledgeBaseDetailClientProps {
  kbId: string;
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
  | { type: 'folder_edit'; collectionId: string }
  | { type: 'folder_delete'; collectionId: string }
  | { type: 'folder_move'; collectionId: string }
  | { type: 'failed' }
  | { type: 'state'; documentId: string }
  | { type: 'searchcfg' }
  | { type: 'batch_delete' }
  | { type: 'batch_move' }
  | { type: 'row_rename'; documentId: string }
  | { type: 'row_move'; documentId: string }
  | { type: 'row_delete'; documentId: string }
  | { type: 'queue' }
  | { type: 'embed_confirm'; modelId: string };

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
  const kbTraining = kbHasTrainingDocuments(kb, documents);
  const [collections, setCollections] = useState<CollectionItem[]>([]);
  const [models, setModels] = useState<ModelListItem[]>([]);
  const [modelServices, setModelServices] = useState<ModelServiceLike[]>([]);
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
  const [docPage, setDocPage] = useState(1);
  const [docPagination, setDocPagination] = useState({
    page: 1,
    page_size: DOC_PAGE_SIZE,
    total: 0,
    has_more: false,
  });
  const [sortMenuPos, setSortMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [rowMenuPos, setRowMenuPos] = useState<{
    docId: string;
    x: number;
    y: number;
  } | null>(null);
  const [rowName, setRowName] = useState('');
  const [rowFieldError, setRowFieldError] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [togglingIds, setTogglingIds] = useState<string[]>([]);
  const [modal, setModal] = useState<DetailModal>({ type: 'none' });
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modelPicker, setModelPicker] = useState<'embedding' | 'text' | 'image' | null>(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  // Edit knowledge base modal fields
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editAvatar, setEditAvatar] = useState('');
  const [editFieldError, setEditFieldError] = useState<string | null>(null);
  // Folder modal
  const [folderName, setFolderName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  // Batch move
  const [moveTarget, setMoveTarget] = useState('');
  const [moveTouched, setMoveTouched] = useState(false);

  // Search test state
  const [searchConfig, setSearchConfig] = useState<SearchConfig>(() => ({
    ...searchConfigFromRetrievalSettings(null),
  }));
  const [configDraft, setConfigDraft] = useState<SearchConfig>(() => ({
    ...searchConfigFromRetrievalSettings(null),
  }));
  const [configTab, setConfigTab] = useState<'searchMode' | 'searchFilter' | 'queryOptimize'>(
    'searchMode',
  );
  const [cfgModelMenu, setCfgModelMenu] = useState<'rerank' | 'queryOptimize' | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPagination, setHistoryPagination] = useState({
    page: 1,
    page_size: HISTORY_PAGE_SIZE,
    total: 0,
    has_more: false,
  });
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [deletingHistoryId, setDeletingHistoryId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const requestSeqRef = useRef(0);
  const loadDocumentsRef = useRef<
    | ((
        filters?: FiltersState,
        options?: {
          silent?: boolean;
          page?: number;
          sortKey?: DocumentSortKey;
          sortDir?: SortDirection;
        },
      ) => void)
    | null
  >(null);
  const docPageRef = useRef(1);
  const sortKeyRef = useRef<DocumentSortKey>('time');
  const sortDirRef = useRef<SortDirection>('desc');
  const historyPageRef = useRef(1);
  const historySeqRef = useRef(0);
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
    async (
      nextFilters?: FiltersState,
      options?: {
        silent?: boolean;
        page?: number;
        sortKey?: DocumentSortKey;
        sortDir?: SortDirection;
      },
    ) => {
      const activeFilters = nextFilters ?? filtersRef.current;
      const pageNo = options?.page ?? docPageRef.current;
      const key = options?.sortKey ?? sortKeyRef.current;
      const dir = options?.sortDir ?? sortDirRef.current;
      const seq = ++requestSeqRef.current;
      if (!options?.silent) setDocsLoading(true);
      try {
        const query = buildQuery({
          page: pageNo,
          page_size: DOC_PAGE_SIZE,
          q: activeFilters.query || null,
          collection_id: activeFilters.folderId || null,
          sort: documentServerSort(key, dir),
        });
        const payload = await apiRequest<unknown>(
          `/api/v1/knowledge-bases/${kbId}/documents${query}`,
        );
        if (seq !== requestSeqRef.current) return;
        const page = parseDocumentPage(payload);
        if (page.items.length === 0 && page.pagination.page > 1 && page.pagination.total > 0) {
          const lastPage = Math.max(1, Math.ceil(page.pagination.total / DOC_PAGE_SIZE));
          docPageRef.current = lastPage;
          setDocPage(lastPage);
          window.setTimeout(
            () =>
              loadDocumentsRef.current?.(activeFilters, {
                silent: options?.silent,
                page: lastPage,
                sortKey: key,
                sortDir: dir,
              }),
            0,
          );
          return;
        }
        setDocuments(page.items);
        setDocPagination(page.pagination);
        docPageRef.current = page.pagination.page;
        setDocPage(page.pagination.page);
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

  useEffect(() => {
    loadDocumentsRef.current = (filtersArg, optionsArg) => {
      void loadDocuments(filtersArg, optionsArg);
    };
  }, [loadDocuments]);

  const refreshKbSummary = useCallback(async () => {
    try {
      const raw = await apiRequest<unknown>(`/api/v1/knowledge-bases/${kbId}`);
      if (!isRecord(raw) || typeof raw.id !== 'string') return;
      const next = raw as unknown as KnowledgeBaseDetailItem;
      setKb((prev) =>
        prev
          ? {
              ...prev,
              document_count: next.document_count ?? prev.document_count,
              chunk_count: next.chunk_count ?? prev.chunk_count,
              training_document_count: next.training_document_count ?? 0,
              updated_at: next.updated_at ?? prev.updated_at,
            }
          : next,
      );
    } catch {
      // Summary refresh is best-effort; document polling still reports failures.
    }
  }, [kbId]);

  const bootstrap = useCallback(async () => {
    try {
      const [kbRaw, docsRaw, collectionsRaw, modelsRaw, servicesRaw, retrievalRaw] =
        await Promise.all([
          apiRequest<unknown>(`/api/v1/knowledge-bases/${kbId}`),
          apiRequest<unknown>(
            `/api/v1/knowledge-bases/${kbId}/documents${buildQuery({
              page: 1,
              page_size: DOC_PAGE_SIZE,
              sort: documentServerSort('time', 'desc'),
            })}`,
          ),
          apiRequest<unknown>(`/api/v1/knowledge-bases/${kbId}/collections`),
          apiRequest<unknown>('/api/v1/models'),
          apiRequest<unknown>('/api/v1/model-services').catch(() => []),
          apiRequest<unknown>('/api/v1/settings/retrieval').catch(() => null),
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
      const serviceItems = Array.isArray(servicesRaw)
        ? (servicesRaw as ModelServiceLike[])
        : isRecord(servicesRaw) && Array.isArray(servicesRaw.items)
          ? (servicesRaw.items as ModelServiceLike[])
          : [];
      setKb(kbItem);
      setDocuments(page.items);
      setDocPagination(page.pagination);
      docPageRef.current = 1;
      setDocPage(1);
      sortKeyRef.current = 'time';
      sortDirRef.current = 'desc';
      setCollections(cols);
      setModels(modelItems);
      setModelServices(serviceItems);
      const initialSearchConfig = searchConfigFromRetrievalSettings(retrievalRaw);
      setSearchConfig(initialSearchConfig);
      setConfigDraft(initialSearchConfig);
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
    docPageRef.current = 1;
    setDocPage(1);
    void loadDocuments(filters, { silent: false, page: 1 });
  }, [filters, bootState, loadDocuments]);

  // Search tab history comes from persisted retrieval logs (per KB).
  const loadSearchHistory = useCallback(
    async (pageNo: number) => {
      const seq = ++historySeqRef.current;
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const query = buildQuery({ page: pageNo, page_size: HISTORY_PAGE_SIZE, kb_id: kbId });
        const payload = await apiRequest<unknown>(`/api/v1/retrieval-logs${query}`);
        if (seq !== historySeqRef.current) return;
        const page = parseRetrievalLogPage(payload);
        setSearchHistory(page.items.map(retrievalLogToHistoryEntry));
        setHistoryPagination(page.pagination);
        historyPageRef.current = page.pagination.page;
        setHistoryPage(page.pagination.page);
      } catch (error) {
        if (seq !== historySeqRef.current) return;
        setHistoryError(getApiErrorMessage(error, '加载测试历史失败，请稍后重试'));
      } finally {
        if (seq === historySeqRef.current) setHistoryLoading(false);
      }
    },
    [kbId],
  );

  useEffect(() => {
    if (tab !== 'search' || bootState !== 'ready') return;
    void loadSearchHistory(historyPageRef.current);
  }, [tab, bootState, loadSearchHistory]);

  const deleteSearchHistory = async (entryId: string) => {
    if (deletingHistoryId) return;
    setDeletingHistoryId(entryId);
    try {
      await apiRequest<unknown>(`/api/v1/retrieval-logs/${entryId}`, { method: 'DELETE' });
      if (activeHistoryId === entryId) {
        setActiveHistoryId(null);
        setSearchResult(null);
      }
      const nextTotal = Math.max(0, historyPagination.total - 1);
      const maxPage = Math.max(1, Math.ceil(nextTotal / HISTORY_PAGE_SIZE));
      await loadSearchHistory(Math.min(historyPageRef.current, maxPage));
      showToast('已删除测试历史', 'success');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'RETRIEVAL_LOG_NOT_FOUND') {
        const nextTotal = Math.max(0, historyPagination.total - 1);
        const maxPage = Math.max(1, Math.ceil(nextTotal / HISTORY_PAGE_SIZE));
        await loadSearchHistory(Math.min(historyPageRef.current, maxPage));
      }
      showToast(getApiErrorMessage(error, '删除测试历史失败，请稍后重试'), 'error');
    } finally {
      setDeletingHistoryId(null);
    }
  };

  // Keep real import job statuses fresh while documents are pending/processing.
  useEffect(() => {
    if (bootState !== 'ready' || (!hasActiveDocuments(documents) && !kbTraining)) return;
    const timer = window.setInterval(() => {
      void loadDocuments(latestFiltersRef.current, { silent: true });
      void refreshKbSummary();
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [documents, kbTraining, bootState, loadDocuments, refreshKbSummary]);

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
  // 服务端已按 sort 排序并分页，前端不再本地排序。
  const sortedDocs = documents;
  const maxDocPage = Math.max(1, Math.ceil(docPagination.total / DOC_PAGE_SIZE));
  const goDocPage = (next: number) => {
    const target = Math.min(maxDocPage, Math.max(1, next));
    if (target === docPageRef.current) return;
    docPageRef.current = target;
    setDocPage(target);
    void loadDocuments(latestFiltersRef.current, { page: target });
  };
  const modelNames = useMemo(
    () => (kb ? resolveModelNames(kb, models) : { embedding: '', text: '自动选择', image: '' }),
    [kb, models],
  );
  const embeddingModelItem = useMemo(
    () => (kb ? resolveKbEmbeddingModelItem(kb, models) : null),
    [kb, models],
  );
  const modelOptions = useMemo(
    () => buildKbModelOptions(models, modelServices),
    [models, modelServices],
  );
  const modelOptionMap = useMemo(
    () => new Map(modelOptions.map((option) => [option.id, option])),
    [modelOptions],
  );
  const embeddingOption = embeddingModelItem
    ? modelOptionMap.get(embeddingModelItem.id)
    : undefined;
  const textModelId = kb
    ? typeof kb.settings?.dataset_text_model_id === 'string'
      ? (kb.settings.dataset_text_model_id as string)
      : null
    : null;
  const imageModelId = kb
    ? typeof kb.settings?.dataset_image_model_id === 'string'
      ? (kb.settings.dataset_image_model_id as string)
      : null
    : null;
  const textOption = textModelId ? modelOptionMap.get(textModelId) : undefined;
  const imageOption = imageModelId ? modelOptionMap.get(imageModelId) : undefined;
  const chatModelOptions = useMemo(
    () => kbModelOptionsByType(modelOptions, 'chat'),
    [modelOptions],
  );
  const rerankModelOptions = useMemo(
    () => kbModelOptionsByType(modelOptions, 'rerank'),
    [modelOptions],
  );
  const folderTree = useMemo(() => buildFolderTree(collections), [collections]);
  const trainingDocs = useMemo(
    () => documents.filter((doc) => doc.status === 'pending' || doc.status === 'processing'),
    [documents],
  );

  const openModelPicker = (kind: 'embedding' | 'text' | 'image') => {
    setModelPicker(kind);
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
      setModal({ type: 'none' });
      if (kind === 'embedding') {
        showToast('索引模型已切换，正在后台重建全库向量', 'success');
        void loadDocuments(filtersRef.current, { silent: true });
        void refreshKbSummary();
      } else {
        showToast(kind === 'text' ? '文本理解模型已更新' : '图片理解模型已更新', 'success');
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === 'KB_TRAINING_IN_PROGRESS') {
        void refreshKbSummary();
      }
      setModelError(getApiErrorMessage(error));
    } finally {
      setModelSaving(false);
    }
  };
  const failedDocs = useMemo(() => documents.filter((doc) => doc.status === 'failed'), [documents]);
  const modalDocument = useMemo(() => {
    if (modal.type !== 'state') return null;
    return documents.find((doc) => doc.id === modal.documentId) ?? null;
  }, [modal, documents]);
  const allVisibleSelected = useMemo(
    () => sortedDocs.length > 0 && sortedDocs.every((doc) => selectedIds.includes(doc.id)),
    [sortedDocs, selectedIds],
  );
  const totalVisibleCount = docPagination.total + childFolders.length;
  const hasFilter = Boolean(filters.query || filters.folderId);

  const refreshAfterMutation = useCallback(async () => {
    await loadDocuments(filtersRef.current, { silent: false });
    await refreshKbSummary();
  }, [loadDocuments, refreshKbSummary]);

  const openEditModal = () => {
    if (!kb) return;
    setEditName(kb.name);
    setEditDesc(kb.description ?? '');
    setEditAvatar(avatarFromSettings(kb.settings));
    setEditFieldError(null);
    setModalError(null);
    setModal({ type: 'edit' });
  };

  const handleAvatarPick = async (
    event: ChangeEvent<HTMLInputElement>,
    apply: (dataUrl: string) => void,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      apply(dataUrl);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '头像处理失败', 'error');
    }
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!kb) return;
    const validation = validateKnowledgeBaseForm({ name: editName, description: editDesc });
    if (!validation.valid) {
      setEditFieldError(validation.errors.name ?? validation.errors.description ?? '');
      return;
    }
    const name = validation.name;
    const description = validation.description;
    setBusy(true);
    setModalError(null);
    try {
      const nextSettings = { ...(kb.settings ?? {}) };
      delete nextSettings.search;
      if (editAvatar) nextSettings.avatar = editAvatar;
      else delete nextSettings.avatar;
      const updated = await apiRequest<KnowledgeBaseDetailItem>(`/api/v1/knowledge-bases/${kbId}`, {
        method: 'PATCH',
        body: { name, description, settings: nextSettings },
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
      if (modal.type === 'folder_edit') {
        const updated = await apiRequest<CollectionItem>(
          `/api/v1/collections/${modal.collectionId}`,
          {
            method: 'PATCH',
            body: { name },
          },
        );
        setCollections((prev) =>
          prev.map((collection) => (collection.id === updated.id ? updated : collection)),
        );
        showToast('文件夹已重命名', 'success');
      } else {
        const created = await apiRequest<CollectionItem>(
          `/api/v1/knowledge-bases/${kbId}/collections`,
          {
            method: 'POST',
            body: { name, parent_id: filters.folderId ?? undefined },
          },
        );
        setCollections((prev) => [...prev, created]);
        showToast('文件夹已创建', 'success');
      }
      setModal({ type: 'none' });
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openFolderEdit = (collection: CollectionItem) => {
    setRowMenuPos(null);
    setFolderName(collection.name);
    setFolderError(null);
    setModalError(null);
    setModal({ type: 'folder_edit', collectionId: collection.id });
  };

  const openFolderDelete = (collection: CollectionItem) => {
    setRowMenuPos(null);
    setModalError(null);
    setModal({ type: 'folder_delete', collectionId: collection.id });
  };

  const submitFolderDelete = async () => {
    if (modal.type !== 'folder_delete') return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>(`/api/v1/collections/${modal.collectionId}`, {
        method: 'DELETE',
      });
      const removedId = modal.collectionId;
      const idsToRemove = new Set<string>([removedId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const collection of collections) {
          if (
            collection.parent_id &&
            idsToRemove.has(collection.parent_id) &&
            !idsToRemove.has(collection.id)
          ) {
            idsToRemove.add(collection.id);
            grew = true;
          }
        }
      }
      setCollections((prev) => prev.filter((collection) => !idsToRemove.has(collection.id)));
      if (filters.folderId && idsToRemove.has(filters.folderId)) {
        setFilters((prev) => ({ ...prev, folderId: null }));
      }
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast('文件夹已删除', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openFolderMove = (collection: CollectionItem) => {
    setRowMenuPos(null);
    setMoveTarget(collection.parent_id ?? '');
    setMoveTouched(false);
    setModalError(null);
    setModal({ type: 'folder_move', collectionId: collection.id });
  };

  const applyFolderMove = async (target: string | null) => {
    if (modal.type !== 'folder_move') return;
    setBusy(true);
    setModalError(null);
    try {
      const updated = await apiRequest<CollectionItem>(
        `/api/v1/collections/${modal.collectionId}`,
        {
          method: 'PATCH',
          body: { parent_id: target || null },
        },
      );
      setCollections((prev) =>
        prev.map((collection) => (collection.id === updated.id ? updated : collection)),
      );
      setModal({ type: 'none' });
      showToast('移动成功', 'success');
    } catch (error) {
      setModalError(getApiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const retrainDocument = async (documentId: string) => {
    setDocActionError(null);
    try {
      await apiRequest<unknown>(`/api/v1/documents/${documentId}/reindex`, {
        method: 'POST',
        body: {},
      });
      showToast('已重新加入训练队列', 'success');
      await refreshAfterMutation();
    } catch (error) {
      setDocActionError(getApiErrorMessage(error));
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

  const submitBatchDownload = async () => {
    if (selectedIds.length === 0 || batchDownloading) return;
    setBatchDownloading(true);
    try {
      const result = await apiRequest<{ ticket: string; expires_at: string }>(
        '/api/v1/documents/batch-download',
        { method: 'POST', body: { ids: selectedIds } },
      );
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.setAttribute('aria-hidden', 'true');
      iframe.src = `/api/v1/documents/batch-download?ticket=${encodeURIComponent(result.ticket)}`;
      document.body.appendChild(iframe);
      window.setTimeout(() => iframe.remove(), 60_000);
      showToast('已开始打包下载原文', 'success');
    } catch (error) {
      showToast(getApiErrorMessage(error, '批量下载失败，请稍后重试'), 'error');
    } finally {
      setBatchDownloading(false);
    }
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
    setMoveTouched(false);
    setModalError(null);
    setModal({ type: 'batch_move' });
  };

  const applyBatchMove = async (target: string | null) => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>('/api/v1/documents/batch', {
        method: 'POST',
        body: { ids: selectedIds, action: 'move', collection_id: target || null },
      });
      setSelectedIds([]);
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast('移动成功', 'success');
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
    setMoveTouched(false);
    setModalError(null);
    setModal({ type: 'row_move', documentId: doc.id });
  };

  const applyRowMove = async (target: string | null) => {
    if (modal.type !== 'row_move') return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest<unknown>(`/api/v1/documents/${modal.documentId}`, {
        method: 'PATCH',
        body: { collection_id: target || null },
      });
      setModal({ type: 'none' });
      await refreshAfterMutation();
      showToast('移动成功', 'success');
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
    setConfigDraft({ ...searchConfig });
    setConfigTab('searchMode');
    setCfgModelMenu(null);
    setConfigError(null);
    setModalError(null);
    setModal({ type: 'searchcfg' });
  };

  const confirmSearchConfig = () => {
    const checked = validateSearchConfig(configDraft);
    if (!checked.valid) {
      setConfigError(checked.error);
      return;
    }
    setConfigError(null);
    setCfgModelMenu(null);
    setSearchConfig(checked.value);
    setConfigDraft(checked.value);
    setModal({ type: 'none' });
    showToast('搜索配置已更新', 'success');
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
      void startedAt;
      setSearchResult(response);
      setActiveHistoryId(null);
      setNowMs(Date.now());
      // 检索日志由服务端落库（含无命中记录），刷新历史即持久化。
      historyPageRef.current = 1;
      setHistoryPage(1);
      void loadSearchHistory(1);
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

  const openItemDetail = (documentId: string, chunkId?: string, edit = false) => {
    const params: string[] = [];
    if (chunkId) params.push(`chunk=${encodeURIComponent(chunkId)}`);
    if (edit) params.push('edit=1');
    const suffix = params.length > 0 ? `?${params.join('&')}` : '';
    router.push(`/knowledge-bases/${kbId}/items/${documentId}${suffix}`);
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

  const kbAvatar = avatarFromSettings(kb.settings);
  const renderMoveTree = (excludeId?: string) => {
    const tree = excludeId ? buildFolderTree(collections, excludeId) : folderTree;
    return (
      <div className="fg-folder-body">
        <div className="fg-move-tree" role="tree">
          <button
            type="button"
            role="treeitem"
            aria-selected={moveTarget === ''}
            className={`fg-move-row${moveTarget === '' ? ' sel' : ''}`}
            onClick={() => {
              setMoveTarget('');
              setMoveTouched(true);
            }}
          >
            <span className="fg-move-main">
              <Icon name="folder" size={16} />
              <span>根目录</span>
            </span>
            {moveTarget === '' ? (
              <span className="fg-move-check">
                <Icon name="check" size={15} />
              </span>
            ) : null}
          </button>
          {tree.map((folder) => {
            const on = moveTarget === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                role="treeitem"
                aria-selected={on}
                className={`fg-move-row${on ? ' sel' : ''}`}
                style={{ paddingLeft: 22 + Math.min(folder.depth, 4) * 18 }}
                onClick={() => {
                  setMoveTarget(folder.id);
                  setMoveTouched(true);
                }}
              >
                <span className="fg-move-main">
                  <Icon name="folder" size={16} />
                  <span>{folder.name}</span>
                </span>
                {on ? (
                  <span className="fg-move-check">
                    <Icon name="check" size={15} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {modalError ? <p className="kb-form-error">{modalError}</p> : null}
      </div>
    );
  };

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
                <Icon name="book-open" size={12} />
                知识库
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
          <div className="fg-kb-nav-right">
            {trainingDocs.length > 0 ? (
              <button
                type="button"
                className="fg-btn-default fg-kb-queue-btn"
                onClick={() => setModal({ type: 'queue' })}
              >
                处理队列
              </button>
            ) : null}
          </div>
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
                      异常列表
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
                      <col style={{ width: 52 }} />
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
                        <th className="col-more" aria-label="更多操作" />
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
                              <td className="col-more">
                                <button
                                  type="button"
                                  className="fg-row-more"
                                  aria-haspopup="menu"
                                  aria-expanded={rowMenuPos?.docId === folder.id}
                                  aria-label={`更多操作：${folder.name}`}
                                  title="更多"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    const rect = event.currentTarget.getBoundingClientRect();
                                    setRowMenuPos(
                                      rowMenuPos?.docId === folder.id
                                        ? null
                                        : {
                                            docId: folder.id,
                                            x: rect.right - 150,
                                            y: rect.bottom + 4,
                                          },
                                    );
                                  }}
                                >
                                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                                </button>
                              </td>
                            </tr>
                          ))}
                          {sortedDocs.map((doc) => {
                            const status = documentStatusMeta(doc.status);
                            const checked = selectedIds.includes(doc.id);
                            return (
                              <tr
                                key={doc.id}
                                className="clickable"
                                onClick={() => openItemDetail(doc.id)}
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
                                <td>
                                  <span>{documentProcessingModeLabel(doc)}</span>
                                </td>
                                <td>
                                  <span>{doc.chunk_count}</span>
                                </td>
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
                                    <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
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

              {docPagination.total > DOC_PAGE_SIZE ? (
                <div className="fg-coll-pagination">
                  <span className="fg-pager-total">总数: {docPagination.total}</span>
                  <div className="fg-pager">
                    <button
                      type="button"
                      aria-label="第一页"
                      disabled={docPage <= 1}
                      onClick={() => goDocPage(1)}
                    >
                      «
                    </button>
                    <button
                      type="button"
                      aria-label="上一页"
                      disabled={docPage <= 1}
                      onClick={() => goDocPage(docPage - 1)}
                    >
                      ‹
                    </button>
                    <span className="fg-pager-num">{docPage}</span>
                    <span className="fg-pager-sep">/</span>
                    <span className="fg-pager-max">{maxDocPage}</span>
                    <button
                      type="button"
                      aria-label="下一页"
                      disabled={docPage >= maxDocPage}
                      onClick={() => goDocPage(docPage + 1)}
                    >
                      ›
                    </button>
                    <button
                      type="button"
                      aria-label="最后一页"
                      disabled={docPage >= maxDocPage}
                      onClick={() => goDocPage(maxDocPage)}
                    >
                      »
                    </button>
                  </div>
                  <span className="fg-pager-size">
                    <b>{DOC_PAGE_SIZE}</b> / 页
                  </span>
                </div>
              ) : null}

              {selectedIds.length > 0 ? (
                <div className="fg-float-bar" role="region" aria-label="批量操作">
                  <span className="selected-n">已选 {selectedIds.length} 项</span>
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
                  <button
                    type="button"
                    className="link"
                    disabled={batchDownloading}
                    onClick={() => void submitBatchDownload()}
                  >
                    <Icon name="download" size={13} /> {batchDownloading ? '正在打包…' : '批量下载'}
                  </button>
                  <button type="button" className="link" onClick={openBatchMove}>
                    批量移动
                  </button>
                  <button type="button" className="link danger" onClick={openBatchDelete}>
                    <Icon name="trash" size={13} /> 批量删除文件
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
                    title={IMAGE_INDEX_HINT}
                    aria-label={IMAGE_INDEX_HINT}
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
                <div className="fg-test-history-title">
                  <span>测试历史</span>
                  <small>共 {historyPagination.total} 条</small>
                </div>
                {historyError ? (
                  <div className="fg-test-history-state error" role="alert">
                    <span>{historyError}</span>
                    <button
                      type="button"
                      className="link"
                      onClick={() => void loadSearchHistory(historyPageRef.current)}
                    >
                      重试
                    </button>
                  </div>
                ) : historyLoading && searchHistory.length === 0 ? (
                  <div className="fg-test-history-state" role="status">
                    正在加载测试历史…
                  </div>
                ) : searchHistory.length === 0 ? (
                  <div className="fg-test-history-state">
                    暂无测试历史，运行一次测试后会保留在这里
                  </div>
                ) : (
                  <>
                    <div className="fg-test-history">
                      {searchHistory.map((entry) => (
                        <div
                          key={entry.id}
                          role="button"
                          tabIndex={0}
                          className={`fg-history-item${entry.id === activeHistoryId ? ' active' : ''}`}
                          onClick={() => {
                            setActiveHistoryId(entry.id);
                            setSearchResult(null);
                            setSearchQuery(entry.query);
                            setSearchError(null);
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== 'Enter' && event.key !== ' ') return;
                            event.preventDefault();
                            setActiveHistoryId(entry.id);
                            setSearchResult(null);
                            setSearchQuery(entry.query);
                            setSearchError(null);
                          }}
                        >
                          <span className="hq">{entry.query}</span>
                          <span className="htime">{relativeHistoryTime(entry.at, nowMs)}</span>
                          <button
                            type="button"
                            className="hdel"
                            title="删除记录"
                            aria-label={`删除测试历史：${entry.query}`}
                            disabled={deletingHistoryId === entry.id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void deleteSearchHistory(entry.id);
                            }}
                          >
                            <Icon name="trash" size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                    {historyPagination.total > HISTORY_PAGE_SIZE ? (
                      <div className="fg-history-pager">
                        <button
                          type="button"
                          aria-label="上一页历史"
                          disabled={historyLoading || historyPage <= 1}
                          onClick={() => void loadSearchHistory(historyPage - 1)}
                        >
                          ‹
                        </button>
                        <span>
                          {historyPage} /{' '}
                          {Math.max(1, Math.ceil(historyPagination.total / HISTORY_PAGE_SIZE))}
                        </span>
                        <button
                          type="button"
                          aria-label="下一页历史"
                          disabled={
                            historyLoading ||
                            historyPage >= Math.ceil(historyPagination.total / HISTORY_PAGE_SIZE)
                          }
                          onClick={() => void loadSearchHistory(historyPage + 1)}
                        >
                          ›
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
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
                            <td>{activeResult.limit ?? activeResult.top_k}</td>
                            <td>{activeResult.threshold}</td>
                            <td className={activeResult.rerank_applied ? 'on' : 'close'}>
                              {activeResult.rerank_applied ? '开启' : '关闭'}
                            </td>
                            <td className={activeResult.query_optimized ? 'on' : 'close'}>
                              {activeResult.query_optimized ? '开启' : '关闭'}
                            </td>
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
                            <div className={`fg-result-text${citation.text ? '' : ' muted'}`}>
                              {citation.text
                                ? resultExcerpt(citation.text)
                                : '历史记录不含分块正文快照，点击「查看资料」定位原文'}
                            </div>
                            <div className="fg-result-foot">
                              <span className="fg-result-actions">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openItemDetail(citation.document_id, citation.chunk_id, true)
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
                                    onClick={() => openItemDetail(citation.document_id)}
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
          <span className={`fg-kb-avatar${kbAvatar ? ' has-img' : ''}`}>
            {kbAvatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={kbAvatar} alt="" />
            ) : (
              <Icon name="book-open" size={13} />
            )}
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
          <div className="fg-kb-info-label">索引模型</div>
          <button
            type="button"
            className={`fg-model-select kbd-model-select${kbTraining ? ' is-disabled' : ''}`}
            title={
              kbTraining
                ? '知识库有训练中或正在重建的索引'
                : embeddingOption
                  ? `当前使用：${embeddingOption.name}${
                      embeddingOption.providerLabel ? `（${embeddingOption.providerLabel}）` : ''
                    }；点击修改`
                  : '请选择索引模型；若暂无可用嵌入模型，请先前往「模型服务」配置'
            }
            aria-disabled={kbTraining}
            onClick={() => {
              if (kbTraining) {
                showToast('知识库有训练中或正在重建的索引', 'warning');
                return;
              }
              openModelPicker('embedding');
            }}
          >
            <span className="fg-brand-glyph" aria-hidden="true">
              <KbModelBadge brandKey={embeddingOption?.brandKey} size={16} />
            </span>
            <span className={`m-name${embeddingOption ? '' : ' unset'}`}>
              {embeddingOption?.name ?? '请选择索引模型'}
            </span>
            <span className="chev">
              <Icon name="chevron-down" size={12} />
            </span>
          </button>
          {!embeddingOption ? (
            <div className="fg-kb-info-sub" role="status">
              当前知识库尚未配置索引模型，请点击选择已启用的嵌入模型
            </div>
          ) : null}
        </div>
        <div className="fg-kb-info-field">
          <div className="fg-kb-info-label">文本理解模型</div>
          <button
            type="button"
            className="fg-model-select kbd-model-select"
            title={`当前使用：${textOption?.name ?? modelNames.text}；仅用于导入 QA 抽取与自动索引增强；点击修改`}
            onClick={() => openModelPicker('text')}
          >
            <span className="fg-brand-glyph" aria-hidden="true">
              <KbModelBadge brandKey={textOption?.brandKey} size={16} />
            </span>
            <span className={`m-name${textOption ? '' : ' unset'}`}>
              {textOption?.name ?? modelNames.text}
            </span>
            <span className="chev">
              <Icon name="chevron-down" size={12} />
            </span>
          </button>
          <div className="fg-kb-info-sub">
            仅用于导入 QA 抽取与自动索引增强；问答对话模型请在对话页单独选择
          </div>
        </div>
        <div className="fg-kb-info-field">
          <div className="fg-kb-info-label">图片理解模型</div>
          <button
            type="button"
            className="fg-model-select kbd-model-select"
            title={`当前使用：${imageOption?.name ?? '不设置'}；点击修改`}
            onClick={() => openModelPicker('image')}
          >
            <span className="fg-brand-glyph" aria-hidden="true">
              <KbModelBadge brandKey={imageOption?.brandKey} size={16} />
            </span>
            <span className={`m-name${imageOption ? '' : ' unset'}`}>
              {imageOption?.name ?? '不设置'}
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
            if (!rowDoc) {
              const folder = collections.find((item) => item.id === rowMenuPos.docId);
              if (!folder) return null;
              return (
                <div
                  className="fg-sort-menu fg-row-menu"
                  role="menu"
                  style={{
                    left: Math.min(rowMenuPos.x, window.innerWidth - 190),
                    top: rowMenuPos.y,
                  }}
                >
                  <button type="button" role="menuitem" onClick={() => openFolderEdit(folder)}>
                    重命名
                  </button>
                  <button type="button" role="menuitem" onClick={() => openFolderMove(folder)}>
                    移动
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="danger"
                    onClick={() => openFolderDelete(folder)}
                  >
                    删除
                  </button>
                </div>
              );
            }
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
                sortKeyRef.current = key;
                sortDirRef.current = dir;
                docPageRef.current = 1;
                setDocPage(1);
                setSortMenuPos(null);
                void loadDocuments(latestFiltersRef.current, {
                  silent: false,
                  page: 1,
                  sortKey: key,
                  sortDir: dir,
                });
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
        title="编辑信息"
        panelClassName="fg-modal fg-modal-sm"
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
              {busy ? '保存中…' : '确认'}
            </button>
          </>
        }
      >
        <form
          id="kb-detail-edit-form"
          className="fg-kb-form"
          onSubmit={(event) => void submitEdit(event)}
        >
          <div className="fg-field">
            <div className="fg-field-label">头像 &amp; 名称</div>
            <div className="fg-name-row">
              <input
                type="file"
                id="kb-detail-avatar-file"
                hidden
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => void handleAvatarPick(event, setEditAvatar)}
              />
              <button
                type="button"
                className="fg-avatar-btn fg-avatar-pick"
                title="设置头像"
                aria-label="设置头像"
                onClick={() => document.getElementById('kb-detail-avatar-file')?.click()}
              >
                {editAvatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={editAvatar} alt="" />
                ) : (
                  <Icon name="book-open" size={18} />
                )}
              </button>
              <input
                id="kb-detail-edit-name"
                className="fg-input"
                value={editName}
                maxLength={KB_FORM_VISIBLE_LIMITS.editName}
                placeholder="给知识库取一个名字"
                onChange={(event) => setEditName(event.target.value)}
              />
            </div>
          </div>
          <div className="fg-field">
            <label className="fg-field-label" htmlFor="kb-detail-edit-desc">
              介绍
            </label>
            <textarea
              id="kb-detail-edit-desc"
              className="fg-textarea"
              value={editDesc}
              maxLength={KB_FORM_VISIBLE_LIMITS.description}
              placeholder="请输入介绍（选填）"
              onChange={(event) => setEditDesc(event.target.value)}
            />
          </div>
          <FieldError>{editFieldError}</FieldError>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </form>
      </Modal>

      <Modal
        open={modal.type === 'folder' || modal.type === 'folder_edit'}
        title={modal.type === 'folder_edit' ? '编辑文件夹' : '创建文件夹'}
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <button
            type="submit"
            form="kb-detail-folder-form"
            className="fg-btn-primary"
            disabled={busy}
          >
            {busy ? '提交中…' : '确认'}
          </button>
        }
      >
        <form
          id="kb-detail-folder-form"
          className="fg-folder-body"
          onSubmit={(event) => void submitFolder(event)}
        >
          <input
            id="kb-detail-folder-name"
            className="fg-input"
            value={folderName}
            maxLength={100}
            placeholder="输入文件夹名称"
            autoFocus
            onChange={(event) => setFolderName(event.target.value)}
          />
          <FieldError>{folderError}</FieldError>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </form>
      </Modal>

      <Modal
        open={modal.type === 'folder_delete'}
        title="删除文件夹"
        panelClassName="fg-modal fg-modal-sm"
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
              onClick={() => void submitFolderDelete()}
            >
              {busy ? '删除中…' : '删除'}
            </button>
          </>
        }
      >
        <div className="fg-modal-plain">
          <p className="fg-confirm-text">确认删除该文件夹及里面所有内容？</p>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'queue'}
        title="排队情况"
        panelClassName="fg-modal fg-modal-sm"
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
        <div className="fg-queue-list">
          {trainingDocs.length === 0 ? (
            <div className="fg-queue-empty">{kb.name} 当前没有排队或处理中的任务</div>
          ) : (
            trainingDocs.map((doc) => {
              const status = documentStatusMeta(doc.status);
              return (
                <div className="fg-queue-row" key={doc.id}>
                  <span className="fg-queue-name" title={doc.name}>
                    {doc.name}
                  </span>
                  <span className={`fg-status ${status.cls}`}>
                    <span className="dot" />
                    <span>{status.label}</span>
                  </span>
                </div>
              );
            })
          )}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'failed'}
        title={`${kb.name} · 异常列表`}
        panelClassName="fg-modal"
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
            <b>暂无异常资料</b>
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
                  <button
                    type="button"
                    className="fg-btn-primary"
                    onClick={() => {
                      setModal({ type: 'none' });
                      void retrainDocument(doc.id);
                    }}
                  >
                    重新处理
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal
        open={modal.type === 'state'}
        title="处理状态"
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              onClick={() => setModal({ type: 'none' })}
            >
              关闭
            </button>
            {contextDocument?.status === 'failed' ? (
              <button
                type="button"
                className="fg-btn-primary"
                onClick={() => {
                  const id = contextDocument.id;
                  setModal({ type: 'none' });
                  void retrainDocument(id);
                }}
              >
                重新训练
              </button>
            ) : null}
          </>
        }
      >
        {contextDocument ? (
          <>
            <div className="fg-detail-state-steps">
              {(
                [
                  [
                    '获取数据',
                    'done',
                    contextDocument.status === 'failed'
                      ? '数据读取成功'
                      : `已读取文件内容，共 ${formatByteSize(contextDocument.size_bytes)}`,
                  ],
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
                      ? contextDocument.error_message || '训练异常，请检查模型配置后重新索引'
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
                          ? 'var(--color-success)'
                          : state === 'error'
                            ? 'var(--color-danger)'
                            : state === 'running'
                              ? 'var(--color-accent)'
                              : 'var(--color-text-subtle)',
                      marginTop: 1,
                    }}
                  >
                    {state === 'error' ? (
                      <Icon name="circle-alert" size={17} />
                    ) : state === 'running' ? (
                      <span
                        className="spinner"
                        style={{ width: 15, height: 15, borderWidth: 2 }}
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
              <span>
                处理模式：
                {contextDocument ? documentProcessingModeLabel(contextDocument) : '分块存储'}
              </span>
              <span>资料 ID：{contextDocument.id}</span>
            </div>
          </>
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
        title="移动"
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => void applyRowMove(null)}
            >
              移动到根目录
            </button>
            <span style={{ flex: 1 }} />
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
              disabled={busy || !moveTouched}
              onClick={() => void applyRowMove(moveTarget || null)}
            >
              {busy ? '移动中…' : '确认'}
            </button>
          </>
        }
      >
        {renderMoveTree()}
      </Modal>

      <Modal
        open={modal.type === 'folder_move'}
        title="移动"
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => void applyFolderMove(null)}
            >
              移动到根目录
            </button>
            <span style={{ flex: 1 }} />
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
              disabled={busy || !moveTouched}
              onClick={() => void applyFolderMove(moveTarget || null)}
            >
              {busy ? '移动中…' : '确认'}
            </button>
          </>
        }
      >
        {renderMoveTree(modal.type === 'folder_move' ? modal.collectionId : undefined)}
      </Modal>

      <Modal
        open={modal.type === 'row_delete'}
        title="删除资料"
        panelClassName="fg-modal fg-modal-sm"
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
        <div className="fg-modal-plain">
          <p className="fg-confirm-text">
            确定要删除「
            {documents.find(
              (item) => item.id === (modal.type === 'row_delete' ? modal.documentId : ''),
            )?.name ?? ''}
            」吗？
          </p>
          <p className="fg-del-warn">资料的分块与索引将一并删除，且无法恢复。</p>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'batch_delete'}
        title="批量删除资料"
        panelClassName="fg-modal fg-modal-sm"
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
        <div className="fg-modal-plain">
          <p className="fg-confirm-text">确定要删除选中的 {selectedIds.length} 份资料吗？</p>
          <p className="fg-del-warn">删除后其分块与索引将一并移除，且无法恢复。</p>
          {modalError ? <p className="kb-form-error">{modalError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'batch_move'}
        title="移动"
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => !busy && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => void applyBatchMove(null)}
            >
              移动到根目录
            </button>
            <span style={{ flex: 1 }} />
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
              disabled={busy || !moveTouched}
              onClick={() => void applyBatchMove(moveTarget || null)}
            >
              {busy ? '移动中…' : '确认'}
            </button>
          </>
        }
      >
        {renderMoveTree()}
      </Modal>

      <Modal
        open={modal.type === 'searchcfg'}
        title="知识库搜索配置"
        panelClassName="fg-modal fg-searchcfg"
        onClose={() => {
          if (busy) return;
          setCfgModelMenu(null);
          setModal({ type: 'none' });
        }}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={busy}
              onClick={() => {
                setCfgModelMenu(null);
                setModal({ type: 'none' });
              }}
            >
              关闭
            </button>
            <button type="button" className="fg-btn-primary" onClick={confirmSearchConfig}>
              完成
            </button>
          </>
        }
      >
        <div
          className="fg-searchcfg-inner"
          onClick={() => {
            if (cfgModelMenu) setCfgModelMenu(null);
          }}
        >
          <div className="fg-cfg-tabs-wrap">
            <div className="fg-tabs-row" role="tablist" aria-label="搜索配置">
              {(
                [
                  ['searchMode', 'settings', '搜索方式'],
                  ['searchFilter', 'funnel', '搜索过滤'],
                  ['queryOptimize', 'sparkle', '问题优化'],
                ] as Array<['searchMode' | 'searchFilter' | 'queryOptimize', string, string]>
              ).map(([key, ico, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={configTab === key}
                  className={`fg-tab-item fg-cfg-tab${configTab === key ? ' active' : ''}`}
                  onClick={() => {
                    setConfigTab(key);
                    setCfgModelMenu(null);
                    setConfigError(null);
                  }}
                >
                  <span className="fg-tab-ico">
                    <Icon name={ico as 'settings'} size={14} />
                  </span>
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {configTab === 'searchMode' ? (
            <div className="fg-cfg-body fg-cfg-mode">
              {SEARCH_MODE_OPTIONS.map((option) => {
                const active = configDraft.search_mode === option.value;
                const mixedExtra =
                  option.value === 'mixed' ? (
                    <div
                      className="fg-cfg-radio-extra"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="fg-cfg-mixweight">
                        <div className="fg-cfg-mixweight-top">
                          <div>
                            <span className="lbl">语义检索</span>
                            <span className="val">
                              {Number(configDraft.embedding_weight).toFixed(2)}
                            </span>
                          </div>
                          <div>
                            <span className="lbl">全文检索</span>
                            <span className="val">
                              {(1 - Number(configDraft.embedding_weight)).toFixed(2)}
                            </span>
                          </div>
                        </div>
                        <input
                          type="range"
                          className="fg-cfg-range"
                          min={0.1}
                          max={0.9}
                          step={0.01}
                          value={configDraft.embedding_weight}
                          aria-label="语义检索权重"
                          style={
                            {
                              ['--pct' as string]: `${Math.max(
                                0,
                                Math.min(
                                  100,
                                  ((Number(configDraft.embedding_weight) - 0.1) / 0.8) * 100,
                                ),
                              )}%`,
                            } as CSSProperties
                          }
                          onChange={(event) =>
                            setConfigDraft((prev) => ({
                              ...prev,
                              embedding_weight: Number(event.target.value),
                            }))
                          }
                        />
                      </div>
                    </div>
                  ) : null;
                return (
                  <div
                    key={option.value}
                    role="radio"
                    aria-checked={active}
                    tabIndex={0}
                    className={`fg-radio-card${active ? ' active' : ''}`}
                    onClick={(event) => {
                      if ((event.target as HTMLElement).closest('.fg-cfg-radio-extra')) return;
                      setConfigDraft((prev) => ({ ...prev, search_mode: option.value }));
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setConfigDraft((prev) => ({ ...prev, search_mode: option.value }));
                      }
                    }}
                  >
                    <div className="fg-cfg-radio-main">
                      <span className="radio-dot" />
                      <div className="fg-cfg-radio-text">
                        <b>{option.label}</b>
                        <small>{option.desc}</small>
                      </div>
                    </div>
                    {mixedExtra}
                  </div>
                );
              })}

              <div className="fg-switch-row fg-cfg-mode-rerank">
                <div>
                  <span>结果重排</span>
                  <span
                    className="fg-q-tip"
                    role="img"
                    aria-label="使用重排模型来进行二次排序，可增强综合排名。"
                    title="使用重排模型来进行二次排序，可增强综合排名。"
                  >
                    <Icon name="circle-help" size={13} />
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={configDraft.using_rerank}
                  aria-label="结果重排"
                  className={`fg-switch${configDraft.using_rerank ? ' on' : ''}`}
                  onClick={() =>
                    setConfigDraft((prev) => ({ ...prev, using_rerank: !prev.using_rerank }))
                  }
                />
              </div>

              {configDraft.using_rerank ? (
                <>
                  <div className="fg-cfg-modelrow fg-cfg-rerankrow">
                    <span className="lbl">重排模型</span>
                    <div className="fg-cfg-modelbox">
                      <div className={`fg-cfg-mpick${cfgModelMenu === 'rerank' ? ' open' : ''}`}>
                        <button
                          type="button"
                          id="fgCfg_rerankModel"
                          className={`fg-cfg-mpick-btn${cfgModelMenu === 'rerank' ? ' open' : ''}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setCfgModelMenu(cfgModelMenu === 'rerank' ? null : 'rerank');
                          }}
                        >
                          {(() => {
                            const cur = rerankModelOptions.find(
                              (o) => o.id === configDraft.rerank_model,
                            );
                            return (
                              <>
                                {cur ? (
                                  <span className="fg-cfg-mpick-ico">
                                    <KbModelBadge brandKey={cur.brandKey} size={16} />
                                  </span>
                                ) : null}
                                <span className={`fg-cfg-mpick-txt${cur ? '' : ' ph'}`}>
                                  {cur ? cur.name : '未配置'}
                                </span>
                              </>
                            );
                          })()}
                          <span className="fg-cfg-mpick-chev">
                            <Icon name="chevron-down" size={16} />
                          </span>
                        </button>
                        {cfgModelMenu === 'rerank' ? (
                          <div
                            className="fg-cfg-mpick-menu"
                            onClick={(event) => event.stopPropagation()}
                          >
                            {rerankModelOptions.length ? (
                              rerankModelOptions.map((o) => (
                                <button
                                  key={o.id}
                                  type="button"
                                  className={`fg-cfg-mpick-item${
                                    configDraft.rerank_model === o.id ? ' sel' : ''
                                  }`}
                                  onClick={() => {
                                    setConfigDraft((prev) => ({ ...prev, rerank_model: o.id }));
                                    setCfgModelMenu(null);
                                  }}
                                >
                                  <span className="fg-cfg-mpick-ico">
                                    <KbModelBadge brandKey={o.brandKey} size={16} />
                                  </span>
                                  <span className="fg-cfg-mpick-name">{o.name}</span>
                                </button>
                              ))
                            ) : (
                              <div className="fg-cfg-mpick-empty">
                                暂无可选模型，请先到「模型服务」添加。
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="fg-range-row">
                    <span className="lbl">
                      重排候选数{' '}
                      <span
                        className="fg-q-tip"
                        role="img"
                        aria-label="从召回结果中最多取前 N 条分块送入重排模型，超出部分按召回顺序截断，不参与重排。数值越大，重排耗时越长、对模型负载越高，但重排产生的作用越大。"
                        title="从召回结果中最多取前 N 条分块送入重排模型，超出部分按召回顺序截断，不参与重排。数值越大，重排耗时越长、对模型负载越高，但重排产生的作用越大。"
                      >
                        <Icon name="circle-help" size={13} />
                      </span>
                    </span>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={10}
                      value={configDraft.rerank_candidate_num}
                      aria-label="重排候选数滑块"
                      onChange={(event) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          rerank_candidate_num: Number(event.target.value),
                        }))
                      }
                    />
                    <input
                      type="number"
                      className="num"
                      min={10}
                      max={100}
                      step={10}
                      value={configDraft.rerank_candidate_num}
                      aria-label="重排候选数"
                      onChange={(event) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          rerank_candidate_num: Number(event.target.value),
                        }))
                      }
                    />
                  </div>
                  <div className="fg-range-row">
                    <span className="lbl">重排权重</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.1}
                      value={configDraft.rerank_weight}
                      aria-label="重排权重滑块"
                      onChange={(event) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          rerank_weight: Number(event.target.value),
                        }))
                      }
                    />
                    <input
                      type="number"
                      className="num"
                      min={0.1}
                      max={1}
                      step={0.01}
                      value={configDraft.rerank_weight}
                      aria-label="重排权重"
                      onChange={(event) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          rerank_weight: Number(event.target.value),
                        }))
                      }
                    />
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {configTab === 'searchFilter' ? (
            <div className="fg-cfg-body fg-cfg-filter">
              <div className="fg-range-row">
                <span className="lbl">
                  引用上限{' '}
                  <span
                    className="fg-q-tip"
                    role="img"
                    aria-label="单次搜索最大的 token 数量，中文约 1 字=1.7 tokens，英文约 1 字=1 token"
                    title="单次搜索最大的 token 数量，中文约 1 字=1.7 tokens，英文约 1 字=1 token"
                  >
                    <Icon name="circle-help" size={13} />
                  </span>
                </span>
                <input
                  type="range"
                  min={100}
                  max={20000}
                  step={300}
                  value={configDraft.quote_max}
                  aria-label="引用上限滑块"
                  onChange={(event) =>
                    setConfigDraft((prev) => ({ ...prev, quote_max: Number(event.target.value) }))
                  }
                />
                <input
                  type="number"
                  className="num"
                  min={100}
                  max={20000}
                  step={100}
                  value={configDraft.quote_max}
                  aria-label="引用上限"
                  onChange={(event) =>
                    setConfigDraft((prev) => ({ ...prev, quote_max: Number(event.target.value) }))
                  }
                />
              </div>
              <div className="fg-range-row">
                <span className="lbl">
                  最低相关度{' '}
                  <span
                    className="fg-q-tip"
                    role="img"
                    aria-label="不同索引模型的相关度有区别，请通过搜索测试来选择合适的数值。使用 结果重排 时，使用重排结果进行过滤。"
                    title="不同索引模型的相关度有区别，请通过搜索测试来选择合适的数值。使用 结果重排 时，使用重排结果进行过滤。"
                  >
                    <Icon name="circle-help" size={13} />
                  </span>
                </span>
                {configDraft.using_rerank || configDraft.search_mode === 'embedding' ? (
                  <>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={configDraft.similarity}
                      aria-label="最低相关度滑块"
                      onChange={(event) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          similarity: Number(event.target.value),
                        }))
                      }
                    />
                    <input
                      type="number"
                      className="num"
                      min={0}
                      max={1}
                      step={0.01}
                      value={configDraft.similarity}
                      aria-label="最低相关度"
                      onChange={(event) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          similarity: Number(event.target.value),
                        }))
                      }
                    />
                  </>
                ) : (
                  <span className="fg-nosim-tip">
                    显式开启结果重排，或使用单一索引模型进行语义检索时，可设置最低相关度
                  </span>
                )}
              </div>
            </div>
          ) : null}

          {configTab === 'queryOptimize' ? (
            <div className="fg-cfg-body">
              <p className="fg-opt-desc">
                开启问题优化功能，可以提高连续对话时知识库搜索的精度。开启该功能后，在进行知识库搜索时，会根据对话记录，利用
                AI 补全问题缺失的信息。
              </p>
              <div className="fg-switch-row">
                <div>
                  <span>使用问题优化</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={configDraft.using_query_optimize}
                  aria-label="使用问题优化"
                  className={`fg-switch${configDraft.using_query_optimize ? ' on' : ''}`}
                  onClick={() =>
                    setConfigDraft((prev) => ({
                      ...prev,
                      using_query_optimize: !prev.using_query_optimize,
                    }))
                  }
                />
              </div>
              {configDraft.using_query_optimize ? (
                <>
                  <div className="fg-cfg-modelrow fg-cfg-queryrow">
                    <span className="lbl">AI 模型</span>
                    <div className="fg-cfg-modelbox">
                      <div
                        className={`fg-cfg-mpick${cfgModelMenu === 'queryOptimize' ? ' open' : ''}`}
                      >
                        <button
                          type="button"
                          id="fgCfg_queryOptimizeModel"
                          className={`fg-cfg-mpick-btn${
                            cfgModelMenu === 'queryOptimize' ? ' open' : ''
                          }`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setCfgModelMenu(
                              cfgModelMenu === 'queryOptimize' ? null : 'queryOptimize',
                            );
                          }}
                        >
                          {(() => {
                            const cur = chatModelOptions.find(
                              (o) => o.id === configDraft.query_optimize_model,
                            );
                            return (
                              <>
                                {cur ? (
                                  <span className="fg-cfg-mpick-ico">
                                    <KbModelBadge brandKey={cur.brandKey} size={16} />
                                  </span>
                                ) : null}
                                <span className={`fg-cfg-mpick-txt${cur ? '' : ' ph'}`}>
                                  {cur ? cur.name : '未配置'}
                                </span>
                              </>
                            );
                          })()}
                          <span className="fg-cfg-mpick-chev">
                            <Icon name="chevron-down" size={16} />
                          </span>
                        </button>
                        {cfgModelMenu === 'queryOptimize' ? (
                          <div
                            className="fg-cfg-mpick-menu"
                            onClick={(event) => event.stopPropagation()}
                          >
                            {chatModelOptions.length ? (
                              chatModelOptions.map((o) => (
                                <button
                                  key={o.id}
                                  type="button"
                                  className={`fg-cfg-mpick-item${
                                    configDraft.query_optimize_model === o.id ? ' sel' : ''
                                  }`}
                                  onClick={() => {
                                    setConfigDraft((prev) => ({
                                      ...prev,
                                      query_optimize_model: o.id,
                                    }));
                                    setCfgModelMenu(null);
                                  }}
                                >
                                  <span className="fg-cfg-mpick-ico">
                                    <KbModelBadge brandKey={o.brandKey} size={16} />
                                  </span>
                                  <span className="fg-cfg-mpick-name">{o.name}</span>
                                </button>
                              ))
                            ) : (
                              <div className="fg-cfg-mpick-empty">
                                暂无可选模型，请先到「模型服务」添加。
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="fg-cfg-bgbox">
                    <div className="fg-cfg-bglabel">
                      <span>对话背景描述</span>
                      <span
                        className="fg-q-tip"
                        role="img"
                        aria-label="描述当前对话的范围，便于 AI 为当前问题进行补全和扩展。填写的内容，通常为该助手所用"
                        title="描述当前对话的范围，便于 AI 为当前问题进行补全和扩展。填写的内容，通常为该助手所用"
                      >
                        <Icon name="circle-help" size={13} />
                      </span>
                    </div>
                    <textarea
                      id="fgCfg_queryOptimizeBg"
                      className="fg-textarea"
                      placeholder={
                        '例如：\n关于 Python 的介绍和使用等问题。\n当前对话与游戏《GTA5》有关。'
                      }
                      value={configDraft.query_optimize_bg}
                      onChange={(event) =>
                        setConfigDraft((prev) => ({
                          ...prev,
                          query_optimize_bg: event.target.value,
                        }))
                      }
                    />
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
          {configError ? (
            <p className="kb-form-error fg-cfg-error" role="alert">
              {configError}
            </p>
          ) : null}
        </div>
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
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => !modelSaving && setModelPicker(null)}
        footer={
          <button
            type="button"
            className="fg-btn-default"
            disabled={modelSaving}
            onClick={() => setModelPicker(null)}
          >
            取消
          </button>
        }
      >
        <div className="fg-pick-list" role="listbox">
          {(() => {
            const current =
              modelPicker === 'embedding'
                ? (embeddingOption?.id ?? kb?.embedding_model_id ?? '')
                : modelPicker === 'text'
                  ? typeof kb?.settings?.dataset_text_model_id === 'string'
                    ? (kb.settings.dataset_text_model_id as string)
                    : ''
                  : typeof kb?.settings?.dataset_image_model_id === 'string'
                    ? (kb.settings.dataset_image_model_id as string)
                    : '';
            const items: KbModelOption[] =
              modelPicker === 'embedding'
                ? kbModelOptionsByType(modelOptions, 'embedding')
                : modelPicker === 'text'
                  ? chatModelOptions
                  : kbModelOptionsByType(modelOptions, 'image');
            return (
              <>
                {modelPicker !== 'embedding' ? (
                  <button
                    type="button"
                    role="option"
                    aria-selected={!current}
                    className={`fg-pick-item${!current ? ' sel' : ''}`}
                    disabled={modelSaving}
                    onClick={() => void applyModelSelection(modelPicker!, '')}
                  >
                    <span className="fg-brand-glyph">
                      <KbModelBadge brandKey="" size={18} />
                    </span>
                    <span className={current ? 'ph' : ''}>
                      {modelPicker === 'text' ? '自动选择' : '不设置'}
                    </span>
                    {!current ? (
                      <span className="meta fg-pick-check">
                        <Icon name="check" size={15} />
                      </span>
                    ) : null}
                  </button>
                ) : null}
                {items.map((model) => {
                  const on = current === model.id;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      role="option"
                      aria-selected={on}
                      className={`fg-pick-item${on ? ' sel' : ''}`}
                      disabled={modelSaving}
                      onClick={() => {
                        if (modelPicker === 'embedding') {
                          if (on) {
                            setModelPicker(null);
                            return;
                          }
                          setModelPicker(null);
                          if (kbTraining) {
                            showToast('知识库有训练中或正在重建的索引', 'error');
                            return;
                          }
                          setModal({ type: 'embed_confirm', modelId: model.id });
                        } else {
                          void applyModelSelection(modelPicker!, model.id);
                        }
                      }}
                    >
                      <span className="fg-brand-glyph">
                        <KbModelBadge brandKey={model.brandKey} size={18} />
                      </span>
                      <span className="fg-pick-name">{model.name}</span>
                      {model.providerLabel ? (
                        <span className="meta">{model.providerLabel}</span>
                      ) : null}
                      {on ? (
                        <span className="meta fg-pick-check">
                          <Icon name="check" size={15} />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
                {items.length === 0 ? (
                  <p className="fg-pick-empty">
                    {modelPicker === 'embedding'
                      ? '暂无可用的嵌入模型，请先前往「模型服务」配置索引模型。'
                      : '暂无可选模型，请先到「模型服务」添加。'}
                  </p>
                ) : null}
              </>
            );
          })()}
          {modelError ? <p className="kb-form-error">{modelError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal.type === 'embed_confirm'}
        title="操作确认"
        panelClassName="fg-modal fg-modal-sm"
        onClose={() => !modelSaving && setModal({ type: 'none' })}
        footer={
          <>
            <button
              type="button"
              className="fg-btn-default"
              disabled={modelSaving}
              onClick={() => setModal({ type: 'none' })}
            >
              取消
            </button>
            <button
              type="button"
              className="fg-btn-primary"
              disabled={modelSaving}
              onClick={() => {
                if (modal.type !== 'embed_confirm') return;
                void applyModelSelection('embedding', modal.modelId);
              }}
            >
              {modelSaving ? '切换中…' : '确认'}
            </button>
          </>
        }
      >
        <div className="fg-modal-plain">
          <p className="fg-confirm-text" style={{ fontWeight: 600 }}>
            确认为知识库切换索引？
          </p>
          <p className="fg-del-warn">
            切换索引是一个非常重量的操作，需要对您知识库内所有数据进行重新索引，时间可能较长，请确保账号内剩余积分充足。
          </p>
          <p className="fg-del-warn" style={{ marginTop: 6 }}>
            此外，若关联应用包含其他索引模型的知识库，请确保系统已配置默认重排模型或已手动开启结果重排。
          </p>
          <div className="fg-embed-confirm-meta">
            当前模型：{embeddingOption?.name ?? modelNames.embedding ?? '请选择索引模型'}
            <br />
            切换为：
            {modal.type === 'embed_confirm' && modal.modelId
              ? (modelOptionMap.get(modal.modelId)?.name ?? '')
              : ''}
          </div>
          {modelError ? <p className="kb-form-error">{modelError}</p> : null}
        </div>
      </Modal>
    </div>
  );
}
