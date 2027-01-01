'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/icons';
import { ProviderBrandIcon } from '@/components/model/provider_brand_icon';
import { HexYIcon } from '@/components/model/kb_model_badge';
import { isCustomProviderKey } from '@/lib/model/provider_presets';
import { apiRequest } from '@/lib/ui/api_client';
import type { ToastTone } from '@/lib/ui/toast_policy';
import {
  buildServiceDeleteConfirmText,
  getBrandKeyForService,
  getModelCaps,
  getModelKindLabel,
  getModelKinds,
  getServiceBaseUrl,
  groupModelsByGroup,
  isServiceActive,
  modelReferenceBlockedMessage,
  modelReferencesOccupied,
  normalizeBaseUrlInput,
  validateBaseUrlInput,
} from '@/lib/ui/ai_services';
import type {
  ModelDto,
  ModelReferenceInfo,
  ModelServiceDto,
  ModelServiceKeyRevealDto,
} from '@/lib/ui/ai_services';
import {
  ApiSettingsDrawer,
  CheckModal,
  KeysDrawer,
  MODEL_CAP_BADGES,
  ModelAddModal,
  ModelEditDrawer,
  ProviderAddModal,
  ProviderEditDrawer,
  modelInitialText,
  modelServiceErrorText,
  resolveModelBrandKey,
} from './model_service_drawers';
import './model_service.css';

type ShowToast = (message: string, tone?: ToastTone) => void;

type OverlayState =
  | { kind: 'provider-add'; duplicateSourceId?: string }
  | { kind: 'provider-edit'; serviceId: string }
  | { kind: 'model-add'; serviceId: string }
  | { kind: 'model-edit'; serviceId: string; modelId: string }
  | { kind: 'keys'; serviceId: string }
  | { kind: 'api'; serviceId: string }
  | { kind: 'check'; serviceId: string; modelId: string };

interface CheckResult {
  status: 'checking' | 'ok' | 'failed';
  latency?: number;
  message?: string;
}

const KIND_ORDER = [
  'text',
  'image',
  'embedding',
  'audio',
  'video',
  'rerank',
  'speech',
  'transcription',
];

function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'AI';
  if (/[\u4e00-\u9fa5]/.test(trimmed)) return trimmed.slice(0, 1);
  const ascii = trimmed.replace(/[^A-Za-z0-9]/g, '');
  return ascii.slice(0, 2).toUpperCase() || '?';
}

export interface ModelServiceWorkspaceProps {
  services: ModelServiceDto[];
  models: ModelDto[];
  selectedServiceId: string;
  onSelectService: (id: string) => void;
  refreshAll: () => Promise<unknown>;
  showToast: ShowToast;
  pendingEditModelId?: string | null;
  onPendingEditHandled?: () => void;
}

/** 模型服务基础页：服务商列表、详情、基础浮层与真实接口收口（结构按锁定原型）。 */
export function ModelServiceWorkspace({
  services,
  models,
  selectedServiceId,
  onSelectService,
  refreshAll,
  showToast,
  pendingEditModelId,
  onPendingEditHandled,
}: ModelServiceWorkspaceProps) {
  const [query, setQuery] = useState('');
  const [pFilter, setPFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [pFilterOpen, setPFilterOpen] = useState(false);
  const [menu, setMenu] = useState<{ serviceId: string; left: number; top: number } | null>(null);
  const [revealedPrimaryKey, setRevealedPrimaryKey] = useState<string | null>(null);
  const [primaryKeyRevealBusy, setPrimaryKeyRevealBusy] = useState(false);
  const [hostDraft, setHostDraft] = useState('');
  const [hostBusy, setHostBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [mQuery, setMQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterTab, setFilterTab] = useState('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [fetching, setFetching] = useState(false);
  const [checkResults, setCheckResults] = useState<Record<string, CheckResult>>({});
  const [overlay, setOverlay] = useState<OverlayState | null>(null);
  const [busyServiceIds, setBusyServiceIds] = useState<Set<string>>(new Set());
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pFilterRef = useRef<HTMLDivElement | null>(null);
  const queryRef = useRef<HTMLInputElement | null>(null);
  const mInputRef = useRef<HTMLInputElement | null>(null);
  const primaryRevealRequestRef = useRef(0);

  const orderedServices = useMemo(() => {
    const enabled = services.filter((item) => isServiceActive(item));
    const disabled = services.filter((item) => !isServiceActive(item));
    return [...enabled, ...disabled];
  }, [services]);

  const filteredServices = useMemo(() => {
    const byStatus = orderedServices.filter((service) => {
      if (pFilter === 'enabled') return isServiceActive(service);
      if (pFilter === 'disabled') return !isServiceActive(service);
      return true;
    });
    const q = query.trim().toLowerCase();
    if (!q) return byStatus;
    return byStatus.filter((service) => {
      const modelHay = models
        .filter((model) => model.service_id === service.id)
        .map((model) => `${model.name} ${model.display_name ?? ''}`)
        .join(' ');
      const hay = `${service.display_name} ${service.provider_key} ${modelHay}`.toLowerCase();
      return hay.includes(q);
    });
  }, [models, orderedServices, pFilter, query]);

  const selectedService = useMemo(
    () => services.find((service) => service.id === selectedServiceId) ?? null,
    [services, selectedServiceId],
  );
  const selectedBaseUrl = selectedService ? getServiceBaseUrl(selectedService) : '';

  const serviceModels = useMemo(
    () => (selectedService ? models.filter((item) => item.service_id === selectedService.id) : []),
    [models, selectedService],
  );

  useEffect(() => {
    if (services.length === 0) return;
    if (!selectedService) onSelectService(orderedServices[0]?.id ?? '');
  }, [services, selectedService, orderedServices, onSelectService]);

  useEffect(() => {
    queueMicrotask(() => {
      primaryRevealRequestRef.current += 1;
      setRevealedPrimaryKey(null);
      setPrimaryKeyRevealBusy(false);
      setHostDraft(selectedBaseUrl);
      setSearchOpen(false);
      setMQuery('');
      setFilterOpen(false);
      setFilterTab('all');
    });
  }, [selectedService?.id, selectedBaseUrl]);

  useEffect(() => {
    primaryRevealRequestRef.current += 1;
    queueMicrotask(() => {
      setRevealedPrimaryKey(null);
      setPrimaryKeyRevealBusy(false);
    });
  }, [selectedService?.keys]);

  useEffect(() => {
    if (!pendingEditModelId) return;
    const target = models.find((item) => item.id === pendingEditModelId);
    queueMicrotask(() => {
      if (target) {
        onSelectService(target.service_id);
        setOverlay({ kind: 'model-edit', serviceId: target.service_id, modelId: target.id });
      }
      onPendingEditHandled?.();
    });
  }, [pendingEditModelId, models, onSelectService, onPendingEditHandled]);

  useEffect(() => {
    if (!pFilterOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (pFilterRef.current && target && !pFilterRef.current.contains(target))
        setPFilterOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPFilterOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pFilterOpen]);

  useEffect(() => {
    if (!overlay || !('serviceId' in overlay)) return;
    if (!services.some((service) => service.id === overlay.serviceId)) {
      queueMicrotask(() => setOverlay(null));
    }
  }, [overlay, services]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (menuRef.current && target && !menuRef.current.contains(target)) setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    const close = () => setMenu(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  useEffect(() => {
    if (searchOpen) mInputRef.current?.focus();
  }, [searchOpen]);

  const kindCounts = useMemo(() => {
    const counts: Record<string, number> = { all: serviceModels.length };
    for (const model of serviceModels) {
      for (const kind of getModelKinds(model)) {
        counts[kind] = (counts[kind] ?? 0) + 1;
      }
    }
    return counts;
  }, [serviceModels]);

  const failedModelIds = useMemo(
    () =>
      serviceModels
        .filter((model) => checkResults[model.id]?.status === 'failed')
        .map((model) => model.id),
    [serviceModels, checkResults],
  );

  const filterDefs = useMemo(() => {
    const defs: { id: string; label: string; n: number }[] = [
      { id: 'all', label: '全部', n: serviceModels.length },
    ];
    for (const kind of KIND_ORDER) {
      const count = kindCounts[kind] ?? 0;
      if (count > 0) defs.push({ id: kind, label: getModelKindLabel(kind), n: count });
    }
    if (failedModelIds.length > 0) {
      defs.push({ id: 'failed', label: '检测失败', n: failedModelIds.length });
    }
    return defs;
  }, [kindCounts, serviceModels.length, failedModelIds.length]);

  const activeFilter = useMemo(
    () => (filterDefs.some((def) => def.id === filterTab) ? filterTab : 'all'),
    [filterDefs, filterTab],
  );

  const visibleModels = useMemo(() => {
    const q = mQuery.trim().toLowerCase();
    return serviceModels.filter((model) => {
      if (activeFilter === 'failed') {
        if (!failedModelIds.includes(model.id)) return false;
      } else if (activeFilter !== 'all' && !getModelKinds(model).includes(activeFilter)) {
        return false;
      }
      if (!q) return true;
      const hay = `${model.name} ${model.display_name ?? ''} ${model.id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [serviceModels, activeFilter, mQuery, failedModelIds]);

  const groups = useMemo(() => groupModelsByGroup(visibleModels), [visibleModels]);
  const allGroupNames = useMemo(
    () => groupModelsByGroup(serviceModels).map((item) => item.group),
    [serviceModels],
  );
  const allCollapsed =
    allGroupNames.length > 0 && allGroupNames.every((group) => Boolean(collapsed[group]));

  const overlayService =
    overlay && 'serviceId' in overlay
      ? (services.find((service) => service.id === overlay.serviceId) ?? null)
      : null;
  const overlayModel =
    overlay?.kind === 'model-edit'
      ? (models.find((model) => model.id === overlay.modelId) ?? null)
      : null;
  const overlayCheckModels =
    overlay?.kind === 'check'
      ? models.filter((model) => model.service_id === overlay.serviceId)
      : [];

  const markServiceBusy = useCallback((id: string, busy: boolean) => {
    setBusyServiceIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  async function toggleService(service: ModelServiceDto) {
    if (busyServiceIds.has(service.id)) return;
    const nextStatus = isServiceActive(service) ? 'disabled' : 'active';
    markServiceBusy(service.id, true);
    try {
      if (nextStatus === 'disabled') {
        try {
          const refs = await apiRequest<ModelReferenceInfo>(
            `/api/v1/model-services/${service.id}/references`,
          );
          if (modelReferencesOccupied(refs)) {
            showToast(
              modelReferenceBlockedMessage(`无法停用「${service.display_name}」`, refs),
              'error',
            );
            return;
          }
        } catch {
          // Fall through to the backend reference guard on PATCH.
        }
      }
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      await refreshAll();
      showToast(
        nextStatus === 'active'
          ? `已启用 ${service.display_name}`
          : `已停用 ${service.display_name}`,
        'success',
      );
    } catch (error) {
      showToast(modelServiceErrorText(error, '更新服务商状态失败'), 'error');
    } finally {
      markServiceBusy(service.id, false);
    }
  }

  async function deleteService(service: ModelServiceDto) {
    setMenu(null);
    const serviceModelCount = models.filter((model) => model.service_id === service.id).length;
    let refs: ModelReferenceInfo | null = null;
    try {
      refs = await apiRequest<ModelReferenceInfo>(
        `/api/v1/model-services/${service.id}/references`,
      );
    } catch {
      refs = null;
    }
    if (
      !window.confirm(buildServiceDeleteConfirmText(service.display_name, serviceModelCount, refs))
    ) {
      return;
    }
    try {
      await apiRequest(`/api/v1/model-services/${service.id}`, { method: 'DELETE' });
      await refreshAll();
      showToast(`已删除「${service.display_name}」`, 'success');
    } catch (error) {
      showToast(modelServiceErrorText(error, '删除服务商失败'), 'error');
    }
  }

  async function commitHost() {
    if (!selectedService || hostBusy) return;
    const raw = hostDraft.trim();
    if (!raw || raw === selectedBaseUrl) {
      setHostDraft(selectedBaseUrl);
      return;
    }
    const validation = validateBaseUrlInput(raw);
    if (validation) {
      setHostDraft(selectedBaseUrl);
      showToast(validation, 'error');
      return;
    }
    const normalized = normalizeBaseUrlInput(raw);
    if (normalized === selectedBaseUrl) {
      setHostDraft(selectedBaseUrl);
      return;
    }
    setHostBusy(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${selectedService.id}`, {
        method: 'PATCH',
        body: { base_url: normalized },
      });
      await refreshAll();
      showToast('API 地址已保存', 'success');
    } catch (error) {
      setHostDraft(selectedBaseUrl);
      showToast(modelServiceErrorText(error, '保存 API 地址失败'), 'error');
    } finally {
      setHostBusy(false);
    }
  }

  async function fetchModels() {
    if (!selectedService || fetching) return;
    setFetching(true);
    try {
      const outcome = await apiRequest<{
        fetched_count: number;
        created_count: number;
        total_models: number;
      }>(`/api/v1/model-services/${selectedService.id}/fetch-models`, { method: 'POST' });
      await refreshAll();
      showToast(
        `已拉取 ${outcome.fetched_count} 个模型，新增 ${outcome.created_count} 个`,
        'success',
      );
    } catch (error) {
      showToast(modelServiceErrorText(error, '拉取模型失败'), 'error');
    } finally {
      setFetching(false);
    }
  }

  async function deleteModel(model: ModelDto) {
    const label = model.display_name || model.name;
    try {
      const refs = await apiRequest<ModelReferenceInfo>(`/api/v1/models/${model.id}/references`);
      if (modelReferencesOccupied(refs)) {
        showToast(modelReferenceBlockedMessage(`无法移除模型「${label}」`, refs), 'error');
        return;
      }
      await apiRequest(`/api/v1/models/${model.id}`, { method: 'DELETE' });
      await refreshAll();
      showToast(`已移除模型 ${label}`, 'success');
    } catch (error) {
      showToast(modelServiceErrorText(error, '移除模型失败'), 'error');
    }
  }

  async function deleteGroup(groupName: string, groupModels: ModelDto[]) {
    let removed = 0;
    let blocked = 0;
    for (const model of groupModels) {
      try {
        await apiRequest(`/api/v1/models/${model.id}`, { method: 'DELETE' });
        removed += 1;
      } catch {
        blocked += 1;
      }
    }
    await refreshAll();
    if (blocked > 0) {
      showToast(`已移除 ${removed} 个模型，${blocked} 个仍被引用未删除`, 'warning');
    } else {
      showToast(`已移除 ${removed} 个「${groupName}」模型`, 'success');
    }
  }

  function openCheckForService(service: ModelServiceDto) {
    setMenu(null);
    const list = models.filter((model) => model.service_id === service.id);
    if (list.length === 0) {
      showToast('请先添加模型', 'error');
      return;
    }
    onSelectService(service.id);
    setOverlay({ kind: 'check', serviceId: service.id, modelId: list[0]?.id ?? '' });
  }

  async function runCheck(serviceId: string, modelId: string) {
    setCheckResults((prev) => ({ ...prev, [modelId]: { status: 'checking' } }));
    try {
      const result = await apiRequest<{
        ok: boolean;
        latency_ms: number;
        message?: string | null;
      }>(`/api/v1/model-services/${serviceId}/test`, {
        method: 'POST',
        body: { model_id: modelId },
      });
      setCheckResults((prev) => ({
        ...prev,
        [modelId]: result.ok
          ? { status: 'ok', latency: Math.round(result.latency_ms ?? 0) }
          : { status: 'failed', message: result.message || '连接失败' },
      }));
      await refreshAll();
      if (result.ok) {
        showToast(`模型检测完成：通过（${Math.round(result.latency_ms ?? 0)}ms）`, 'success');
      } else {
        showToast(`模型检测失败：${result.message || '请检查服务商配置'}`, 'error');
      }
    } catch (error) {
      const message = modelServiceErrorText(error, '模型检测失败');
      setCheckResults((prev) => ({ ...prev, [modelId]: { status: 'failed', message } }));
      showToast(`模型检测失败：${message}`, 'error');
    }
  }

  function openMenu(serviceId: string, event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right + 6, window.innerWidth - 160));
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 140));
    setMenu({ serviceId, left, top });
  }

  const keys = selectedService?.keys ?? [];
  const primaryKey = keys.find((item) => item.enabled) ?? keys[0] ?? null;
  const keyText = primaryKey ? (revealedPrimaryKey ?? '••••••••••••••••') : '';

  async function togglePrimaryKeyReveal() {
    if (primaryKeyRevealBusy || !selectedService || !primaryKey) return;
    if (revealedPrimaryKey) {
      setRevealedPrimaryKey(null);
      return;
    }
    const serviceId = selectedService.id;
    const keyId = primaryKey.id;
    const requestToken = primaryRevealRequestRef.current + 1;
    primaryRevealRequestRef.current = requestToken;
    setPrimaryKeyRevealBusy(true);
    try {
      const result = await apiRequest<ModelServiceKeyRevealDto>(
        `/api/v1/model-services/${serviceId}/keys/${keyId}/reveal`,
        { method: 'POST' },
      );
      if (primaryRevealRequestRef.current !== requestToken) return;
      setRevealedPrimaryKey(result.api_key);
    } catch (error) {
      if (primaryRevealRequestRef.current !== requestToken) return;
      showToast(modelServiceErrorText(error, '读取密钥失败'), 'error');
    } finally {
      if (primaryRevealRequestRef.current === requestToken) {
        setPrimaryKeyRevealBusy(false);
      }
    }
  }

  return (
    <>
      <div className="msc">
        <div className="msc-app">
          <aside className="msc-list" aria-label="服务商列表">
            <div className="msc-list-search" ref={pFilterRef}>
              <label className="msc-field-input">
                <Icon name="search" size={14} />
                <input
                  ref={queryRef}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索服务商"
                  aria-label="搜索服务商"
                  autoComplete="off"
                />
                {query ? (
                  <button
                    type="button"
                    className="msc-ib msc-ib--h22"
                    aria-label="清除搜索"
                    onClick={() => {
                      setQuery('');
                      queryRef.current?.focus();
                    }}
                  >
                    <Icon name="x" size={12} />
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`msc-pfilter-btn${pFilter !== 'all' ? ' is-active' : ''}`}
                  aria-label="筛选服务商"
                  aria-haspopup="menu"
                  aria-expanded={pFilterOpen}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setPFilterOpen((prev) => !prev);
                  }}
                >
                  <Icon name="funnel" size={12} />
                </button>
              </label>
              {pFilterOpen ? (
                <div className="msc-pfilter-menu" role="menu" aria-label="筛选服务商">
                  {(
                    [
                      ['all', '全部'],
                      ['enabled', '已启用'],
                      ['disabled', '未启用'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`msc-pfilter-opt${pFilter === value ? ' is-on' : ''}`}
                      role="menuitemradio"
                      aria-checked={pFilter === value}
                      onClick={() => {
                        setPFilter(value);
                        setPFilterOpen(false);
                      }}
                    >
                      <span className="dot" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="msc-list-scroll">
              {filteredServices.length === 0 ? (
                <div className="msc-empty" style={{ minHeight: 120, margin: 6 }}>
                  {services.length === 0 ? '还没有接入任何服务商' : '没有匹配的服务商'}
                </div>
              ) : (
                <div className="msc-plist-sect">
                  {filteredServices.map((service) => {
                    const active = isServiceActive(service);
                    const brandKey = getBrandKeyForService(service);
                    const custom =
                      isCustomProviderKey(service.provider_key) ||
                      /自建|自定义/.test(service.display_name);
                    return (
                      <div
                        key={service.id}
                        className={`msc-pitem${service.id === selectedServiceId ? ' is-sel' : ''}`}
                        role="button"
                        tabIndex={0}
                        draggable
                        onClick={() => {
                          setMenu(null);
                          onSelectService(service.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onSelectService(service.id);
                          }
                        }}
                      >
                        <div className="msc-pitem-main">
                          <span className="msc-pitem-drag" aria-hidden="true">
                            <Icon name="grip-vertical" size={14} />
                          </span>
                          <div className="msc-pitem-id">
                            <span
                              className={`msc-pitem-avatar${active ? '' : ' is-off'}${
                                brandKey || custom ? ' has-brand' : ''
                              }`}
                            >
                              {brandKey ? (
                                <ProviderBrandIcon brandKey={brandKey} size={20} />
                              ) : custom ? (
                                <span style={{ display: 'inline-flex' }}>
                                  <HexYIcon size={20} />
                                </span>
                              ) : (
                                initialOf(service.display_name)
                              )}
                            </span>
                            <span className="msc-pitem-label">{service.display_name}</span>
                          </div>
                        </div>
                        <span className="msc-pitem-slot">
                          {active ? <span className="msc-pitem-dot" /> : null}
                          <button
                            type="button"
                            className="msc-pitem-more"
                            aria-label="更多操作"
                            onClick={(event) => openMenu(service.id, event)}
                          >
                            <Icon name="more-vertical" size={14} />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="msc-list-add">
              <button
                type="button"
                className="msc-btn msc-btn--block"
                onClick={() => setOverlay({ kind: 'provider-add' })}
              >
                <Icon name="plus" size={14} />
                添加服务商
              </button>
            </div>
          </aside>

          <main className="msc-detail">
            {selectedService ? (
              <>
                <div className="msc-detail-head">
                  <div className="msc-detail-head-in">
                    <div className="msc-detail-title">
                      <h1>{selectedService.display_name}</h1>
                      <button
                        type="button"
                        className="msc-ib"
                        aria-label="API 设置"
                        title="API 设置"
                        onClick={() => setOverlay({ kind: 'api', serviceId: selectedService.id })}
                      >
                        <Icon name="sliders" size={14} />
                      </button>
                    </div>
                    <button
                      type="button"
                      className="msc-switch"
                      role="switch"
                      aria-checked={isServiceActive(selectedService)}
                      aria-label="启用该服务商"
                      disabled={busyServiceIds.has(selectedService.id)}
                      onClick={() => void toggleService(selectedService)}
                    />
                  </div>
                </div>
                <div className="msc-detail-scroll">
                  <div className="msc-stack">
                    <section className="msc-section">
                      <div className="msc-field">
                        <div className="msc-field-title is-strong">API 密钥</div>
                        {keys.length > 0 ? (
                          <div className="msc-inline-block">
                            <div className="msc-group-input" style={{ padding: '0 6px 0 10px' }}>
                              <button
                                type="button"
                                className="msc-keycell"
                                aria-label="管理 API 密钥"
                                onClick={() =>
                                  setOverlay({ kind: 'keys', serviceId: selectedService.id })
                                }
                              >
                                <span>{keyText}</span>
                                {keys.length > 1 ? <b>+{keys.length - 1}</b> : null}
                              </button>
                              <button
                                type="button"
                                className="msc-ib msc-ib--h20"
                                aria-label={revealedPrimaryKey ? '隐藏密钥' : '显示密钥'}
                                title={revealedPrimaryKey ? '隐藏' : '显示'}
                                disabled={primaryKeyRevealBusy}
                                onClick={() => void togglePrimaryKeyReveal()}
                              >
                                <Icon name={revealedPrimaryKey ? 'eye-off' : 'eye'} size={14} />
                              </button>
                            </div>
                            <button
                              type="button"
                              className="msc-act-btn msc-act-btn--round"
                              aria-label="API 密钥列表"
                              onClick={() =>
                                setOverlay({ kind: 'keys', serviceId: selectedService.id })
                              }
                            >
                              <Icon name="key" size={14} />
                            </button>
                          </div>
                        ) : (
                          <div className="msc-inline-block">
                            <button
                              type="button"
                              className="msc-key-add"
                              onClick={() =>
                                setOverlay({ kind: 'keys', serviceId: selectedService.id })
                              }
                            >
                              <Icon name="key" size={14} />
                              <span>添加 API 密钥</span>
                            </button>
                            <button
                              type="button"
                              className="msc-act-btn msc-act-btn--round"
                              aria-label="API 密钥列表"
                              onClick={() =>
                                setOverlay({ kind: 'keys', serviceId: selectedService.id })
                              }
                            >
                              <Icon name="key" size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="msc-field">
                        <div className="msc-field-title is-strong">API 地址</div>
                        <div className="msc-inline-block">
                          <div className="msc-group-input">
                            <input
                              id="mscHostInput"
                              value={hostDraft}
                              disabled={hostBusy}
                              onChange={(event) => setHostDraft(event.target.value)}
                              onBlur={() => void commitHost()}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter')
                                  (event.target as HTMLInputElement).blur();
                              }}
                              placeholder="https://api.example.com/v1"
                              aria-label="API 地址"
                            />
                          </div>
                          <button
                            type="button"
                            className="msc-act-btn"
                            aria-label="API 设置"
                            onClick={() =>
                              setOverlay({ kind: 'api', serviceId: selectedService.id })
                            }
                          >
                            <Icon name="settings" size={14} />
                          </button>
                        </div>
                      </div>
                    </section>

                    <section className="msc-models">
                      <div className="msc-models-title-row">
                        <div className="msc-models-title-line">
                          <h3 className="msc-models-title">模型</h3>
                          <button
                            type="button"
                            className="msc-ib msc-ib--h24"
                            aria-label="折叠全部"
                            onClick={() => {
                              const next: Record<string, boolean> = {};
                              for (const group of allGroupNames) next[group] = !allCollapsed;
                              setCollapsed(next);
                            }}
                          >
                            <Icon name="ms-collapse" size={12} />
                          </button>
                          {searchOpen ? (
                            <span className="msc-search-compact">
                              <Icon name="search" size={12} />
                              <input
                                ref={mInputRef}
                                value={mQuery}
                                onChange={(event) => setMQuery(event.target.value)}
                                placeholder="搜索模型"
                                aria-label="搜索模型"
                              />
                              <button
                                type="button"
                                className="msc-ib msc-ib--h20"
                                aria-label="清除"
                                onClick={() => {
                                  setMQuery('');
                                  mInputRef.current?.focus();
                                }}
                              >
                                <Icon name="x" size={10} />
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="msc-ib msc-ib--h24"
                              aria-label="搜索模型"
                              onClick={() => setSearchOpen(true)}
                            >
                              <Icon name="search" size={12} />
                            </button>
                          )}
                          <button
                            type="button"
                            className={`msc-ib msc-ib--h24${
                              filterOpen || activeFilter !== 'all' ? ' is-active' : ''
                            }`}
                            aria-label="筛选模型类型"
                            onClick={() => setFilterOpen((prev) => !prev)}
                          >
                            <Icon name="funnel" size={12} />
                          </button>
                        </div>
                        <div className="msc-models-actions">
                          <span className="msc-btn-group">
                            <button
                              type="button"
                              className="msc-btn"
                              disabled={fetching}
                              aria-busy={fetching || undefined}
                              onClick={() => void fetchModels()}
                            >
                              <Icon name="refresh-cw" size={14} />
                              管理模型
                            </button>
                            <button
                              type="button"
                              className="msc-btn msc-btn--sq"
                              aria-label="添加模型"
                              onClick={() =>
                                setOverlay({ kind: 'model-add', serviceId: selectedService.id })
                              }
                            >
                              <Icon name="plus" size={14} />
                            </button>
                          </span>
                        </div>
                      </div>
                      <div
                        id="mscModelsWrap"
                        style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                      >
                        {filterOpen ? (
                          <div className="msc-tabs" role="tablist" aria-label="筛选模型类型">
                            {filterDefs.map((def) => (
                              <button
                                key={def.id}
                                type="button"
                                className="msc-tab"
                                role="tab"
                                aria-selected={activeFilter === def.id}
                                onClick={() => setFilterTab(def.id)}
                              >
                                {def.label}
                                <span className="msc-tab-n">{def.n}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {groups.map(({ group, models: groupModels }) => {
                          const open = !collapsed[group];
                          return (
                            <section key={group} className={`msc-card${open ? ' is-open' : ''}`}>
                              <div
                                className="msc-card-head"
                                onClick={() =>
                                  setCollapsed((prev) => ({ ...prev, [group]: !prev[group] }))
                                }
                              >
                                <div className="msc-card-head-left">
                                  <button
                                    type="button"
                                    className="msc-card-chev"
                                    aria-label={`折叠 ${group}`}
                                    aria-expanded={open}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      setCollapsed((prev) => ({ ...prev, [group]: !prev[group] }));
                                    }}
                                  >
                                    <Icon name="chevron-down" size={16} />
                                  </button>
                                  <span className="msc-card-name">{group}</span>
                                </div>
                                <div className="msc-card-tools">
                                  <button
                                    type="button"
                                    className="msc-ib msc-ib--h20"
                                    aria-label="移除该组模型"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void deleteGroup(group, groupModels);
                                    }}
                                  >
                                    <Icon name="minus" size={14} />
                                  </button>
                                </div>
                              </div>
                              <div className="msc-card-body">
                                {groupModels.map((model) => {
                                  const brandKey = resolveModelBrandKey(model, selectedService);
                                  const caps = getModelCaps(model).filter(
                                    (cap) => MODEL_CAP_BADGES[cap],
                                  );
                                  const check = checkResults[model.id];
                                  const checkCls =
                                    check?.status === 'ok'
                                      ? 'ok'
                                      : check?.status === 'failed'
                                        ? 'failed'
                                        : 'checking';
                                  const checkLabel =
                                    check?.status === 'ok'
                                      ? '通过'
                                      : check?.status === 'failed'
                                        ? '失败'
                                        : '检测中';
                                  const checkTitle =
                                    check?.status === 'ok'
                                      ? `通过 ${check.latency ?? 0}ms`
                                      : check?.status === 'failed'
                                        ? check.message || '失败'
                                        : '检测中';
                                  return (
                                    <div
                                      key={model.id}
                                      className="msc-mrow"
                                      data-msc-model={model.id}
                                      title={model.name}
                                    >
                                      <span
                                        className={`msc-mrow-avatar${brandKey ? ' has-brand' : ''}`}
                                      >
                                        {brandKey ? (
                                          <ProviderBrandIcon brandKey={brandKey} size={18} />
                                        ) : (
                                          modelInitialText(model)
                                        )}
                                      </span>
                                      <span className="msc-mrow-name">
                                        {model.display_name || model.name}
                                      </span>
                                      <div className="msc-mrow-right">
                                        {check ? (
                                          <span
                                            className={`msc-badge msc-badge--${checkCls}`}
                                            title={checkTitle}
                                          >
                                            {checkLabel}
                                          </span>
                                        ) : null}
                                        <div className="msc-caps">
                                          {caps.map((cap) => {
                                            const meta = MODEL_CAP_BADGES[cap];
                                            if (!meta) return null;
                                            return (
                                              <span
                                                key={cap}
                                                className={`msc-cap msc-cap--${meta.cls}`}
                                                title={meta.label}
                                              >
                                                <Icon name={meta.icon} size={12} />
                                                <span className="msc-cap__txt">{meta.label}</span>
                                              </span>
                                            );
                                          })}
                                        </div>
                                        <div className="msc-mrow-acts">
                                          <button
                                            type="button"
                                            className="msc-ib msc-ib--h30"
                                            aria-label="编辑模型"
                                            onClick={() =>
                                              setOverlay({
                                                kind: 'model-edit',
                                                serviceId: selectedService.id,
                                                modelId: model.id,
                                              })
                                            }
                                          >
                                            <Icon name="zap" size={16} />
                                          </button>
                                          <button
                                            type="button"
                                            className="msc-ib msc-ib--h30"
                                            aria-label="移除模型"
                                            onClick={() => void deleteModel(model)}
                                          >
                                            <Icon name="minus" size={16} />
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </section>
                          );
                        })}
                        {groups.length === 0 ? (
                          serviceModels.length === 0 ? (
                            <div className="msc-models-empty">
                              <Icon name="box" size={40} />
                              <b>选择一个模型</b>
                              <small>点击上方管理模型来添加模型</small>
                            </div>
                          ) : (
                            <div className="msc-empty">没有符合当前筛选的模型</div>
                          )
                        ) : null}
                      </div>
                    </section>
                  </div>
                </div>
              </>
            ) : (
              <div className="msc-detail-scroll">
                <div className="msc-empty">左侧选择一个服务商，或先添加一个。</div>
              </div>
            )}
          </main>
        </div>
      </div>

      {menu
        ? createPortal(
            <div
              ref={menuRef}
              className="msc-menu"
              role="menu"
              style={{ left: menu.left, top: menu.top }}
            >
              <button
                type="button"
                className="msc-menu-item"
                role="menuitem"
                onClick={() => {
                  const id = menu.serviceId;
                  setMenu(null);
                  setOverlay({ kind: 'provider-edit', serviceId: id });
                }}
              >
                <Icon name="pencil" size={14} />
                编辑服务商
              </button>
              <button
                type="button"
                className="msc-menu-item"
                role="menuitem"
                onClick={() => {
                  const service = services.find((item) => item.id === menu.serviceId);
                  if (service) openCheckForService(service);
                  else setMenu(null);
                }}
              >
                <Icon name="zap" size={14} />
                模型检测
              </button>
              <button
                type="button"
                className="msc-menu-item"
                role="menuitem"
                data-msc-menu-act="dup"
                onClick={() => {
                  const id = menu.serviceId;
                  setMenu(null);
                  setOverlay({ kind: 'provider-add', duplicateSourceId: id });
                }}
              >
                <Icon name="copy" size={14} />
                复制服务商
              </button>
              <button
                type="button"
                className="msc-menu-item is-danger"
                role="menuitem"
                onClick={() => {
                  const service = services.find((item) => item.id === menu.serviceId);
                  if (service) void deleteService(service);
                  else setMenu(null);
                }}
              >
                <Icon name="trash" size={14} />
                删除服务商
              </button>
            </div>,
            document.body,
          )
        : null}

      {overlay?.kind === 'provider-add' ? (
        <ProviderAddModal
          duplicateSource={
            overlay.duplicateSourceId
              ? (services.find((item) => item.id === overlay.duplicateSourceId) ?? null)
              : null
          }
          existingServices={services}
          onClose={() => setOverlay(null)}
          onDone={async (serviceId) => {
            await refreshAll();
            onSelectService(serviceId);
            setOverlay(null);
          }}
          showToast={showToast}
        />
      ) : null}

      {overlay?.kind === 'provider-edit' && overlayService ? (
        <ProviderEditDrawer
          service={overlayService}
          onClose={() => setOverlay(null)}
          onSaved={async () => {
            await refreshAll();
            setOverlay(null);
          }}
          showToast={showToast}
        />
      ) : null}

      {overlay?.kind === 'model-add' && overlayService ? (
        <ModelAddModal
          service={overlayService}
          onClose={() => setOverlay(null)}
          onDone={async () => {
            await refreshAll();
            setOverlay(null);
          }}
          showToast={showToast}
        />
      ) : null}

      {overlay?.kind === 'model-edit' && overlayService && overlayModel ? (
        <ModelEditDrawer
          service={overlayService}
          model={overlayModel}
          onClose={() => setOverlay(null)}
          refreshAll={refreshAll}
          showToast={showToast}
        />
      ) : null}

      {overlay?.kind === 'keys' && overlayService ? (
        <KeysDrawer
          service={overlayService}
          onClose={() => setOverlay(null)}
          refreshAll={refreshAll}
          showToast={showToast}
        />
      ) : null}

      {overlay?.kind === 'api' && overlayService ? (
        <ApiSettingsDrawer
          service={overlayService}
          onClose={() => setOverlay(null)}
          onSaved={async () => {
            await refreshAll();
            setOverlay(null);
          }}
          showToast={showToast}
        />
      ) : null}

      {overlay?.kind === 'check' && overlayService ? (
        <CheckModal
          serviceName={overlayService.display_name}
          models={overlayCheckModels}
          initialModelId={overlay.modelId}
          onClose={() => setOverlay(null)}
          onStart={(modelId) => {
            const serviceId = overlay.serviceId;
            setOverlay(null);
            void runCheck(serviceId, modelId);
          }}
        />
      ) : null}
    </>
  );
}
