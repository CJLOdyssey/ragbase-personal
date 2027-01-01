'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ChangeEvent, KeyboardEvent, MouseEvent } from 'react';
import { Icon } from '@/components/icons';
import { KbModelBadge } from '@/components/model/kb_model_badge';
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
  kbEmbeddingModelError,
  knowledgeBaseSortLabel,
  parseKnowledgeBasePage,
  pruneKnowledgeBaseSelection,
  toggleKnowledgeBaseSelection,
  validateKnowledgeBaseForm,
} from '@/lib/ui/kb_list';
import { avatarFromSettings, fileToAvatarDataUrl } from '@/lib/ui/kb_avatar';
import { KB_FORM_VISIBLE_LIMITS } from '@/lib/shared/kb_limits';
import { buildKbModelOptions, kbModelOptionsByType } from '@/lib/ui/kb_models';
import type { KbModelOption, ModelServiceLike } from '@/lib/ui/kb_models';

type FormModelField = 'embedding' | 'text' | 'image';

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

const KB_PAGE_SIZE = 20;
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
  const [listPage, setListPage] = useState(1);
  const [pagination, setPagination] = useState({
    page: 1,
    page_size: KB_PAGE_SIZE,
    total: 0,
    has_more: false,
  });
  const [sortMenu, setSortMenu] = useState<SortMenuState | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [formModal, setFormModal] = useState<FormModalState | null>(null);
  const [modelOptions, setModelOptions] = useState<KbModelOption[]>([]);
  const [formAvatar, setFormAvatar] = useState('');
  const [formModelMenu, setFormModelMenu] = useState<FormModelField | null>(null);
  const [deleteModal, setDeleteModal] = useState<DeleteModalState>(null);
  const [deleteInput, setDeleteInput] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [undoState, setUndoState] = useState<UndoState | null>(null);
  const [listActionError, setListActionError] = useState<string | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [nowMs, setNowMs] = useState(0);

  const loadSeqRef = useRef(0);
  const loadListRef = useRef<
    ((searchQuery: string, options?: { page?: number; sort?: KnowledgeBaseSortKey }) => void) | null
  >(null);
  const listPageRef = useRef(1);
  const sortKeyRef = useRef<KnowledgeBaseSortKey>('updated_desc');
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

  const loadList = useCallback(
    async (searchQuery: string, options?: { page?: number; sort?: KnowledgeBaseSortKey }) => {
      const pageNo = options?.page ?? listPageRef.current;
      const sort = options?.sort ?? sortKeyRef.current;
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;
      const requestId = loadSeqRef.current + 1;
      loadSeqRef.current = requestId;
      setStatus('loading');
      setErrorMessage(null);
      try {
        const queryString = buildQuery({
          page: pageNo,
          page_size: KB_PAGE_SIZE,
          q: searchQuery.trim() || null,
          sort,
        });
        const payload = await apiRequest<unknown>(`/api/v1/knowledge-bases${queryString}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted || loadSeqRef.current !== requestId) {
          return;
        }
        const page = parseKnowledgeBasePage(payload);
        if (page.items.length === 0 && page.pagination.page > 1 && page.pagination.total > 0) {
          const lastPage = Math.max(1, Math.ceil(page.pagination.total / KB_PAGE_SIZE));
          listPageRef.current = lastPage;
          setListPage(lastPage);
          window.setTimeout(() => loadListRef.current?.(searchQuery, { page: lastPage, sort }), 0);
          return;
        }
        setItems(page.items);
        setPagination(page.pagination);
        listPageRef.current = page.pagination.page;
        setListPage(page.pagination.page);
        sortKeyRef.current = sort;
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
    },
    [],
  );

  useEffect(() => {
    loadListRef.current = (searchQuery, options) => {
      void loadList(searchQuery, options);
    };
  }, [loadList]);

  useEffect(() => {
    const trimmed = query.trim();
    const delay = trimmed.length > 0 ? 250 : 0;
    const timer = window.setTimeout(() => {
      listPageRef.current = 1;
      setListPage(1);
      void loadList(trimmed, { page: 1 });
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

  // 服务端已按 sort 排序并分页，前端不再本地排序。
  const sortedItems = items;
  const maxListPage = Math.max(1, Math.ceil(pagination.total / KB_PAGE_SIZE));
  const goListPage = (next: number) => {
    const target = Math.min(maxListPage, Math.max(1, next));
    if (target === listPageRef.current) return;
    listPageRef.current = target;
    setListPage(target);
    void loadList(query.trim(), { page: target });
  };
  const filtered = resultQuery.length > 0;
  const selectedCount = selectedIds.length;
  const allVisibleSelected =
    sortedItems.length > 0 && sortedItems.every((item) => selectedIds.includes(item.id));
  const formValidation = formModal
    ? validateKnowledgeBaseForm({ name: formModal.name, description: formModal.description })
    : null;
  const embeddingOptions = kbModelOptionsByType(modelOptions, 'embedding');
  const embeddingFormError = formModal
    ? kbEmbeddingModelError(formModal.indexModelId, embeddingOptions.length > 0)
    : null;

  const loadModelOptions = useCallback(async () => {
    const fetchPage = async (url: string): Promise<unknown[]> => {
      try {
        const payload = await apiRequest<unknown>(url);
        return Array.isArray(payload)
          ? payload
          : payload &&
              typeof payload === 'object' &&
              Array.isArray((payload as { items?: unknown[] }).items)
            ? ((payload as { items: unknown[] }).items ?? [])
            : [];
      } catch {
        return [];
      }
    };
    const [modelsRaw, servicesRaw] = await Promise.all([
      fetchPage('/api/v1/models?page=1&page_size=200'),
      fetchPage('/api/v1/model-services?page=1&page_size=200'),
    ]);
    if (!mountedRef.current) return;
    const services: ModelServiceLike[] = servicesRaw
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        id: String(item.id ?? ''),
        provider_key: String(item.provider_key ?? ''),
        display_name: String(item.display_name ?? ''),
        base_url: typeof item.base_url === 'string' ? item.base_url : undefined,
      }))
      .filter((item) => item.id);
    const models = modelsRaw
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        id: String(item.id ?? ''),
        name: String(item.name ?? ''),
        model_type: String(item.model_type ?? ''),
        service_id:
          typeof item.service_id === 'string'
            ? item.service_id
            : typeof item.service_id === 'number'
              ? String(item.service_id)
              : undefined,
      }))
      .filter((item) => item.id && item.name);
    setModelOptions(buildKbModelOptions(models, services));
  }, []);

  const handleFormAvatarPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setFormAvatar(dataUrl);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '头像处理失败', 'error');
    }
  };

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
    setFormAvatar('');
    setFormModelMenu(null);
    void loadModelOptions();
  };

  const openEditModal = (kb: KnowledgeBaseListItem) => {
    setSortMenu(null);
    setContextMenu(null);
    const settings = kb.settings ?? {};
    setFormModal({
      mode: 'edit',
      kbId: kb.id,
      name: kb.name,
      description: kb.description ?? '',
      indexModelId: kb.embedding_model_id ?? '',
      textModelId:
        typeof settings.dataset_text_model_id === 'string' ? settings.dataset_text_model_id : '',
      imageModelId:
        typeof settings.dataset_image_model_id === 'string' ? settings.dataset_image_model_id : '',
      touched: false,
      submitting: false,
      error: null,
    });
    setFormAvatar(avatarFromSettings(kb.settings) ?? '');
    setFormModelMenu(null);
    void loadModelOptions();
  };

  const closeFormModal = () => {
    if (formModal?.submitting) return;
    setFormModelMenu(null);
    setFormModal(null);
  };

  const submitForm = async () => {
    if (
      !formModal ||
      !formValidation ||
      !formValidation.valid ||
      embeddingFormError ||
      formModal.submitting
    ) {
      setFormModal((current) => (current ? { ...current, touched: true } : current));
      return;
    }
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
            embedding_model_id: formModal.indexModelId,
            settings: {
              ...(formAvatar ? { avatar: formAvatar } : {}),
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
        const existingSettings = {
          ...(items.find((item) => item.id === kbId)?.settings ?? {}),
        };
        if (formAvatar) existingSettings.avatar = formAvatar;
        else delete existingSettings.avatar;
        if (formModal.textModelId) {
          existingSettings.dataset_text_model_id = formModal.textModelId;
        } else {
          delete existingSettings.dataset_text_model_id;
        }
        if (formModal.imageModelId) {
          existingSettings.dataset_image_model_id = formModal.imageModelId;
        } else {
          delete existingSettings.dataset_image_model_id;
        }
        const updated = await apiRequest<KnowledgeBaseListItem>(
          `/api/v1/knowledge-bases/${encodeURIComponent(kbId)}`,
          {
            method: 'PATCH',
            body: {
              name: formValidation.name,
              description: formValidation.description || null,
              embedding_model_id: formModal.indexModelId,
              settings: existingSettings,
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
              const avatar = avatarFromSettings(kb.settings);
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
                    <span className={`fg-kb-avatar${avatar ? ' has-img' : ''}`}>
                      {avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={avatar} alt="" />
                      ) : (
                        <Icon name="book-open" size={16} />
                      )}
                    </span>
                    <span className="fg-kb-name" title={kb.name}>
                      {kb.name}
                    </span>
                  </div>
                  <div className="fg-kb-intro">{kb.description || '暂无介绍'}</div>
                  {!kb.embedding_model_id ? (
                    <div className="kb-field-error" role="status">
                      索引模型未配置，请编辑知识库选择已启用的索引模型
                    </div>
                  ) : null}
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
        {status === 'ready' && pagination.total > KB_PAGE_SIZE ? (
          <div className="fg-coll-pagination">
            <span className="fg-pager-total">总数: {pagination.total}</span>
            <div className="fg-pager">
              <button
                type="button"
                aria-label="第一页"
                disabled={listPage <= 1}
                onClick={() => goListPage(1)}
              >
                «
              </button>
              <button
                type="button"
                aria-label="上一页"
                disabled={listPage <= 1}
                onClick={() => goListPage(listPage - 1)}
              >
                ‹
              </button>
              <span className="fg-pager-num">{listPage}</span>
              <span className="fg-pager-sep">/</span>
              <span className="fg-pager-max">{maxListPage}</span>
              <button
                type="button"
                aria-label="下一页"
                disabled={listPage >= maxListPage}
                onClick={() => goListPage(listPage + 1)}
              >
                ›
              </button>
              <button
                type="button"
                aria-label="最后一页"
                disabled={listPage >= maxListPage}
                onClick={() => goListPage(maxListPage)}
              >
                »
              </button>
            </div>
            <span className="fg-pager-size">
              <b>{KB_PAGE_SIZE}</b> / 页
            </span>
          </div>
        ) : null}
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
                  sortKeyRef.current = option.value;
                  listPageRef.current = 1;
                  setListPage(1);
                  setSortMenu(null);
                  sortButtonRef.current?.focus();
                  void loadList(query.trim(), { page: 1, sort: option.value });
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
                    // eslint-disable-next-line react-hooks/refs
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
        title={formModal?.mode === 'edit' ? '编辑信息' : '创建通用知识库'}
        panelClassName={formModal?.mode === 'edit' ? 'fg-modal fg-modal-sm' : 'fg-modal'}
        onClose={closeFormModal}
        closeOnBackdrop={!formModal?.submitting}
        hideClose={formModal?.submitting}
        footer={
          formModal ? (
            <>
              <button
                type="button"
                className="fg-btn-default"
                onClick={closeFormModal}
                disabled={formModal.submitting}
              >
                {formModal.mode === 'edit' ? '取消' : '关闭'}
              </button>
              <span title={embeddingFormError ?? undefined} style={{ display: 'inline-flex' }}>
                <button
                  type="button"
                  className="fg-btn-primary"
                  onClick={() => void submitForm()}
                  disabled={
                    !formValidation?.valid || Boolean(embeddingFormError) || formModal.submitting
                  }
                >
                  {formModal.submitting
                    ? formModal.mode === 'edit'
                      ? '保存中…'
                      : '创建中…'
                    : formModal.mode === 'edit'
                      ? '确认'
                      : '创建'}
                </button>
              </span>
            </>
          ) : null
        }
      >
        {formModal ? (
          <div
            className="fg-kb-form"
            onClick={() => {
              if (formModelMenu) setFormModelMenu(null);
            }}
          >
            <div className="fg-kb-firstbox">
              <div className="fg-field-label">头像 &amp; 名称</div>
              <div className="fg-name-row">
                <input
                  type="file"
                  id="kbListAvatarFile"
                  hidden
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(event) => void handleFormAvatarPick(event)}
                />
                <button
                  type="button"
                  className="fg-avatar-btn fg-avatar-pick"
                  title="设置头像"
                  onClick={() => document.getElementById('kbListAvatarFile')?.click()}
                >
                  {formAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={formAvatar} alt="" />
                  ) : (
                    <Icon name="book-open" size={18} />
                  )}
                </button>
                <input
                  ref={formInputRef}
                  id="kbNameInput"
                  className="fg-input"
                  value={formModal.name}
                  maxLength={
                    formModal.mode === 'edit'
                      ? KB_FORM_VISIBLE_LIMITS.editName
                      : KB_FORM_VISIBLE_LIMITS.createName
                  }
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
              </div>
              {formModal.touched && formValidation?.errors.name ? (
                <span id="kbNameError" className="kb-field-error" role="alert">
                  {formValidation.errors.name}
                </span>
              ) : null}
            </div>
            {formModal.mode === 'edit' ? (
              <div className="fg-field">
                <div className="fg-field-label">介绍</div>
                <textarea
                  id="kbDescriptionInput"
                  className="fg-textarea"
                  style={{ minHeight: 90 }}
                  value={formModal.description}
                  maxLength={KB_FORM_VISIBLE_LIMITS.description}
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
                <span id="kbDescriptionCount" className="fg-field-hint">
                  {formModal.description.trim().length} / 200
                </span>
                {formModal.touched && formValidation?.errors.description ? (
                  <span id="kbDescriptionError" className="kb-field-error" role="alert">
                    {formValidation.errors.description}
                  </span>
                ) : null}
              </div>
            ) : null}
            {(
              [
                {
                  field: 'embedding' as FormModelField,
                  label: '索引模型',
                  required: true,
                  tip: '索引模型可以将知识库内容转成向量，用于进行语义检索，不同索引模型的知识库支持联合检索。切换索引模型需重建全量向量索引，请根据检索效果与成本慎重选择。',
                  value: formModal.indexModelId,
                  options: embeddingOptions,
                  inputId: 'kbIndexModelPicker',
                },
                {
                  field: 'text' as FormModelField,
                  label: '文本理解模型',
                  required: false,
                  tip: '仅用于导入 QA 抽取与自动索引增强；未选择时自动选择可用对话模型。问答对话模型请在对话页单独选择。',
                  value: formModal.textModelId,
                  options: kbModelOptionsByType(modelOptions, 'chat'),
                  inputId: 'kbTextModelPicker',
                },
                {
                  field: 'image' as FormModelField,
                  label: '图片理解模型',
                  required: false,
                  tip: '自动标注文档里的图片并生成文本描述，辅助文本检索',
                  value: formModal.imageModelId,
                  options: kbModelOptionsByType(modelOptions, 'image'),
                  inputId: 'kbImageModelPicker',
                },
              ] as Array<{
                field: FormModelField;
                label: string;
                required: boolean;
                tip: string;
                value: string;
                options: KbModelOption[];
                inputId: string;
              }>
            ).map((config) => {
              const cur = config.options.find((option) => option.id === config.value);
              const open = formModelMenu === config.field;
              const placeholder =
                config.field === 'embedding'
                  ? config.options.length === 0
                    ? '未配置相关模型'
                    : '请选择索引模型'
                  : config.field === 'text'
                    ? '自动选择'
                    : '不设置';
              const emptyOptionLabel = config.field === 'text' ? '自动选择' : '不设置';
              return (
                <div className="fg-kb-modelrow" key={config.field}>
                  <div className="fg-field-label">
                    <span>
                      {config.label}
                      {config.required ? (
                        <span style={{ color: 'var(--color-danger)', marginLeft: 2 }}>*</span>
                      ) : null}
                    </span>
                    <span
                      className="fgi-tip"
                      title={config.tip}
                      role="img"
                      aria-label={config.tip}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        color: 'var(--color-text-subtle)',
                        cursor: 'help',
                      }}
                    >
                      <Icon name="circle-help" size={13} />
                    </span>
                  </div>
                  <div className="fg-kb-modelcontrol">
                    <div className={`v13-mpick${open ? ' open' : ''}`}>
                      <button
                        type="button"
                        id={config.inputId}
                        className="v13-mpick-btn"
                        aria-expanded={open}
                        title={
                          config.field === 'embedding' && embeddingFormError
                            ? embeddingFormError
                            : undefined
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          setFormModelMenu(open ? null : config.field);
                        }}
                      >
                        <span className="v13-mpick-ico">
                          {cur ? (
                            <KbModelBadge brandKey={cur.brandKey} size={20} />
                          ) : (
                            <KbModelBadge brandKey="" size={20} />
                          )}
                        </span>
                        <span className={`v13-mpick-txt${cur ? '' : ' ph'}`}>
                          {cur ? cur.name : placeholder}
                        </span>
                        <span className="v13-mpick-chev">
                          <Icon name="chevron-down" size={14} />
                        </span>
                      </button>
                      {open ? (
                        <div
                          className="v13-mpick-menu"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {config.field !== 'embedding' ? (
                            <button
                              type="button"
                              className={`v13-mpick-item${config.value ? '' : ' sel'}`}
                              onClick={() => {
                                setFormModal((current) =>
                                  current
                                    ? {
                                        ...current,
                                        ...(config.field === 'text'
                                          ? { textModelId: '' }
                                          : { imageModelId: '' }),
                                        error: null,
                                      }
                                    : current,
                                );
                                setFormModelMenu(null);
                              }}
                            >
                              <span className="v13-mpick-ico">
                                <KbModelBadge brandKey="" size={20} />
                              </span>
                              <span className={`v13-mpick-name${config.value ? ' ph' : ''}`}>
                                {emptyOptionLabel}
                              </span>
                              {!config.value ? (
                                <span className="v13-mpick-check">
                                  <Icon name="check" size={14} />
                                </span>
                              ) : null}
                            </button>
                          ) : null}
                          {config.options.map((option) => {
                            const on = config.value === option.id;
                            return (
                              <button
                                key={option.id}
                                type="button"
                                className={`v13-mpick-item${on ? ' sel' : ''}`}
                                onClick={() => {
                                  setFormModal((current) =>
                                    current
                                      ? {
                                          ...current,
                                          ...(config.field === 'embedding'
                                            ? { indexModelId: option.id }
                                            : config.field === 'text'
                                              ? { textModelId: option.id }
                                              : { imageModelId: option.id }),
                                          error: null,
                                        }
                                      : current,
                                  );
                                  setFormModelMenu(null);
                                }}
                              >
                                <span className="v13-mpick-ico">
                                  <KbModelBadge brandKey={option.brandKey} size={20} />
                                </span>
                                <span className="v13-mpick-name">{option.name}</span>
                                {option.providerLabel ? (
                                  <span className="v13-mpick-prov">{option.providerLabel}</span>
                                ) : null}
                                {on ? (
                                  <span className="v13-mpick-check">
                                    <Icon name="check" size={14} />
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                          {config.options.length === 0 ? (
                            <div className="v13-mpick-empty">
                              {config.field === 'embedding'
                                ? '暂无可用的嵌入模型，请先前往「模型服务」配置索引模型'
                                : '暂无可选模型，请先前往「模型服务」添加'}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
            {formModal.mode === 'create' ? (
              <p className="fg-compliance">
                请确保您的内容严格遵守相关法律法规，避免包含任何违法或侵权的内容。请谨慎上传可能涉及敏感信息的资料。
              </p>
            ) : null}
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
