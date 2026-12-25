'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { Icon } from '@/components/icons';
import { Modal } from '@/components/ui/modal';
import { PageErrorState } from '@/components/ui/page_error_state';
import { useToast } from '@/components/ui/toast';
import { apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import { formatDetailDate, type DocumentItem } from '@/lib/ui/kb_detail';
import { parseKnowledgeBasePage, type KnowledgeBaseListItem } from '@/lib/ui/kb_list';
import {
  EMPTY_ITEMS_SUMMARY,
  ITEMS_FORMAT_OPTIONS,
  ITEMS_STATUS_OPTIONS,
  ITEMS_TIME_OPTIONS,
  buildDocumentsQuery,
  formatItemSize,
  itemDisplayStatus,
  itemFileVisual,
  parseItemsPage,
  pickDefaultKnowledgeBase,
  pruneSelection,
  totalPagesFor,
  validateTagInput,
  type ItemsPage,
  type ItemsSummary,
  type ItemsViewMode,
} from '@/lib/ui/knowledge_items';

type LoadStatus = 'loading' | 'ready' | 'error';

interface ItemsFiltersState {
  q: string;
  kbId: string;
  format: string;
  status: string;
  time: string;
  page: number;
}

type ItemModalState =
  | { kind: 'rename'; item: DocumentItem; value: string; busy: boolean; error: string | null }
  | { kind: 'tags'; item: DocumentItem; value: string; busy: boolean; error: string | null }
  | { kind: 'delete'; item: DocumentItem; busy: boolean; error: string | null }
  | { kind: 'batch-delete'; ids: string[]; busy: boolean; error: string | null }
  | { kind: 'reindex'; item: DocumentItem; busy: boolean; error: string | null }
  | null;

interface RowMenuState {
  itemId: string;
  x: number;
  y: number;
}

const MENU_WIDTH = 176;
const MENU_HEIGHT = 260;

/** Global document list with real filters, pagination, row actions and batch delete. */
export function KnowledgeItemsClient() {
  const router = useRouter();
  const { showToast } = useToast();
  const [kbs, setKbs] = useState<KnowledgeBaseListItem[]>([]);
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [summary, setSummary] = useState<ItemsSummary>(EMPTY_ITEMS_SUMMARY);
  const [pagination, setPagination] = useState({
    page: 1,
    page_size: 20,
    total: 0,
    has_more: false,
  });
  const [loadStatus, setLoadStatus] = useState<LoadStatus>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [gateNotice, setGateNotice] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ItemsViewMode>('list');
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState<ItemsFiltersState>({
    q: '',
    kbId: 'all',
    format: 'all',
    status: 'all',
    time: 'all',
    page: 1,
  });
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [modal, setModal] = useState<ItemModalState>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const importMenuRef = useRef<HTMLDivElement | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  // Load active knowledge bases for the filter and import target once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = await apiRequest<unknown>(
          `/api/v1/knowledge-bases${buildQuery({ page: 1, page_size: 100 })}`,
        );
        const page = parseKnowledgeBasePage(payload);
        if (!cancelled) setKbs(page.items);
      } catch {
        if (!cancelled) setKbs([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounce search keywords into the server-side query.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) =>
        current.q === searchInput.trim() ? current : { ...current, q: searchInput.trim(), page: 1 },
      );
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadItems = useCallback(async () => {
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadStatus((current) => (current === 'ready' ? 'ready' : 'loading'));
    setLoadError(null);
    try {
      const query = buildDocumentsQuery(filters, new Date());
      const payload = await apiRequest<unknown>(`/api/v1/documents${buildQuery(query)}`, {
        signal: controller.signal,
      });
      const page: ItemsPage = parseItemsPage(payload);
      if (!mountedRef.current || seq !== seqRef.current) return;
      setItems(page.items);
      setSummary(page.summary);
      setPagination(page.pagination);
      setSelectedIds((current) =>
        pruneSelection(
          new Set(current),
          page.items.map((item) => item.id),
        ),
      );
      setLoadStatus('ready');
    } catch (error) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setLoadError(getApiErrorMessage(error, '资料列表加载失败，请稍后重试'));
      setLoadStatus('error');
    }
  }, [filters]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadItems();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadItems, refreshTick]);

  useEffect(() => {
    const onPointerDown = (event: globalThis.MouseEvent) => {
      const target = event.target as Node;
      if (importMenuRef.current && !importMenuRef.current.contains(target)) {
        setImportMenuOpen(false);
      }
      if (rowMenuRef.current && !rowMenuRef.current.contains(target)) {
        setRowMenu(null);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setImportMenuOpen(false);
        setRowMenu(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const defaultKb = useMemo(() => pickDefaultKnowledgeBase(kbs), [kbs]);
  const hasFilter = Boolean(
    filters.q ||
    filters.kbId !== 'all' ||
    filters.format !== 'all' ||
    filters.status !== 'all' ||
    filters.time !== 'all',
  );
  const totalPages = totalPagesFor(pagination.page_size, pagination.total);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const goImport = (source: 'local' | 'url' | 'custom') => {
    setImportMenuOpen(false);
    if (!defaultKb) {
      setGateNotice('请先创建知识库，再导入资料');
      return;
    }
    setGateNotice(null);
    router.push(`/knowledge-bases/${defaultKb.id}/import?source=${source}`);
  };

  const updateFilter = (patch: Partial<ItemsFiltersState>) => {
    setFilters((current) => ({ ...current, ...patch, page: patch.page ?? 1 }));
    setRowMenu(null);
  };

  const resetFilters = () => {
    setSearchInput('');
    setFilters({ q: '', kbId: 'all', format: 'all', status: 'all', time: 'all', page: 1 });
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  };

  const enterBatchMode = (initialId?: string) => {
    setRowMenu(null);
    setBatchMode(true);
    if (initialId) {
      setSelectedIds((current) =>
        current.includes(initialId) ? current : [...current, initialId],
      );
    }
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds([]);
  };

  const selectAllOnPage = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const item of items) next.add(item.id);
      return [...next];
    });
  };

  const openRowMenu = (event: MouseEvent<HTMLButtonElement>, itemId: string) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(12, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 12));
    const y = Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - MENU_HEIGHT - 12));
    setImportMenuOpen(false);
    setRowMenu((current) => (current?.itemId === itemId ? null : { itemId, x, y }));
  };

  const openItem = (id: string) => {
    router.push(`/knowledge-items/${id}`);
  };

  const submitRename = async () => {
    if (!modal || modal.kind !== 'rename' || modal.busy) return;
    const name = modal.value.trim();
    if (!name) {
      setModal({ ...modal, error: '资料名称不能为空' });
      return;
    }
    if (Array.from(name).length > 255) {
      setModal({ ...modal, error: '资料名称不能超过 255 个字符' });
      return;
    }
    setModal({ ...modal, busy: true, error: null });
    try {
      await apiRequest(`/api/v1/documents/${modal.item.id}`, {
        method: 'PATCH',
        body: { name },
      });
      setModal(null);
      showToast('资料已重命名', 'success');
      setRefreshTick((value) => value + 1);
    } catch (error) {
      setModal({
        ...modal,
        busy: false,
        error: getApiErrorMessage(error, '重命名失败，请稍后重试'),
      });
    }
  };

  const submitTags = async () => {
    if (!modal || modal.kind !== 'tags' || modal.busy) return;
    const parsed = validateTagInput(modal.value);
    if (!parsed.ok) {
      setModal({ ...modal, error: parsed.message });
      return;
    }
    setModal({ ...modal, busy: true, error: null });
    try {
      await apiRequest(`/api/v1/documents/${modal.item.id}`, {
        method: 'PATCH',
        body: { tags: parsed.tags },
      });
      setModal(null);
      showToast('标签已保存', 'success');
      setRefreshTick((value) => value + 1);
    } catch (error) {
      setModal({
        ...modal,
        busy: false,
        error: getApiErrorMessage(error, '保存标签失败，请稍后重试'),
      });
    }
  };

  const submitDelete = async () => {
    if (!modal || (modal.kind !== 'delete' && modal.kind !== 'batch-delete') || modal.busy) return;
    const kind = modal.kind;
    const count = kind === 'batch-delete' ? modal.ids.length : 1;
    setModal({ ...modal, busy: true, error: null });
    try {
      if (kind === 'delete') {
        await apiRequest(`/api/v1/documents/${modal.item.id}`, { method: 'DELETE' });
      } else {
        await apiRequest('/api/v1/documents/batch', {
          method: 'POST',
          body: { ids: modal.ids, action: 'delete' },
        });
      }
      setModal(null);
      if (kind === 'batch-delete') {
        setBatchMode(false);
        setSelectedIds([]);
      }
      showToast(`已移入回收站 ${count} 份资料`, 'success');
      setRefreshTick((value) => value + 1);
    } catch (error) {
      setModal({
        ...modal,
        busy: false,
        error: getApiErrorMessage(
          error,
          kind === 'delete' ? '删除资料失败，请稍后重试' : '批量删除失败，请稍后重试',
        ),
      });
    }
  };

  const retryIndex = async (item: DocumentItem) => {
    if (busyItemId) return;
    setBusyItemId(item.id);
    try {
      await apiRequest(`/api/v1/documents/${item.id}/reindex`, {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: {},
      });
      showToast('已提交重新索引，请稍后查看状态', 'success');
      setRefreshTick((value) => value + 1);
    } catch (error) {
      setRowMenu(null);
      setModal({
        kind: 'reindex',
        item,
        busy: false,
        error: getApiErrorMessage(error, '重试索引失败，请稍后重试'),
      });
    } finally {
      setBusyItemId(null);
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') setRowMenu(null);
  };

  const modalTitle =
    modal?.kind === 'rename'
      ? '重命名资料'
      : modal?.kind === 'tags'
        ? '编辑标签'
        : modal?.kind === 'batch-delete'
          ? '批量删除资料'
          : modal?.kind === 'reindex'
            ? '重新索引失败'
            : '删除资料';

  const filterOptionsKb = useMemo(
    () => [{ id: 'all', name: '全部' }, ...kbs.map((kb) => ({ id: kb.id, name: kb.name }))],
    [kbs],
  );

  return (
    <div className="page fg-v9-items-page">
      {gateNotice ? (
        <div className="kb-action-error" role="alert" aria-live="assertive">
          <Icon name="alert-triangle" size={15} />
          <span>{gateNotice}</span>
          <button
            type="button"
            className="kb-action-error-close"
            aria-label="关闭提示"
            onClick={() => setGateNotice(null)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
      <div className="fg-v9-items-header">
        <div>
          <h1 className="page-title">资料管理</h1>
          <p className="page-desc">管理知识库中的资料与原始文件</p>
        </div>
        <div className="fg-v9-items-actions">
          <div className="fg-v9-split" ref={importMenuRef}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!defaultKb}
              title={!defaultKb ? '请先创建知识库' : undefined}
              onClick={() => goImport('local')}
            >
              <Icon name="folder-input" size={15} />
              <span>导入</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              aria-label="更多导入方式"
              aria-expanded={importMenuOpen}
              title="更多导入方式"
              disabled={!defaultKb}
              onClick={() => {
                setRowMenu(null);
                setImportMenuOpen((value) => !value);
              }}
            >
              <Icon name="chevron-down" size={14} />
            </button>
            {importMenuOpen ? (
              <div className="fg-menu fg-v9-importmenu" role="menu">
                <button type="button" className="fg-menu-item" onClick={() => goImport('local')}>
                  <span className="mi-ico">
                    <Icon name="upload" size={14} />
                  </span>
                  <span className="mi-label">本地文件</span>
                </button>
                <button type="button" className="fg-menu-item" onClick={() => goImport('url')}>
                  <span className="mi-ico">
                    <Icon name="globe" size={14} />
                  </span>
                  <span className="mi-label">从 URL 导入</span>
                </button>
                <button type="button" className="fg-menu-item" onClick={() => goImport('custom')}>
                  <span className="mi-ico">
                    <Icon name="file-text" size={14} />
                  </span>
                  <span className="mi-label">自定义文本</span>
                </button>
              </div>
            ) : null}
          </div>
          <div className="fg-v9-viewtoggle" role="group" aria-label="切换资料视图">
            <button
              type="button"
              className={viewMode === 'list' ? 'active' : ''}
              title="列表视图"
              aria-label="列表视图"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
            >
              <Icon name="list" size={16} />
            </button>
            <button
              type="button"
              className={viewMode === 'grid' ? 'active' : ''}
              title="卡片视图"
              aria-label="卡片视图"
              aria-pressed={viewMode === 'grid'}
              onClick={() => setViewMode('grid')}
            >
              <Icon name="layout-grid" size={16} />
            </button>
          </div>
        </div>
      </div>

      <div className="fg-v9-items-content">
        <div className="fg-v9-kpis">
          <div className="fg-v9-kpi">
            <div className="label">资料总数</div>
            <div className="value">
              {summary.total}
              <small>份</small>
            </div>
          </div>
          <div className="fg-v9-kpi">
            <div className="label">已索引</div>
            <div className="value green">
              {summary.indexed}
              <small>份</small>
            </div>
          </div>
          <div className="fg-v9-kpi">
            <div className="label">处理中</div>
            <div className="value yellow">
              {summary.processing}
              <small>份</small>
            </div>
          </div>
          <div className="fg-v9-kpi">
            <div className="label">失败</div>
            <div className="value red">
              {summary.failed}
              <small>份</small>
            </div>
          </div>
        </div>

        <div className="fg-v9-filterbar">
          <div className="fg-v9-search">
            <Icon name="search" size={15} />
            <input
              id="itemsSearch"
              value={searchInput}
              placeholder="搜索文件名或知识库"
              aria-label="搜索资料"
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>
          <div className="fg-v9-filters">
            <label className="fg-v9-filter">
              <span>知识库</span>
              <select
                aria-label="按知识库筛选"
                value={filters.kbId}
                onChange={(event) => updateFilter({ kbId: event.target.value })}
              >
                {filterOptionsKb.map((kb) => (
                  <option key={kb.id} value={kb.id}>
                    {kb.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="fg-v9-filter">
              <span>格式</span>
              <select
                aria-label="按格式筛选"
                value={filters.format}
                onChange={(event) => updateFilter({ format: event.target.value })}
              >
                {ITEMS_FORMAT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="fg-v9-filter">
              <span>索引状态</span>
              <select
                aria-label="按索引状态筛选"
                value={filters.status}
                onChange={(event) => updateFilter({ status: event.target.value })}
              >
                {ITEMS_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="fg-v9-filter">
              <span>更新时间</span>
              <select
                aria-label="按更新时间筛选"
                value={filters.time}
                onChange={(event) => updateFilter({ time: event.target.value })}
              >
                {ITEMS_TIME_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="fg-v9-resulthead">
          <span>
            共 {pagination.total} 份资料{hasFilter ? ' · 已应用筛选' : ''}
            <span className="fg-v9-mobilehint"> · 左右滑动表格查看完整列</span>
          </span>
          {hasFilter ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetFilters}>
              清除筛选
            </button>
          ) : (
            <span>按更新时间排序</span>
          )}
        </div>

        {batchMode || selectedIds.length > 0 ? (
          <div className="fg-v9-bulkbar">
            <span>
              已选 <b>{selectedIds.length}</b> 份资料
            </span>
            <div className="fg-v9-bulkactions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={selectAllOnPage}>
                全选当前页
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={selectedIds.length === 0}
                onClick={() =>
                  setModal({
                    kind: 'batch-delete',
                    ids: [...selectedIds],
                    busy: false,
                    error: null,
                  })
                }
              >
                <Icon name="trash" size={13} />
                批量删除
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={exitBatchMode}>
                取消选择
              </button>
            </div>
          </div>
        ) : null}

        {viewMode === 'list' ? (
          <div className="fg-v9-tablecard">
            <div className="fg-v9-table-scroll">
              <table className="fg-v9-table">
                <colgroup>
                  <col style={{ width: '27%' }} />
                  <col style={{ width: '13%' }} />
                  <col style={{ width: '7%' }} />
                  <col style={{ width: '8%' }} />
                  <col style={{ width: '10%' }} />
                  <col style={{ width: '7%' }} />
                  <col style={{ width: '14%' }} />
                  <col style={{ width: '112px' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>文件名</th>
                    <th>知识库</th>
                    <th>格式</th>
                    <th>大小</th>
                    <th>状态</th>
                    <th>分块数</th>
                    <th>更新时间</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {loadStatus === 'loading' && items.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <div className="fg-v9-empty">
                          <b>正在加载资料…</b>
                          <span>正在同步知识库资料列表。</span>
                        </div>
                      </td>
                    </tr>
                  ) : loadStatus === 'error' ? (
                    <tr>
                      <td colSpan={8}>
                        <PageErrorState
                          className="fg-v9-retry"
                          title="资料列表加载失败"
                          message={loadError ?? '请稍后重试。'}
                          onRetry={() => setRefreshTick((value) => value + 1)}
                        />
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={8}>
                        <div className="fg-v9-empty">
                          <b>暂无符合条件的资料</b>
                          <span>调整搜索关键词或筛选条件后再试，也可以直接导入新资料。</span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => {
                      const visual = itemFileVisual(item.format, item.name);
                      const kb = kbs.find((entry) => entry.id === item.kb_id);
                      const statusView = itemDisplayStatus(item);
                      const selected = selectedSet.has(item.id);
                      return (
                        <tr
                          key={item.id}
                          data-doc-id={item.id}
                          className={selected ? 'is-selected' : ''}
                        >
                          <td>
                            <div
                              className="namecell"
                              title={item.name}
                              role="button"
                              tabIndex={0}
                              onClick={() => openItem(item.id)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault();
                                  openItem(item.id);
                                }
                              }}
                            >
                              {batchMode ? (
                                <input
                                  type="checkbox"
                                  className="fg-v9-rowcheck"
                                  aria-label={`选择 ${item.name}`}
                                  checked={selected}
                                  onClick={(event) => event.stopPropagation()}
                                  onChange={() => toggleSelection(item.id)}
                                />
                              ) : (
                                <button
                                  type="button"
                                  className="fg-v9-rowcheck fg-v9-rowcheck-float"
                                  aria-label={`批量选择 ${item.name}`}
                                  title="选择资料"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    enterBatchMode(item.id);
                                  }}
                                />
                              )}
                              <span className={`fg-v9-filebox ${visual.iconClass}`}>
                                <Icon name={visual.icon} size={15} />
                              </span>
                              <span className="name">{item.name}</span>
                            </div>
                          </td>
                          <td>
                            <span className="fg-v9-kbname">
                              {kb ? kb.name : <span className="fg-v9-muted">未分配</span>}
                            </span>
                          </td>
                          <td>
                            <span className={`fg-v9-badge fmt-${visual.fmt}`}>{visual.fmt}</span>
                          </td>
                          <td className="fg-v9-muted">{formatItemSize(item.size_bytes)}</td>
                          <td>
                            <span className={`fg-v9-status st-${statusView.cls}`}>
                              {statusView.label}
                            </span>
                          </td>
                          <td className="fg-v9-muted">{item.chunk_count ?? 0}</td>
                          <td className="fg-v9-muted">{formatDetailDate(item.updated_at)}</td>
                          <td>
                            <div className="fg-v9-actions">
                              {item.status === 'indexed' ? (
                                <button
                                  type="button"
                                  className="fg-v9-actionbtn"
                                  title="分块预览"
                                  aria-label="分块预览"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    openItem(item.id);
                                  }}
                                >
                                  <Icon name="braces" size={15} />
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    className="fg-v9-actionbtn"
                                    title="建立索引"
                                    aria-label="建立索引"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      router.push(`/knowledge-items/${item.id}/reindex`);
                                    }}
                                  >
                                    <Icon name="search" size={15} />
                                  </button>
                                  {item.status === 'failed' ? (
                                    <button
                                      type="button"
                                      className="fg-v9-actionbtn"
                                      title="重试索引"
                                      aria-label="重试索引"
                                      disabled={busyItemId === item.id}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        void retryIndex(item);
                                      }}
                                    >
                                      <Icon name="rotate-ccw" size={15} />
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    className="fg-v9-actionbtn"
                                    title="分块预览"
                                    aria-label="分块预览"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      openItem(item.id);
                                    }}
                                  >
                                    <Icon name="braces" size={15} />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                className="fg-v9-actionbtn"
                                title="更多操作"
                                aria-label="更多操作"
                                aria-haspopup="menu"
                                aria-expanded={rowMenu?.itemId === item.id}
                                onClick={(event) => openRowMenu(event, item.id)}
                              >
                                <Icon name="more-horizontal" size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="fg-v9-grid">
            {loadStatus === 'error' ? (
              <div style={{ gridColumn: '1/-1' }}>
                <PageErrorState
                  title="资料列表加载失败"
                  message={loadError ?? '请稍后重试。'}
                  onRetry={() => setRefreshTick((value) => value + 1)}
                />
              </div>
            ) : items.length === 0 ? (
              <div className="fg-v9-empty" style={{ gridColumn: '1/-1' }}>
                <b>暂无符合条件的资料</b>
                <span>调整搜索关键词或筛选条件后再试，也可以直接导入新资料。</span>
              </div>
            ) : (
              items.map((item) => {
                const visual = itemFileVisual(item.format, item.name);
                const kb = kbs.find((entry) => entry.id === item.kb_id);
                const statusView = itemDisplayStatus(item);
                return (
                  <div
                    key={item.id}
                    className="fg-v9-gridcard"
                    role="button"
                    tabIndex={0}
                    onClick={() => openItem(item.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        openItem(item.id);
                      }
                    }}
                  >
                    <div className="gchead">
                      <span className={`fg-v9-filebox ${visual.iconClass}`}>
                        <Icon name={visual.icon} size={15} />
                      </span>
                      <span className={`fg-v9-badge fmt-${visual.fmt}`}>{visual.fmt}</span>
                    </div>
                    <div className="gcname" title={item.name}>
                      {item.name}
                    </div>
                    <div className="gcmeta">
                      <span>{kb ? kb.name : '未分配'}</span>
                      <span>{formatItemSize(item.size_bytes)}</span>
                    </div>
                    <div className="gcmeta">
                      <span className={`fg-v9-status st-${statusView.cls}`}>
                        {statusView.label}
                      </span>
                      <span>{item.chunk_count ? `${item.chunk_count} 个分块` : '—'}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {totalPages > 1 ? (
          <div className="fg-v9-pagination" aria-label="资料分页">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={filters.page <= 1}
              onClick={() =>
                setFilters((current) => ({ ...current, page: Math.max(1, current.page - 1) }))
              }
            >
              上一页
            </button>
            <span>
              第 {filters.page} / {totalPages} 页
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!pagination.has_more && filters.page >= totalPages}
              onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
            >
              下一页
            </button>
          </div>
        ) : null}
      </div>

      {rowMenu ? (
        <div className="ctx-layer" onClick={() => setRowMenu(null)} role="presentation">
          <div
            ref={rowMenuRef}
            className="fg-menu fg-v9-rowmenu"
            role="menu"
            style={{ left: rowMenu.x, top: rowMenu.y, width: MENU_WIDTH }}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={onMenuKeyDown}
          >
            {(() => {
              const item = items.find((entry) => entry.id === rowMenu.itemId);
              if (!item) return null;
              return (
                <>
                  <button
                    type="button"
                    className="fg-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setRowMenu(null);
                      openItem(item.id);
                    }}
                  >
                    <span className="mi-ico">
                      <Icon name="eye" size={14} />
                    </span>
                    <span className="mi-label">查看详情</span>
                  </button>
                  <button
                    type="button"
                    className="fg-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setRowMenu(null);
                      setModal({
                        kind: 'rename',
                        item,
                        value: item.name,
                        busy: false,
                        error: null,
                      });
                    }}
                  >
                    <span className="mi-ico">
                      <Icon name="pencil" size={14} />
                    </span>
                    <span className="mi-label">重命名</span>
                  </button>
                  <button
                    type="button"
                    className="fg-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setRowMenu(null);
                      setModal({
                        kind: 'tags',
                        item,
                        value: item.tags.join(', '),
                        busy: false,
                        error: null,
                      });
                    }}
                  >
                    <span className="mi-ico">
                      <Icon name="tag" size={14} />
                    </span>
                    <span className="mi-label">标签</span>
                  </button>
                  <button
                    type="button"
                    className="fg-menu-item"
                    role="menuitem"
                    onClick={() => enterBatchMode(item.id)}
                  >
                    <span className="mi-ico">
                      <Icon name="square-check" size={14} />
                    </span>
                    <span className="mi-label">批量选择</span>
                  </button>
                  <div className="menu-divider" />
                  <button
                    type="button"
                    className="fg-menu-item danger"
                    role="menuitem"
                    onClick={() => {
                      setRowMenu(null);
                      setModal({ kind: 'delete', item, busy: false, error: null });
                    }}
                  >
                    <span className="mi-ico">
                      <Icon name="trash" size={14} />
                    </span>
                    <span className="mi-label">删除</span>
                  </button>
                </>
              );
            })()}
          </div>
        </div>
      ) : null}

      <Modal
        open={modal !== null}
        title={modalTitle}
        onClose={() => {
          if (modal?.busy) return;
          setModal(null);
        }}
        closeOnBackdrop={!modal?.busy}
        size="narrow"
        footer={
          modal ? (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={modal.busy}
                onClick={() => setModal(null)}
              >
                取消
              </button>
              <button
                type="button"
                className={`btn ${modal.kind === 'delete' || modal.kind === 'batch-delete' ? 'btn-danger' : 'btn-primary'}`}
                disabled={
                  modal.busy ||
                  (modal.kind === 'batch-delete' && modal.ids.length === 0) ||
                  modal.kind === 'reindex'
                }
                onClick={() => {
                  if (modal.kind === 'rename') void submitRename();
                  else if (modal.kind === 'tags') void submitTags();
                  else if (modal.kind === 'delete' || modal.kind === 'batch-delete')
                    void submitDelete();
                }}
              >
                {modal.busy
                  ? '处理中…'
                  : modal.kind === 'rename'
                    ? '保存'
                    : modal.kind === 'tags'
                      ? '保存标签'
                      : modal.kind === 'batch-delete'
                        ? `删除 ${modal.ids.length} 份资料`
                        : '确认删除'}
              </button>
            </>
          ) : null
        }
      >
        {modal?.kind === 'rename' ? (
          <label className="fg-items-field">
            <span>资料名称</span>
            <input
              id="itemRenameInput"
              className="control"
              value={modal.value}
              autoFocus
              aria-invalid={Boolean(modal.error)}
              aria-describedby={modal.error ? 'itemRenameError' : undefined}
              onChange={(event) => setModal({ ...modal, value: event.target.value, error: null })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submitRename();
              }}
            />
            {modal.error ? (
              <small id="itemRenameError" className="fg-items-error" role="alert">
                {modal.error}
              </small>
            ) : null}
          </label>
        ) : null}
        {modal?.kind === 'tags' ? (
          <label className="fg-items-field">
            <span>标签（用逗号或换行分隔，最多 20 个）</span>
            <input
              id="itemTagsInput"
              className="control"
              value={modal.value}
              autoFocus
              placeholder="例如：产品, 手册"
              aria-invalid={Boolean(modal.error)}
              aria-describedby={modal.error ? 'itemTagsError' : undefined}
              onChange={(event) => setModal({ ...modal, value: event.target.value, error: null })}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void submitTags();
              }}
            />
            {modal.error ? (
              <small id="itemTagsError" className="fg-items-error" role="alert">
                {modal.error}
              </small>
            ) : null}
          </label>
        ) : null}
        {modal?.kind === 'delete' ? (
          <div className="fg-items-confirmtext">
            <p>
              将把「<b>{modal.item.name}</b>」移入回收站，该资料的检索结果会立即不可见。
            </p>
            {modal.error ? (
              <small id="itemDeleteError" className="fg-items-error" role="alert">
                {modal.error}
              </small>
            ) : null}
          </div>
        ) : null}
        {modal?.kind === 'batch-delete' ? (
          <div className="fg-items-confirmtext">
            <p>
              将把已选的 <b>{modal.ids.length}</b> 份资料移入回收站，相关检索结果会立即不可见。
            </p>
            {modal.error ? (
              <small id="itemBatchDeleteError" className="fg-items-error" role="alert">
                {modal.error}
              </small>
            ) : null}
          </div>
        ) : null}
        {modal?.kind === 'reindex' ? (
          <div className="fg-items-confirmtext">
            <p>资料「{modal.item.name}」的重新索引请求未提交，请检查网络或服务状态后重试。</p>
            {modal.error ? (
              <small id="itemReindexError" className="fg-items-error" role="alert">
                {modal.error}
              </small>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
