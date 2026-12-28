'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import { Icon } from '@/components/icons';
import { Modal } from '@/components/ui/modal';
import { PageErrorState } from '@/components/ui/page_error_state';
import { useToast } from '@/components/ui/toast';
import { apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  KNOWLEDGE_BASE_SORT_OPTIONS,
  type KnowledgeBaseListItem,
  type KnowledgeBaseSortKey,
  canConfirmKnowledgeBaseDelete,
  formatKnowledgeBaseRelativeTime,
  knowledgeBaseSortLabel,
  parseKnowledgeBasePage,
  pruneKnowledgeBaseSelection,
  sortKnowledgeBases,
  toggleKnowledgeBaseSelection,
  validateKnowledgeBaseForm,
} from '@/lib/ui/kb_list';

type LoadStatus = 'loading' | 'ready' | 'error';

interface FormModalState {
  mode: 'create' | 'edit';
  kbId: string | null;
  name: string;
  description: string;
  /** 索引模型（Embedding）：写入 embedding_model_id。 */
  indexModelId: string;
  /** 文本理解模型（对话模型）：写入 settings.dataset_text_model_id。 */
  textModelId: string;
  /** 图片理解模型（图片模型）：写入 settings.dataset_image_model_id。 */
  imageModelId: string;
  touched: boolean;
  submitting: boolean;
  error: string | null;
}

interface KnowledgeBaseModelOption {
  id: string;
  name: string;
  model_type: string;
}

type DeleteModalState =
  { mode: 'single'; kb: KnowledgeBaseListItem } | { mode: 'batch'; ids: string[] } | null;

interface UndoState {
  ids: string[];
  label: string;
}

interface ContextMenuState {
  kbId: string;
  x: number;
  y: number;
}

interface SortMenuState {
  x: number;
  y: number;
}

const MENU_WIDTH = 172;
const SORT_MENU_WIDTH = 168;

/** Interactive knowledge-base list backed by real API list/create/edit/delete/restore calls. */
export function KnowledgeBasesClient() {
  const router = useRouter();
  const { showToast } = useToast();
  const [items, setItems] = useState<KnowledgeBaseListItem[]>([]);
  const [query, setQuery] = useState('');
  const [resultQuery, setResultQuery] = useState('');
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<KnowledgeBaseSortKey>('updated_desc');
  const [sortMenu, setSortMenu] = useState<SortMenuState | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [formModal, setFormModal] = useState<FormModalState | null>(null);
  const [modelOptions, setModelOptions] = useState<KnowledgeBaseModelOption[]>([]);
  const [deleteModal, setDeleteModal] = useState<DeleteModalState>(null);
  const [deleteInput, setDeleteInput] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [listActionError, setListActionError] = useState<string | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const sortButtonRef = useRef<HTMLButtonElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const contextTriggerRef = useRef<HTMLButtonElement | null>(null);
  const formInputRef = useRef<HTMLInputElement | null>(null);
  const deleteInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      mountedRef.current = false;
      window.clearInterval(timer);
      loadAbortRef.current?.abort();
    };
  }, []);

  const loadList = useCallback(async (searchQuery: string) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const requestId = loadSeqRef.current + 1;
    loadSeqRef.current = requestId;
    setStatus('loading');
    setErrorMessage(null);
    try {
      const queryString = buildQuery({
        page: 1,
        page_size: 100,
        q: searchQuery.trim() || null,
      });
      const payload = await apiRequest<unknown>(`/api/v1/knowledge-bases${queryString}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || loadSeqRef.current !== requestId) {
        return;
      }
      const page = parseKnowledgeBasePage(payload);
      setItems(page.items);
      setResultQuery(searchQuery.trim());
      setNowMs(Date.now());
      setStatus('ready');
      setSelectedIds((current) =>
        pruneKnowledgeBaseSelection(
          current,
          page.items.map((item) => item.id),
        ),
      );
    } catch (error) {
      if (
        controller.signal.aborted ||
        loadSeqRef.current !== requestId ||
        (error instanceof DOMException && error.name === 'AbortError')
      ) {
        return;
      }
      setItems([]);
      setResultQuery(searchQuery.trim());
      setErrorMessage(getApiErrorMessage(error, '加载知识库失败，请稍后重试'));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    const delay = trimmed.length > 0 ? 250 : 0;
    const timer = window.setTimeout(() => {
      void loadList(trimmed);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [query, loadList]);

  useEffect(() => {
    if (!sortMenu) return;
    const handlePointer = (event: globalThis.PointerEvent) => {
      const target = event.target as Node;
      if (sortMenuRef.current?.contains(target) || sortButtonRef.current?.contains(target)) return;
      setSortMenu(null);
    };
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSortMenu(null);
        sortButtonRef.current?.focus();
      }
    };
    const handleScroll = () => setSortMenu(null);
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScroll);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScroll);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [sortMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const handlePointer = (event: globalThis.PointerEvent) => {
      const target = event.target as Node;
      if (contextMenuRef.current?.contains(target)) return;
      if (contextTriggerRef.current?.contains(target)) return;
      setContextMenu(null);
    };
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setContextMenu(null);
        contextTriggerRef.current?.focus();
      }
    };
    const handleScroll = () => setContextMenu(null);
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScroll);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScroll);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [contextMenu]);

  const formModalMode = formModal?.mode;
  const formModalKbId = formModal?.kbId;

  useEffect(() => {
    if (!formModalMode) return;
    const frame = window.requestAnimationFrame(() => {
      formInputRef.current?.focus();
      formInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [formModalMode, formModalKbId]);

  useEffect(() => {
    if (!deleteModal || deleteModal.mode !== 'single') return;
    const frame = window.requestAnimationFrame(() => {
      deleteInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [deleteModal]);

  const sortedItems = useMemo(() => sortKnowledgeBases(items, sortKey), [items, sortKey]);
  const filtered = resultQuery.length > 0;
  const selectedCount = selectedIds.length;
  const allVisibleSelected =
    sortedItems.length > 0 && sortedItems.every((item) => selectedIds.includes(item.id));
  const formValidation = formModal
    ? validateKnowledgeBaseForm({ name: formModal.name, description: formModal.description })
    : null;

  const loadModelOptions = useCallback(async () => {
    try {
      const payload = await apiRequest<unknown>('/api/v1/models?page=1&page_size=200');
      const raw = Array.isArray(payload)
        ? payload
        : payload &&
            typeof payload === 'object' &&
            Array.isArray((payload as { items?: unknown[] }).items)
          ? ((payload as { items: unknown[] }).items ?? [])
          : [];
      if (!mountedRef.current) return;
      setModelOptions(
        raw
          .filter(
            (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object',
          )
          .map((item) => ({
            id: String(item.id ?? ''),
            name: String(item.name ?? ''),
            model_type: String(item.model_type ?? ''),
          }))
          .filter((item) => item.id && item.name),
      );
    } catch {
      if (mountedRef.current) setModelOptions([]);
    }
  }, []);

  const openCreateModal = () => {
    setSortMenu(null);
    setContextMenu(null);
    setFormModal({
      mode: 'create',
      kbId: null,
      name: '',
      description: '',
      indexModelId: '',
      textModelId: '',
      imageModelId: '',
      touched: false,
      submitting: false,
      error: null,
    });
    void loadModelOptions();
  };

  const openEditModal = (kb: KnowledgeBaseListItem) => {
    setSortMenu(null);
    setContextMenu(null);
    setFormModal({
      mode: 'edit',
      kbId: kb.id,
      name: kb.name,
      description: kb.description ?? '',
      indexModelId: '',
      textModelId: '',
      imageModelId: '',
      touched: false,
      submitting: false,
      error: null,
    });
  };

  const closeFormModal = () => {
    if (formModal?.submitting) return;
    setFormModal(null);
  };

  const submitForm = async () => {
    if (!formModal || !formValidation || !formValidation.valid || formModal.submitting) return;
    setFormModal((current) =>
      current ? { ...current, touched: true, submitting: true, error: null } : current,
    );
    try {
      if (formModal.mode === 'create') {
        const created = await apiRequest<KnowledgeBaseListItem>('/api/v1/knowledge-bases', {
          method: 'POST',
          body: {
            name: formValidation.name,
            description: formValidation.description || null,
            embedding_model_id: formModal.indexModelId || null,
            settings: {
              ...(formModal.textModelId ? { dataset_text_model_id: formModal.textModelId } : {}),
              ...(formModal.imageModelId ? { dataset_image_model_id: formModal.imageModelId } : {}),
            },
          },
        });
        if (!mountedRef.current) return;
        setFormModal(null);
        showToast('已创建知识库', 'success');
        if (query.trim()) {
          setQuery('');
        } else {
          setItems((current) => [created, ...current.filter((item) => item.id !== created.id)]);
        }
      } else {
        const kbId = formModal.kbId;
        if (!kbId) return;
        const updated = await apiRequest<KnowledgeBaseListItem>(
          `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}`,
          {
            method: 'PATCH',
            body: {
              name: formValidation.name,
              description: formValidation.description || null,
            },
          },
        );
        if (!mountedRef.current) return;
        setFormModal(null);
        showToast('已保存知识库信息', 'success');
        if (query.trim()) {
          void loadList(query.trim());
        } else {
          setItems((current) => current.map((item) => (item.id === updated.id ? updated : item)));
        }
      }
    } catch (error) {
      if (!mountedRef.current) return;
      const message = getApiErrorMessage(error, '保存失败，请稍后重试');
      setFormModal((current) =>
        current ? { ...current, submitting: false, error: message } : current,
      );
    }
  };

  const openDeleteSingle = (kb: KnowledgeBaseListItem) => {
    setContextMenu(null);
    setDeleteInput('');
    setDeleteError(null);
    setDeleteBusy(false);
    setDeleteModal({ mode: 'single', kb });
  };

  const openDeleteBatch = () => {
    if (selectedCount === 0) return;
    setDeleteInput('');
    setDeleteError(null);
    setDeleteBusy(false);
    setDeleteModal({ mode: 'batch', ids: [...selectedIds] });
  };

  const closeDeleteModal = () => {
    if (deleteBusy) return;
    setDeleteModal(null);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deleteModal || deleteBusy) return;
    if (
      deleteModal.mode === 'single' &&
      !canConfirmKnowledgeBaseDelete(deleteInput, deleteModal.kb.name)
    ) {
      return;
    }
    setDeleteBusy(true);
    setDeleteError(null);
    if (deleteModal.mode === 'single') {
      const kb = deleteModal.kb;
      try {
        await apiRequest<void>(`/api/v1/knowledge-bases/${encodeURIComponent(kb.id)}`, {
          method: 'DELETE',
        });
        if (!mountedRef.current) return;
        setItems((current) => current.filter((item) => item.id !== kb.id));
        setSelectedIds((current) => current.filter((id) => id !== kb.id));
        setDeleteModal(null);
        setUndoState({ ids: [kb.id], label: `已将「${kb.name}」移入回收站` });
      } catch (error) {
        if (!mountedRef.current) return;
        setDeleteError(getApiErrorMessage(error, '删除失败，请稍后重试'));
        setDeleteBusy(false);
      }
      return;
    }

    const ids = deleteModal.ids;
    const succeeded: string[] = [];
    const failed: string[] = [];
    for (const id of ids) {
      try {
        await apiRequest<void>(`/api/v1/knowledge-bases/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        succeeded.push(id);
      } catch {
        failed.push(id);
      }
    }
    if (!mountedRef.current) return;
    setDeleteModal(null);
    setDeleteBusy(false);
    if (succeeded.length > 0) {
      setItems((current) => current.filter((item) => !succeeded.includes(item.id)));
      setUndoState({
        ids: succeeded,
        label: `已将 ${succeeded.length} 个知识库移入回收站`,
      });
    }
    if (failed.length > 0) {
      setSelectedIds(failed);
      setListActionError(
        succeeded.length > 0
          ? `${failed.length} 个知识库删除失败，已保留选中，可重新删除`
          : `批量删除失败，${failed.length} 个知识库已保留选中，请稍后重试`,
      );
      // 重新拉取时剔除已删除项，避免成功项被陈旧响应带回列表（与结果条矛盾）。
      await loadList(query.trim());
      setItems((current) => current.filter((item) => !succeeded.includes(item.id)));
    } else {
      setSelectedIds([]);
      setBatchMode(false);
    }
  };

  const restoreDeleted = async () => {
    if (!undoState || undoBusy) return;
    setUndoBusy(true);
    const failed: string[] = [];
    let restored = 0;
    for (const id of undoState.ids) {
      try {
        await apiRequest<unknown>('/api/v1/trash/restore', {
          method: 'POST',
          body: { resource_type: 'knowledge_base', id },
        });
        restored += 1;
      } catch {
        failed.push(id);
      }
    }
    if (!mountedRef.current) return;
    setUndoBusy(false);
    if (failed.length === 0) {
      setUndoState(null);
      showToast(`已恢复 ${restored} 个知识库`, 'success');
    } else {
      setUndoState((current) => (current ? { ...current, ids: failed } : null));
      setListActionError(
        restored > 0
          ? `已恢复 ${restored} 个，${failed.length} 个恢复失败，可再次点击撤销恢复重试`
          : '恢复失败，请稍后在「设置-数据与回收站」中重试',
      );
    }
    await loadList(query.trim());
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((current) => toggleKnowledgeBaseSelection(current, id));
  };

  const toggleSelectAll = () => {
    const visibleIds = sortedItems.map((item) => item.id);
    if (allVisibleSelected) {
      const visible = new Set(visibleIds);
      setSelectedIds((current) => current.filter((id) => !visible.has(id)));
    } else {
      setSelectedIds((current) => {
        const next = [...current];
        for (const id of visibleIds) {
          if (!next.includes(id)) next.push(id);
        }
        return next;
      });
    }
  };

  const openContextMenu = (event: MouseEvent<HTMLButtonElement>, kbId: string) => {
    event.stopPropagation();
    contextTriggerRef.current = event.currentTarget;
    const rect = event.currentTarget.getBoundingClientRect();
    setContextMenu({
      kbId,
      x: Math.max(8, Math.min(window.innerWidth - MENU_WIDTH - 8, rect.right - 170)),
      y: Math.min(window.innerHeight - 230, rect.bottom + 4),
    });
    setSortMenu(null);
  };

  const openSortMenu = () => {
    const button = sortButtonRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    setSortMenu((current) =>
      current
        ? null
        : {
            x: Math.max(8, Math.min(window.innerWidth - SORT_MENU_WIDTH - 8, rect.left)),
            y: rect.bottom + 6,
          },
    );
    setContextMenu(null);
  };

  const handleCardClick = (kb: KnowledgeBaseListItem) => {
    if (batchMode) {
      toggleSelection(kb.id);
      return;
    }
    router.push(`/knowledge-bases/${kb.id}`);
  };

  const handleCardKeyDown = (event: KeyboardEvent<HTMLElement>, kb: KnowledgeBaseListItem) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleCardClick(kb);
    }
  };

  return (
    <div className="fg-kb-page">
      <div className="fg-kb-head">
        <h1 className="fg-kb-title">我的知识库</h1>
        <div className="fg-search fg-kb-search">
          <Icon name="search" size={14} />
          <input
            id="kbSearch"
            type="search"
            value={query}
            placeholder="搜索知识库"
            aria-label="搜索知识库"
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <button
          ref={sortButtonRef}
          type="button"
          className={`fg-filter-btn${sortMenu ? ' active' : ''}`}
          aria-haspopup="menu"
          aria-expanded={Boolean(sortMenu)}
          onClick={openSortMenu}
        >
          <span className="f-label">排序</span>
          <span>{knowledgeBaseSortLabel(sortKey)}</span>
          <Icon name="chevron-down" size={12} />
        </button>
        <div className="fg-head-actions">
          <button
            type="button"
            className={`fg-btn-outline${batchMode ? ' active' : ''}`}
            aria-pressed={batchMode}
            onClick={() => {
              setBatchMode((current) => {
                if (current) setSelectedIds([]);
                return !current;
              });
              setContextMenu(null);
              setSortMenu(null);
            }}
          >
            <Icon name="square-check" size={14} />
            <span>批量管理</span>
          </button>
          <button
            type="button"
            className="fg-btn-primary"
            aria-haspopup="dialog"
            onClick={openCreateModal}
          >
            <Icon name="plus" size={14} />
            <span>新建</span>
            <Icon name="chevron-down" size={12} />
          </button>
        </div>
      </div>

      <div className="fg-kb-content">
        {listActionError ? (
          <div className="kb-action-error" role="alert" aria-live="assertive">
            <Icon name="alert-triangle" size={15} />
            <span>{listActionError}</span>
            <button
              type="button"
              className="kb-action-error-close"
              aria-label="关闭提示"
              onClick={() => setListActionError(null)}
            >
              <Icon name="x" size={14} />
            </button>
          </div>
        ) : null}
        {status === 'loading' ? (
          <div className="fg-kb-grid kb-grid-skeleton" aria-busy="true" role="status">
            <span className="sr-only">正在加载知识库…</span>
            {[0, 1, 2].map((index) => (
              <div className="fg-kb-skeleton-card" key={index} aria-hidden="true">
                <div className="kb-skeleton-row">
                  <span className="kb-skeleton kb-skeleton-avatar" />
                  <span className="kb-skeleton kb-skeleton-title" />
                </div>
                <span className="kb-skeleton kb-skeleton-line" />
                <span className="kb-skeleton kb-skeleton-line short" />
                <div className="kb-skeleton-row kb-skeleton-foot">
                  <span className="kb-skeleton kb-skeleton-meta" />
                  <span className="kb-skeleton kb-skeleton-meta" />
                </div>
              </div>
            ))}
          </div>
        ) : status === 'error' ? (
          <PageErrorState
            className="kb-error-state"
            title="知识库加载失败"
            message={errorMessage ?? '服务暂时不可用，请稍后重试'}
            onRetry={() => void loadList(query.trim())}
          />
        ) : sortedItems.length === 0 ? (
          <div className={`fg-kb-empty${filtered ? ' is-filtered' : ''}`}>
            <Icon name="folder-open" size={46} />
            <b>{filtered ? '没有找到匹配的知识库' : '还没有知识库'}</b>
            <span>
              {filtered ? '换个关键词或筛选条件试试' : '点击右上角「新建」，创建一个知识库'}
            </span>
            {!filtered ? (
              <button type="button" className="fg-btn-primary" onClick={openCreateModal}>
                <Icon name="plus" size={14} />
                新建
              </button>
            ) : null}
          </div>
        ) : (
          <div className="fg-kb-grid">
            {sortedItems.map((kb) => {
              const checked = selectedIds.includes(kb.id);
              const style = {
                '--kb-delay': `${Math.min(sortedItems.indexOf(kb), 6) * 25}ms`,
              } as CSSProperties;
              return (
                <article
                  key={kb.id}
                  className={`fg-kb-card${checked ? ' selected' : ''}`}
                  style={style}
                  role={batchMode ? 'checkbox' : 'link'}
                  aria-checked={batchMode ? checked : undefined}
                  aria-label={batchMode ? `选择知识库 ${kb.name}` : `打开知识库 ${kb.name}`}
                  tabIndex={0}
                  onClick={() => handleCardClick(kb)}
                  onKeyDown={(event) => handleCardKeyDown(event, kb)}
                >
                  <div className="fg-kb-card-head">
                    <span className="fg-kb-avatar">
                      <Icon name="book-open" size={16} />
                    </span>
                    <span className="fg-kb-name" title={kb.name}>
                      {kb.name}
                    </span>
                  </div>
                  <div className="fg-kb-intro">{kb.description || '暂无介绍'}</div>
                  <div className="fg-kb-foot">
                    <div className="fg-kb-foot-left">
                      <span className="fg-mini-user">
                        <Icon name="file-text" size={12} />
                        <span>{kb.document_count} 份资料</span>
                      </span>
                    </div>
                    <div className="fg-kb-foot-right">
                      {!batchMode ? (
                        <span className="fg-kb-time">
                          <Icon name="clock" size={11} />
                          {formatKnowledgeBaseRelativeTime(kb.updated_at, nowMs)}
                        </span>
                      ) : null}
                      {batchMode ? (
                        <button
                          type="button"
                          className={`fg-batch-check${checked ? ' on' : ''}`}
                          aria-label={checked ? `取消选择 ${kb.name}` : `选择 ${kb.name}`}
                          aria-pressed={checked}
                          onClick={(event) => {
                            event.stopPropagation();
                            toggleSelection(kb.id);
                          }}
                        >
                          {checked ? <Icon name="check" size={11} /> : null}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="fg-kb-more"
                          aria-label={`更多操作：${kb.name}`}
                          title="更多操作"
                          onClick={(event) => openContextMenu(event, kb.id)}
                        >
                          <Icon name="more-horizontal" size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {sortMenu ? (
        <div
          ref={sortMenuRef}
          className="fg-menu kb-sort-menu"
          role="menu"
          aria-label="排序方式"
          style={{ left: sortMenu.x, top: sortMenu.y, width: SORT_MENU_WIDTH }}
        >
          {KNOWLEDGE_BASE_SORT_OPTIONS.map((option) => {
            const selected = option.value === sortKey;
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={`fg-menu-item${selected ? ' selected' : ''}`}
                onClick={() => {
                  setSortKey(option.value);
                  setSortMenu(null);
                  sortButtonRef.current?.focus();
                }}
              >
                <span className="mi-ico">
                  <Icon name="sort" size={14} />
                </span>
                <span className="mi-label" style={{ flex: 1 }}>
                  {option.label}
                </span>
                {selected ? <Icon name="check" size={14} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      {contextMenu
        ? (() => {
            const kb = items.find((item) => item.id === contextMenu.kbId);
            if (!kb) return null;
            return (
              <div
                ref={contextMenuRef}
                className="fg-menu kb-context-menu"
                role="menu"
                aria-label={`${kb.name} 操作`}
                style={{ left: contextMenu.x, top: contextMenu.y, width: MENU_WIDTH }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="fg-menu-item"
                  onClick={() => {
                    setContextMenu(null);
                    openEditModal(kb);
                  }}
                >
                  <span className="mi-ico">
                    <Icon name="pencil" size={14} />
                  </span>
                  <span className="mi-label">编辑信息</span>
                </button>
                <div className="fg-menu-divider" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  className="fg-menu-item danger"
                  onClick={() => openDeleteSingle(kb)}
                >
                  <span className="mi-ico">
                    <Icon name="trash" size={14} />
                  </span>
                  <span className="mi-label">删除</span>
                </button>
              </div>
            );
          })()
        : null}

      {batchMode ? (
        <div className="fg-float-bar kb-batch-bar" role="toolbar" aria-label="批量操作">
          <button
            type="button"
            className={`fg-checkbox${allVisibleSelected ? ' on' : ''}`}
            title="全选"
            aria-label="全选当前知识库列表"
            aria-pressed={allVisibleSelected}
            onClick={toggleSelectAll}
          >
            {allVisibleSelected ? <Icon name="check" size={11} /> : null}
          </button>
          <span>
            已选 <span className="selected-n">{selectedCount}</span> 项
          </span>
          <span className="sep" />
          <button
            type="button"
            className="link"
            disabled={selectedCount === 0}
            onClick={() => setSelectedIds([])}
          >
            取消选择
          </button>
          <button
            type="button"
            className="link danger"
            disabled={selectedCount === 0}
            onClick={openDeleteBatch}
          >
            <Icon name="trash" size={13} /> 批量删除
          </button>
        </div>
      ) : null}

      {undoState ? (
        <div className="kb-undo-bar" role="status" aria-live="polite">
          <Icon name="trash" size={14} />
          <span>{undoState.label}</span>
          <button
            type="button"
            className="kb-undo-action"
            disabled={undoBusy}
            onClick={() => void restoreDeleted()}
          >
            {undoBusy ? '恢复中…' : '撤销'}
          </button>
          <button
            type="button"
            className="kb-undo-close"
            aria-label="关闭撤销提示"
            onClick={() => setUndoState(null)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}

      <Modal
        open={Boolean(formModal)}
        title={formModal?.mode === 'edit' ? '编辑信息' : '创建知识库'}
        onClose={closeFormModal}
        closeOnBackdrop={!formModal?.submitting}
        hideClose={formModal?.submitting}
        footer={
          formModal ? (
            <>
              <button
                type="button"
                className="btn btn-outline kb-modal-btn"
                onClick={closeFormModal}
                disabled={formModal.submitting}
              >
                {formModal.mode === 'edit' ? '取消' : '关闭'}
              </button>
              <button
                type="button"
                className="btn btn-primary kb-modal-btn"
                onClick={() => void submitForm()}
                disabled={!formValidation?.valid || formModal.submitting}
              >
                {formModal.submitting
                  ? formModal.mode === 'edit'
                    ? '保存中…'
                    : '创建中…'
                  : formModal.mode === 'edit'
                    ? '保存'
                    : '创建'}
              </button>
            </>
          ) : null
        }
      >
        {formModal ? (
          <div className="kb-form">
            <label className="kb-field">
              <span className="kb-field-label">名称</span>
              <span className="kb-name-row">
                <span className="kb-avatar-mark" title="知识库图标" aria-hidden="true">
                  <Icon name="book-open" size={17} />
                </span>
                <input
                  ref={formInputRef}
                  id="kbNameInput"
                  className="control kb-input"
                  value={formModal.name}
                  maxLength={80}
                  placeholder="给知识库取一个名字"
                  aria-invalid={Boolean(formModal.touched && formValidation?.errors.name)}
                  aria-describedby={
                    formModal.touched && formValidation?.errors.name ? 'kbNameError' : undefined
                  }
                  onChange={(event) =>
                    setFormModal((current) =>
                      current
                        ? { ...current, name: event.target.value, touched: true, error: null }
                        : current,
                    )
                  }
                />
              </span>
              {formModal.touched && formValidation?.errors.name ? (
                <span id="kbNameError" className="kb-field-error" role="alert">
                  {formValidation.errors.name}
                </span>
              ) : null}
            </label>
            {formModal.mode === 'edit' ? (
              <label className="kb-field">
                <span className="kb-field-label">介绍</span>
                <textarea
                  id="kbDescriptionInput"
                  className="control kb-textarea"
                  value={formModal.description}
                  maxLength={500}
                  placeholder="请输入介绍（选填）"
                  aria-invalid={Boolean(formModal.touched && formValidation?.errors.description)}
                  aria-describedby={
                    formModal.touched && formValidation?.errors.description
                      ? 'kbDescriptionError'
                      : 'kbDescriptionCount'
                  }
                  onChange={(event) =>
                    setFormModal((current) =>
                      current
                        ? {
                            ...current,
                            description: event.target.value,
                            touched: true,
                            error: null,
                          }
                        : current,
                    )
                  }
                />
                <span id="kbDescriptionCount" className="kb-field-hint">
                  {formModal.description.trim().length} / 500
                </span>
                {formModal.touched && formValidation?.errors.description ? (
                  <span id="kbDescriptionError" className="kb-field-error" role="alert">
                    {formValidation.errors.description}
                  </span>
                ) : null}
              </label>
            ) : (
              <>
                <label className="kb-field">
                  <span className="kb-field-label">
                    索引模型
                    <span className="kb-field-star" aria-hidden="true">
                      *
                    </span>
                    <span
                      className="kb-field-tip"
                      role="img"
                      aria-label="索引模型可以将知识库内容转成向量，用于进行语义检索，不同索引模型的知识库支持联合检索。切换索引模型需重建全量向量索引，请根据检索效果与成本慎重选择。"
                      title="索引模型可以将知识库内容转成向量，用于进行语义检索，不同索引模型的知识库支持联合检索。切换索引模型需重建全量向量索引，请根据检索效果与成本慎重选择。"
                    >
                      <Icon name="circle-help" size={13} />
                    </span>
                  </span>
                  <span className={`kb-picker${formModal.indexModelId ? ' filled' : ''}`}>
                    <span className="kb-picker-ico" aria-hidden="true">
                      <Icon name="box" size={16} />
                    </span>
                    <select
                      id="kbIndexModelSelect"
                      className="kb-picker-select"
                      value={formModal.indexModelId}
                      onChange={(event) => {
                        const value = event.target.value;
                        setFormModal((current) =>
                          current ? { ...current, indexModelId: value, error: null } : current,
                        );
                      }}
                    >
                      <option value="">未配置</option>
                      {modelOptions
                        .filter((model) => model.model_type === 'embedding')
                        .map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name}
                          </option>
                        ))}
                    </select>
                    <span className="kb-picker-chev" aria-hidden="true">
                      <Icon name="chevron-down" size={14} />
                    </span>
                  </span>
                </label>
                <label className="kb-field">
                  <span className="kb-field-label">
                    文本理解模型
                    <span className="kb-field-star" aria-hidden="true">
                      *
                    </span>
                    <span
                      className="kb-field-tip"
                      role="img"
                      aria-label="用于增强索引和 QA 生成"
                      title="用于增强索引和 QA 生成"
                    >
                      <Icon name="circle-help" size={13} />
                    </span>
                  </span>
                  <span className={`kb-picker${formModal.textModelId ? ' filled' : ''}`}>
                    <span className="kb-picker-ico" aria-hidden="true">
                      <Icon name="box" size={16} />
                    </span>
                    <select
                      id="kbTextModelSelect"
                      className="kb-picker-select"
                      value={formModal.textModelId}
                      onChange={(event) => {
                        const value = event.target.value;
                        setFormModal((current) =>
                          current ? { ...current, textModelId: value, error: null } : current,
                        );
                      }}
                    >
                      <option value="">未配置</option>
                      {modelOptions
                        .filter((model) => model.model_type === 'chat')
                        .map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name}
                          </option>
                        ))}
                    </select>
                    <span className="kb-picker-chev" aria-hidden="true">
                      <Icon name="chevron-down" size={14} />
                    </span>
                  </span>
                </label>
                <label className="kb-field">
                  <span className="kb-field-label">
                    图片理解模型
                    <span
                      className="kb-field-tip"
                      role="img"
                      aria-label="自动标注文档里的图片并生成文本描述，辅助文本检索；未配置时图片仅随库保存，不参与检索。"
                      title="自动标注文档里的图片并生成文本描述，辅助文本检索；未配置时图片仅随库保存，不参与检索。"
                    >
                      <Icon name="circle-help" size={13} />
                    </span>
                  </span>
                  <span className={`kb-picker${formModal.imageModelId ? ' filled' : ''}`}>
                    <span className="kb-picker-ico" aria-hidden="true">
                      <Icon name="box" size={16} />
                    </span>
                    <select
                      id="kbImageModelSelect"
                      className="kb-picker-select"
                      value={formModal.imageModelId}
                      onChange={(event) => {
                        const value = event.target.value;
                        setFormModal((current) =>
                          current ? { ...current, imageModelId: value, error: null } : current,
                        );
                      }}
                    >
                      <option value="">未配置</option>
                      {modelOptions
                        .filter((model) => model.model_type === 'image')
                        .map((model) => (
                          <option key={model.id} value={model.id}>
                            {model.name}
                          </option>
                        ))}
                    </select>
                    <span className="kb-picker-chev" aria-hidden="true">
                      <Icon name="chevron-down" size={14} />
                    </span>
                  </span>
                </label>
              </>
            )}
            {formModal.error ? (
              <p className="kb-form-error" role="alert">
                {formModal.error}
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(deleteModal)}
        title={deleteModal?.mode === 'batch' ? '批量删除知识库' : '删除知识库'}
        size="narrow"
        onClose={closeDeleteModal}
        closeOnBackdrop={!deleteBusy}
        hideClose={deleteBusy}
        footer={
          deleteModal ? (
            <>
              <button
                type="button"
                className="btn btn-outline kb-modal-btn"
                onClick={closeDeleteModal}
                disabled={deleteBusy}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger kb-modal-btn"
                onClick={() => void confirmDelete()}
                disabled={
                  deleteBusy ||
                  (deleteModal.mode === 'single' &&
                    !canConfirmKnowledgeBaseDelete(deleteInput, deleteModal.kb.name))
                }
              >
                {deleteBusy ? '删除中…' : '删除'}
              </button>
            </>
          ) : null
        }
      >
        {deleteModal?.mode === 'single' ? (
          <div className="kb-delete-content">
            <p className="kb-confirm-text">确定要删除知识库「{deleteModal.kb.name}」吗？</p>
            <p className="kb-del-warn">
              知识库及其资料将移入回收站，可在「数据与备份」中恢复或彻底删除。
            </p>
            <label className="kb-field kb-delete-field">
              <span className="kb-field-label">请输入「{deleteModal.kb.name}」以确认删除</span>
              <input
                ref={deleteInputRef}
                id="kbDeleteConfirmInput"
                className="control kb-input"
                value={deleteInput}
                autoComplete="off"
                placeholder={deleteModal.kb.name}
                aria-invalid={Boolean(deleteError)}
                aria-describedby={deleteError ? 'kbDeleteConfirmError' : undefined}
                onChange={(event) => {
                  setDeleteInput(event.target.value);
                  setDeleteError(null);
                }}
              />
            </label>
            {deleteError ? (
              <p id="kbDeleteConfirmError" className="kb-form-error" role="alert">
                {deleteError}
              </p>
            ) : null}
          </div>
        ) : deleteModal?.mode === 'batch' ? (
          <div className="kb-delete-content">
            <p className="kb-confirm-text">
              确定要删除选中的 {deleteModal.ids.length} 个知识库吗？
            </p>
            <p className="kb-del-warn">
              其中的资料与索引将一并移入回收站，可在「数据与备份」中恢复或彻底删除。
            </p>
            {deleteError ? (
              <p className="kb-form-error" role="alert">
                {deleteError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
