'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { ConfirmDialog } from '@/components/ui/confirm_dialog';
import styles from './model_service_cherry.module.css';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import type { ToastTone } from '@/lib/ui/toast_policy';
import {
  MODEL_CAP_OPTIONS,
  MODEL_KIND_OPTIONS,
  SERVICE_INTERFACE_OPTIONS,
  findPresetByService,
  formatCustomHeadersInput,
  getModelCaps,
  getModelGroupName,
  getModelKindLabel,
  getModelKinds,
  getServiceAvatarText,
  getServiceInterfaceType,
  groupModelsByGroup,
  guessModelGroupFromName,
  isServiceActive,
  isTestStatusFailed,
  legacyModelTypeFromKinds,
  maskStoredKey,
  normalizeBaseUrlInput,
  parseCustomHeadersInput,
  pickServiceTestTarget,
} from '@/lib/ui/ai_services';
import type { ModelBindingsDto, ModelDto, ModelServiceDto } from '@/lib/ui/ai_services';

type DrawerKind = 'provider' | 'model' | 'apiopt' | 'keys';

interface ProviderFormState {
  mode: 'create' | 'edit';
  serviceId: string | null;
  name: string;
  iface: string;
  host: string;
  apiKey: string;
  saving: boolean;
  error: string;
}

interface ModelFormState {
  mode: 'create' | 'edit';
  id: string | null;
  serviceId: string;
  modelId: string;
  displayName: string;
  group: string;
  kinds: string[];
  caps: string[];
  contextWindow: string;
  maxOutput: string;
  inputPrice: string;
  outputPrice: string;
  enabled: boolean;
  saving: boolean;
  error: string;
}

interface ApiOptionFormState {
  timeout: string;
  headersText: string;
  stream: boolean;
  saving: boolean;
  error: string;
}

interface CheckState {
  status: 'idle' | 'busy' | 'ok' | 'failed';
  text: string;
}

interface ConfirmState {
  type: 'service' | 'model' | 'group';
  id: string;
  serviceId: string;
  name: string;
  modelIds?: string[];
}

export interface ModelServiceWorkspaceProps {
  services: ModelServiceDto[];
  models: ModelDto[];
  bindings: ModelBindingsDto;
  selectedServiceId: string;
  onSelectService: (id: string) => void;
  refreshAll: () => Promise<unknown>;
  showToast: (message: string, tone?: ToastTone) => void;
  pendingEditModelId?: string | null;
  onPendingEditHandled?: () => void;
}

const CAP_META: Record<string, { label: string; icon: IconName }> = {
  reasoning: { label: '推理', icon: 'brain' },
  tools: { label: '工具调用', icon: 'plug' },
  vision: { label: '视觉', icon: 'eye' },
  video: { label: '视频', icon: 'play' },
  free: { label: '免费', icon: 'tag' },
};

function toOptionalNumber(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 1) return 'invalid';
  return Math.trunc(value);
}

/** 设置页「服务商」页签：按 T48 回流后的唯一原型结构实现，所有动作走真实接口。 */
export function ModelServiceWorkspace({
  services,
  models,
  bindings,
  selectedServiceId,
  onSelectService,
  refreshAll,
  showToast,
  pendingEditModelId,
  onPendingEditHandled,
}: ModelServiceWorkspaceProps) {
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ serviceId: string; x: number; y: number } | null>(null);
  const [revealKey, setRevealKey] = useState(false);
  const [check, setCheck] = useState<Record<string, CheckState>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [mQuery, setMQuery] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [drawer, setDrawer] = useState<DrawerKind | null>(null);
  const [providerForm, setProviderForm] = useState<ProviderFormState | null>(null);
  const [modelForm, setModelForm] = useState<ModelFormState | null>(null);
  const [apiOptForm, setApiOptForm] = useState<ApiOptionFormState | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [hostDraft, setHostDraft] = useState('');
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const mInputRef = useRef<HTMLInputElement | null>(null);

  const orderedServices = useMemo(() => {
    const enabled = services.filter((item) => isServiceActive(item));
    const disabled = services.filter((item) => !isServiceActive(item));
    return [...enabled, ...disabled];
  }, [services]);

  const filteredServices = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return orderedServices;
    return orderedServices.filter((service) => {
      const hay =
        `${service.display_name} ${service.provider_key} ${service.base_url}`.toLowerCase();
      return hay.includes(q);
    });
  }, [orderedServices, query]);

  const selectedService = useMemo(
    () => services.find((service) => service.id === selectedServiceId) ?? null,
    [services, selectedServiceId],
  );

  useEffect(() => {
    if (services.length === 0) return;
    if (!selectedService) {
      onSelectService(orderedServices[0]?.id ?? '');
    }
  }, [services, selectedService, orderedServices, onSelectService]);

  useEffect(() => {
    setRevealKey(false);
    setHostDraft(selectedService?.base_url ?? '');
    setKindFilter('all');
    setSearchOpen(false);
    setMQuery('');
    setFilterOpen(false);
  }, [selectedService?.id, selectedService?.base_url]);

  // Deep link (?model=<id>): open the model drawer for the requested model.
  useEffect(() => {
    if (!pendingEditModelId) return;
    const target = models.find((model) => model.id === pendingEditModelId);
    if (target) {
      if (target.service_id !== selectedServiceId) {
        onSelectService(target.service_id);
      }
      setModelForm(buildModelFormFromDto(target, 'edit'));
      setDrawer('model');
    }
    onPendingEditHandled?.();
  }, [pendingEditModelId, models, selectedServiceId, onSelectService, onPendingEditHandled]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menu]);

  useEffect(() => {
    if (searchOpen) mInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (drawer) {
        closeDrawer();
      } else if (menu) {
        setMenu(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer, menu]);

  const serviceModels = useMemo(
    () => (selectedService ? models.filter((m) => m.service_id === selectedService.id) : []),
    [models, selectedService],
  );

  const kindCounts = useMemo(() => {
    const counts: Record<string, number> = { all: serviceModels.length };
    for (const model of serviceModels) {
      for (const kind of getModelKinds(model)) {
        counts[kind] = (counts[kind] ?? 0) + 1;
      }
    }
    return counts;
  }, [serviceModels]);

  const visibleModels = useMemo(() => {
    const q = mQuery.trim().toLowerCase();
    return serviceModels.filter((model) => {
      if (kindFilter !== 'all' && !getModelKinds(model).includes(kindFilter)) return false;
      if (!q) return true;
      const hay =
        `${model.name} ${model.display_name ?? ''} ${getModelGroupName(model)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [serviceModels, kindFilter, mQuery]);

  const groups = useMemo(() => groupModelsByGroup(visibleModels), [visibleModels]);

  const allGroupKeys = useMemo(
    () => groups.map((item) => `${selectedServiceId}:${item.group}`),
    [groups, selectedServiceId],
  );
  const allCollapsed = allGroupKeys.length > 0 && allGroupKeys.every((key) => collapsed.has(key));

  function closeDrawer() {
    setDrawer(null);
    setProviderForm(null);
    setModelForm(null);
    setApiOptForm(null);
    setKeyInput('');
  }

  function buildModelFormFromDto(model: ModelDto, mode: 'create' | 'edit'): ModelFormState {
    return {
      mode,
      id: mode === 'edit' ? model.id : null,
      serviceId: model.service_id,
      modelId: model.name,
      displayName: model.display_name ?? '',
      group: getModelGroupName(model),
      kinds: getModelKinds(model),
      caps: getModelCaps(model),
      contextWindow: model.context_window ? String(model.context_window) : '',
      maxOutput: model.max_output_tokens ? String(model.max_output_tokens) : '',
      inputPrice:
        Number(model.input_price_per_million ?? 0) > 0 ? String(model.input_price_per_million) : '',
      outputPrice:
        Number(model.output_price_per_million ?? 0) > 0
          ? String(model.output_price_per_million)
          : '',
      enabled: model.enabled,
      saving: false,
      error: '',
    };
  }

  function openCreateProvider() {
    setProviderForm({
      mode: 'create',
      serviceId: null,
      name: '',
      iface: 'openai',
      host: '',
      apiKey: '',
      saving: false,
      error: '',
    });
    setDrawer('provider');
  }

  function openEditProvider(service: ModelServiceDto) {
    setProviderForm({
      mode: 'edit',
      serviceId: service.id,
      name: service.display_name,
      iface: getServiceInterfaceType(service),
      host: service.base_url,
      apiKey: '',
      saving: false,
      error: '',
    });
    setDrawer('provider');
    setMenu(null);
  }

  function openCreateModel() {
    if (!selectedService) return;
    setModelForm({
      mode: 'create',
      id: null,
      serviceId: selectedService.id,
      modelId: '',
      displayName: '',
      group: '',
      kinds: ['text'],
      caps: [],
      contextWindow: '',
      maxOutput: '',
      inputPrice: '',
      outputPrice: '',
      enabled: true,
      saving: false,
      error: '',
    });
    setDrawer('model');
  }

  function openEditModel(model: ModelDto) {
    setModelForm(buildModelFormFromDto(model, 'edit'));
    setDrawer('model');
  }

  function openApiOptions() {
    if (!selectedService) return;
    setApiOptForm({
      timeout: selectedService.request_timeout_seconds
        ? String(selectedService.request_timeout_seconds)
        : '',
      headersText: formatCustomHeadersInput(selectedService.custom_headers),
      stream: selectedService.stream_enabled !== false,
      saving: false,
      error: '',
    });
    setDrawer('apiopt');
  }

  async function toggleServiceStatus(service: ModelServiceDto) {
    const nextStatus = isServiceActive(service) ? 'disabled' : 'active';
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      await refreshAll();
    } catch (error) {
      showToast(getApiErrorMessage(error, '更新服务商状态失败'), 'error');
    }
  }

  async function saveProvider() {
    if (!providerForm || providerForm.saving) return;
    const name = providerForm.name.trim();
    const host = normalizeBaseUrlInput(providerForm.host);
    const apiKey = providerForm.apiKey.trim();
    if (!name) {
      setProviderForm({ ...providerForm, error: '请填写服务商名称' });
      return;
    }
    if (!host) {
      setProviderForm({ ...providerForm, error: '请填写 API 地址' });
      return;
    }
    if (apiKey && (apiKey.length < 8 || /\s/.test(apiKey))) {
      setProviderForm({ ...providerForm, error: 'API 密钥至少 8 位且不能包含空白字符' });
      return;
    }
    setProviderForm({ ...providerForm, saving: true, error: '' });
    try {
      if (providerForm.mode === 'create') {
        const preset = findPresetByService({
          display_name: name,
          base_url: host,
          provider_key: name,
        });
        const providerKey = preset?.key ?? 'custom';
        const payload: Record<string, unknown> = {
          provider_key: providerKey,
          display_name: name,
          base_url: host,
          interface_type: providerForm.iface,
        };
        if (apiKey) payload.api_key = apiKey;
        await apiRequest<ModelServiceDto>('/api/v1/model-services', {
          method: 'POST',
          body: payload,
        });
        showToast(`已添加服务商「${name}」`, 'success');
      } else {
        const payload: Record<string, unknown> = {
          display_name: name,
          base_url: host,
          interface_type: providerForm.iface,
        };
        if (apiKey) payload.api_key = apiKey;
        await apiRequest<ModelServiceDto>(`/api/v1/model-services/${providerForm.serviceId}`, {
          method: 'PATCH',
          body: payload,
        });
        showToast('服务商已保存', 'success');
      }
      await refreshAll();
      closeDrawer();
    } catch (error) {
      setProviderForm((prev) =>
        prev
          ? { ...prev, saving: false, error: getApiErrorMessage(error, '保存服务商失败') }
          : prev,
      );
    }
  }

  async function saveModel() {
    if (!modelForm || modelForm.saving) return;
    const modelId = modelForm.modelId.trim();
    if (!modelId) {
      setModelForm({ ...modelForm, error: '请填写模型 ID' });
      return;
    }
    if (modelForm.kinds.length === 0) {
      setModelForm({ ...modelForm, error: '至少选择一个模型类型' });
      return;
    }
    const ctx = toOptionalNumber(modelForm.contextWindow);
    if (ctx === 'invalid') {
      setModelForm({ ...modelForm, error: '上下文窗口需为正整数或留空' });
      return;
    }
    const maxOut = toOptionalNumber(modelForm.maxOutput);
    if (maxOut === 'invalid') {
      setModelForm({ ...modelForm, error: '最大输出需为正整数或留空' });
      return;
    }
    const parsePrice = (raw: string): number | null => {
      const trimmed = raw.trim();
      if (!trimmed) return 0;
      const value = Number(trimmed);
      if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return null;
      return value;
    };
    const inputPrice = parsePrice(modelForm.inputPrice);
    const outputPrice = parsePrice(modelForm.outputPrice);
    if (inputPrice === null || outputPrice === null) {
      setModelForm({ ...modelForm, error: '单价需为 0 到 1000000 之间的数字（元 / 百万 token）' });
      return;
    }
    if (modelForm.mode === 'create') {
      const duplicated = models.some(
        (item) =>
          item.service_id === modelForm.serviceId &&
          item.name.toLowerCase() === modelId.toLowerCase(),
      );
      if (duplicated) {
        setModelForm({ ...modelForm, error: '模型 ID 已存在' });
        return;
      }
    }
    setModelForm({ ...modelForm, saving: true, error: '' });
    const capsPayload: Record<string, unknown> = { caps: modelForm.caps };
    try {
      if (modelForm.mode === 'create') {
        await apiRequest<ModelDto>('/api/v1/models', {
          method: 'POST',
          body: {
            service_id: modelForm.serviceId,
            name: modelId,
            display_name: modelForm.displayName.trim(),
            model_type: legacyModelTypeFromKinds(modelForm.kinds),
            model_group: modelForm.group.trim() || guessModelGroupFromName(modelId),
            model_kinds: modelForm.kinds,
            context_window: ctx,
            max_output_tokens: maxOut,
            capabilities: capsPayload,
            input_price_per_million: inputPrice,
            output_price_per_million: outputPrice,
          },
        });
        showToast('模型已添加', 'success');
      } else {
        const model = models.find((item) => item.id === modelForm.id);
        if (!model) throw new Error('missing model');
        const nextCaps: Record<string, unknown> = { ...model.capabilities, caps: modelForm.caps };
        await apiRequest<ModelDto>(`/api/v1/models/${model.id}`, {
          method: 'PATCH',
          body: {
            display_name: modelForm.displayName.trim(),
            model_group: modelForm.group.trim() || guessModelGroupFromName(model.name),
            model_kinds: modelForm.kinds,
            context_window: ctx,
            max_output_tokens: maxOut,
            capabilities: nextCaps,
            input_price_per_million: inputPrice,
            output_price_per_million: outputPrice,
            enabled: modelForm.enabled,
          },
        });
        showToast('模型已保存', 'success');
      }
      await refreshAll();
      closeDrawer();
    } catch (error) {
      setModelForm((prev) =>
        prev ? { ...prev, saving: false, error: getApiErrorMessage(error, '保存模型失败') } : prev,
      );
    }
  }

  async function saveApiOptions() {
    if (!apiOptForm || !selectedService || apiOptForm.saving) return;
    const timeout = toOptionalNumber(apiOptForm.timeout);
    if (timeout === 'invalid' || (timeout !== null && timeout > 600)) {
      setApiOptForm({ ...apiOptForm, error: '请求超时需为 1 到 600 之间的整数或留空' });
      return;
    }
    const headers = parseCustomHeadersInput(apiOptForm.headersText);
    if (!headers.ok) {
      setApiOptForm({ ...apiOptForm, error: headers.message });
      return;
    }
    setApiOptForm({ ...apiOptForm, saving: true, error: '' });
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${selectedService.id}`, {
        method: 'PATCH',
        body: {
          request_timeout_seconds: timeout,
          custom_headers: headers.headers,
          stream_enabled: apiOptForm.stream,
        },
      });
      showToast('API 选项已保存', 'success');
      await refreshAll();
      closeDrawer();
    } catch (error) {
      setApiOptForm((prev) =>
        prev
          ? { ...prev, saving: false, error: getApiErrorMessage(error, '保存 API 选项失败') }
          : prev,
      );
    }
  }

  async function restoreDefaultHost() {
    if (!selectedService) return;
    const preset = findPresetByService(selectedService);
    if (!preset) {
      showToast('该服务商未匹配到预设地址，请手动填写 API 地址', 'info');
      return;
    }
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${selectedService.id}`, {
        method: 'PATCH',
        body: { base_url: preset.baseUrl },
      });
      await refreshAll();
      showToast('已恢复默认地址', 'success');
    } catch (error) {
      showToast(getApiErrorMessage(error, '恢复默认地址失败'), 'error');
    }
  }

  async function commitHost() {
    if (!selectedService) return;
    const normalized = normalizeBaseUrlInput(hostDraft);
    if (!normalized || normalized === selectedService.base_url) {
      setHostDraft(selectedService.base_url);
      return;
    }
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${selectedService.id}`, {
        method: 'PATCH',
        body: { base_url: normalized },
      });
      await refreshAll();
      showToast('API 地址已保存', 'success');
    } catch (error) {
      setHostDraft(selectedService.base_url);
      showToast(getApiErrorMessage(error, '保存 API 地址失败'), 'error');
    }
  }

  async function runModelCheck() {
    if (!selectedService) return;
    const target = pickServiceTestTarget(selectedService.id, models, bindings);
    if (!target) {
      setCheck((prev) => ({
        ...prev,
        [selectedService.id]: { status: 'failed', text: '请先添加可用模型' },
      }));
      return;
    }
    setCheck((prev) => ({
      ...prev,
      [selectedService.id]: { status: 'busy', text: '检测中…' },
    }));
    try {
      const result = await apiRequest<{
        ok: boolean;
        latency_ms: number;
        message?: string | null;
      }>(`/api/v1/model-services/${selectedService.id}/test`, {
        method: 'POST',
        body: { model_id: target.id },
      });
      setCheck((prev) => ({
        ...prev,
        [selectedService.id]: result.ok
          ? { status: 'ok', text: `连接正常 ${Math.round(result.latency_ms ?? 0)}ms` }
          : { status: 'failed', text: result.message || '连接失败' },
      }));
      await refreshAll();
    } catch (error) {
      setCheck((prev) => ({
        ...prev,
        [selectedService.id]: { status: 'failed', text: getApiErrorMessage(error, '连接失败') },
      }));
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
      showToast(
        `已拉取 ${outcome.fetched_count} 个模型，新增 ${outcome.created_count} 个`,
        'success',
      );
      await refreshAll();
    } catch (error) {
      showToast(getApiErrorMessage(error, '拉取模型失败'), 'error');
    } finally {
      setFetching(false);
    }
  }

  async function addServiceKey() {
    if (!selectedService || keyBusy) return;
    const value = keyInput.trim();
    if (value.length < 8 || /\s/.test(value)) {
      showToast('API 密钥至少 8 位且不能包含空白字符', 'error');
      return;
    }
    setKeyBusy(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${selectedService.id}/keys`, {
        method: 'POST',
        body: { api_key: value },
      });
      setKeyInput('');
      await refreshAll();
      showToast('已新增 API 密钥', 'success');
    } catch (error) {
      showToast(getApiErrorMessage(error, '新增密钥失败'), 'error');
    } finally {
      setKeyBusy(false);
    }
  }

  async function toggleServiceKey(keyId: string, enabled: boolean) {
    if (!selectedService || keyBusy) return;
    setKeyBusy(true);
    try {
      await apiRequest<ModelServiceDto>(
        `/api/v1/model-services/${selectedService.id}/keys/${keyId}`,
        { method: 'PATCH', body: { enabled } },
      );
      await refreshAll();
    } catch (error) {
      showToast(getApiErrorMessage(error, '更新密钥失败'), 'error');
    } finally {
      setKeyBusy(false);
    }
  }

  async function removeServiceKey(keyId: string) {
    if (!selectedService || keyBusy) return;
    setKeyBusy(true);
    try {
      await apiRequest<ModelServiceDto>(
        `/api/v1/model-services/${selectedService.id}/keys/${keyId}`,
        { method: 'DELETE' },
      );
      await refreshAll();
      showToast('已删除密钥', 'success');
    } catch (error) {
      showToast(getApiErrorMessage(error, '删除密钥失败'), 'error');
    } finally {
      setKeyBusy(false);
    }
  }

  async function duplicateService(service: ModelServiceDto) {
    try {
      const payload: Record<string, unknown> = {
        provider_key: service.provider_key,
        display_name: `${service.display_name} 副本`.slice(0, 80),
        base_url: service.base_url,
        interface_type: getServiceInterfaceType(service),
      };
      await apiRequest<ModelServiceDto>('/api/v1/model-services', {
        method: 'POST',
        body: payload,
      });
      await refreshAll();
      showToast(`已创建「${service.display_name} 副本」`, 'success');
    } catch (error) {
      showToast(getApiErrorMessage(error, '复制服务商失败'), 'error');
    } finally {
      setMenu(null);
    }
  }

  const executeConfirm = useCallback(async () => {
    if (!confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      if (confirm.type === 'service') {
        await apiRequest(`/api/v1/model-services/${confirm.serviceId}`, { method: 'DELETE' });
        await refreshAll();
        showToast(`已删除服务商「${confirm.name}」`, 'success');
      } else if (confirm.type === 'model') {
        await apiRequest(`/api/v1/models/${confirm.id}`, { method: 'DELETE' });
        await refreshAll();
        showToast(`已删除模型「${confirm.name}」`, 'success');
      } else {
        let removed = 0;
        let blocked = 0;
        for (const id of confirm.modelIds ?? []) {
          try {
            await apiRequest(`/api/v1/models/${id}`, { method: 'DELETE' });
            removed += 1;
          } catch {
            blocked += 1;
          }
        }
        await refreshAll();
        if (blocked > 0) {
          showToast(`已移除 ${removed} 个模型，${blocked} 个仍被引用未删除`, 'warning');
        } else {
          showToast(`已移除分组「${confirm.name}」的 ${removed} 个模型`, 'success');
        }
      }
      setConfirm(null);
    } catch (error) {
      showToast(getApiErrorMessage(error, '删除失败'), 'error');
      setConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  }, [confirm, confirmBusy, refreshAll, showToast]);

  const checkState = selectedService ? check[selectedService.id] : undefined;
  const initialCheckText =
    selectedService?.last_test_status === 'ok'
      ? '连接正常'
      : selectedService && isTestStatusFailed(selectedService)
        ? '连接失败'
        : '未检测';
  const checkText = checkState?.text ?? initialCheckText;
  const checkTone =
    checkState?.status ??
    (selectedService && isTestStatusFailed(selectedService) ? 'failed' : 'idle');

  const keys = selectedService?.keys ?? [];

  return (
    <div className={styles.msc}>
      <aside className={styles.list} aria-label="服务商列表">
        <div className={styles.listHeader}>
          <div className={styles.searchBox}>
            <Icon name="search" size={15} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索服务商"
              aria-label="搜索服务商"
            />
            {query ? (
              <button
                type="button"
                className={styles.iconGhost}
                onClick={() => setQuery('')}
                aria-label="清空搜索"
              >
                <Icon name="x" size={14} />
              </button>
            ) : null}
          </div>
        </div>
        <div className={styles.listScroll}>
          {filteredServices.map((service) => {
            const active = isServiceActive(service);
            const selected = selectedServiceId === service.id;
            return (
              <div
                key={service.id}
                className={`${styles.listItem}${selected ? ` ${styles.listItemActive}` : ''}`}
                onClick={() => onSelectService(service.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectService(service.id);
                  }
                }}
              >
                <span className={`${styles.avatar}${active ? '' : ` ${styles.avatarOff}`}`}>
                  {getServiceAvatarText(service.display_name)}
                </span>
                <span className={styles.listName}>{service.display_name}</span>
                {active ? <span className={styles.statusDot} aria-label="已启用" /> : null}
                <button
                  type="button"
                  className={styles.moreBtn}
                  aria-label={`${service.display_name} 更多操作`}
                  onClick={(event) => {
                    event.stopPropagation();
                    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                    setMenu({ serviceId: service.id, x: rect.right + 6, y: rect.top });
                  }}
                >
                  <Icon name="more-horizontal" size={16} />
                </button>
              </div>
            );
          })}
          {filteredServices.length === 0 ? (
            <div className={styles.emptyList}>
              {services.length === 0 ? '还没有服务商' : '没有匹配的服务商'}
            </div>
          ) : null}
        </div>
        <div className={styles.listFooter}>
          <button type="button" className={styles.addBtn} onClick={openCreateProvider}>
            <Icon name="plus" size={15} />
            <span>添加服务商</span>
          </button>
        </div>
      </aside>

      <section className={styles.detail}>
        {selectedService ? (
          <>
            <header className={styles.detailHead}>
              <h2 className={styles.detailName}>{selectedService.display_name}</h2>
              <button
                type="button"
                className={styles.iconBtn}
                aria-label="API 选项"
                onClick={openApiOptions}
              >
                <Icon name="settings" size={16} />
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={isServiceActive(selectedService)}
                aria-label="启用服务商"
                className={`${styles.switch}${isServiceActive(selectedService) ? ` ${styles.switchOn}` : ''}`}
                onClick={() => void toggleServiceStatus(selectedService)}
              >
                <span className={styles.switchThumb} />
              </button>
            </header>

            <div className={styles.scroll}>
              <div className={styles.fieldBlock}>
                <div className={styles.blockTitleRow}>
                  <span className={styles.blockTitle}>API 密钥</span>
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() =>
                      showToast('请前往服务商控制台创建 API 密钥，再粘贴到此处或密钥列表', 'info')
                    }
                  >
                    获取 API 密钥
                  </button>
                </div>
                <div className={styles.inputRow}>
                  <div className={styles.inputGroup}>
                    <input
                      readOnly
                      type="text"
                      value={maskStoredKey(selectedService.api_key_last4, revealKey)}
                      aria-label="当前主密钥"
                    />
                    <button
                      type="button"
                      className={styles.inGroupBtn}
                      aria-label={revealKey ? '隐藏密钥尾号' : '显示密钥尾号'}
                      onClick={() => setRevealKey((prev) => !prev)}
                    >
                      <Icon name={revealKey ? 'eye-off' : 'eye'} size={16} />
                    </button>
                    {keys.length > 1 ? (
                      <span className={styles.keyCount}>+{keys.length - 1}</span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={styles.actBtn}
                    aria-label="密钥列表"
                    onClick={() => setDrawer('keys')}
                  >
                    <Icon name="key" size={16} />
                  </button>
                  <button
                    type="button"
                    className={styles.checkBtn}
                    onClick={() => void runModelCheck()}
                    disabled={checkTone === 'busy'}
                  >
                    <span>模型检测</span>
                    <span
                      className={`${styles.checkResult}${
                        checkTone === 'ok'
                          ? ` ${styles.checkOk}`
                          : checkTone === 'failed'
                            ? ` ${styles.checkFail}`
                            : ''
                      }`}
                    >
                      {checkText}
                    </span>
                  </button>
                </div>
              </div>

              <div className={styles.fieldBlock}>
                <div className={styles.blockTitleRow}>
                  <span className={styles.blockTitle}>API 地址</span>
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() =>
                      showToast(
                        '当前版本每个服务商维护一个 API 地址，可在齿轮中恢复默认地址',
                        'info',
                      )
                    }
                  >
                    添加端点
                  </button>
                </div>
                <div className={styles.inputRow}>
                  <div className={styles.inputGroup}>
                    <input
                      type="text"
                      value={hostDraft}
                      onChange={(event) => setHostDraft(event.target.value)}
                      onBlur={() => void commitHost()}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                      }}
                      placeholder="https://api.example.com/v1"
                      aria-label="API 地址"
                    />
                  </div>
                  <button
                    type="button"
                    className={styles.actBtn}
                    aria-label="API 选项"
                    onClick={openApiOptions}
                  >
                    <Icon name="settings" size={16} />
                  </button>
                </div>
              </div>

              <div className={styles.modelsSection}>
                <div className={styles.modelsHead}>
                  <div className={styles.modelsTitleGroup}>
                    <span className={styles.blockTitle}>模型</span>
                    <button
                      type="button"
                      className={styles.toolIconBtn}
                      aria-label="模型文档"
                      onClick={() =>
                        showToast('模型名称需与服务商文档中的模型 ID 保持一致', 'info')
                      }
                    >
                      <Icon name="file-text" size={16} />
                    </button>
                    <button
                      type="button"
                      className={styles.toolIconBtn}
                      aria-label={allCollapsed ? '展开全部' : '折叠全部'}
                      onClick={() => {
                        if (allCollapsed) {
                          setCollapsed(new Set());
                        } else {
                          setCollapsed(new Set(allGroupKeys));
                        }
                      }}
                    >
                      <Icon name="layers" size={16} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.toolIconBtn}${searchOpen ? ` ${styles.toolIconBtnOn}` : ''}`}
                      aria-label="搜索模型"
                      aria-pressed={searchOpen}
                      onClick={() => {
                        setSearchOpen((prev) => {
                          if (prev) setMQuery('');
                          return !prev;
                        });
                      }}
                    >
                      <Icon name="search" size={16} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.toolIconBtn}${filterOpen ? ` ${styles.toolIconBtnOn}` : ''}`}
                      aria-label="筛选模型类型"
                      aria-pressed={filterOpen}
                      onClick={() => setFilterOpen((prev) => !prev)}
                    >
                      <Icon name="funnel" size={16} />
                    </button>
                    {searchOpen ? (
                      <input
                        ref={mInputRef}
                        className={styles.compactSearch}
                        type="search"
                        value={mQuery}
                        onChange={(event) => setMQuery(event.target.value)}
                        placeholder="搜索模型"
                        aria-label="搜索模型"
                      />
                    ) : null}
                  </div>
                  <div className={styles.splitBtn}>
                    <button
                      type="button"
                      className={styles.splitMain}
                      onClick={() => void fetchModels()}
                      disabled={fetching}
                    >
                      <Icon name="refresh-cw" size={14} />
                      <span>{fetching ? '拉取中…' : '拉取模型'}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.splitPlus}
                      aria-label="添加模型"
                      onClick={openCreateModel}
                    >
                      <Icon name="plus" size={16} />
                    </button>
                  </div>
                </div>

                {filterOpen ? (
                  <div className={styles.filterTabs} role="tablist" aria-label="模型类型筛选">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={kindFilter === 'all'}
                      className={`${styles.filterTab}${kindFilter === 'all' ? ` ${styles.filterTabOn}` : ''}`}
                      onClick={() => setKindFilter('all')}
                    >
                      全部<span className={styles.filterCount}>{kindCounts.all ?? 0}</span>
                    </button>
                    {MODEL_KIND_OPTIONS.filter((option) => (kindCounts[option.value] ?? 0) > 0).map(
                      (option) => (
                        <button
                          key={option.value}
                          type="button"
                          role="tab"
                          aria-selected={kindFilter === option.value}
                          className={`${styles.filterTab}${kindFilter === option.value ? ` ${styles.filterTabOn}` : ''}`}
                          onClick={() => setKindFilter(option.value)}
                        >
                          {getModelKindLabel(option.value)}
                          <span className={styles.filterCount}>
                            {kindCounts[option.value] ?? 0}
                          </span>
                        </button>
                      ),
                    )}
                  </div>
                ) : null}

                <div className={styles.modelsWrap}>
                  {groups.length === 0 ? (
                    <div className={styles.emptyModels}>
                      {serviceModels.length === 0
                        ? '暂无模型，点击「+」手动添加，或先「拉取模型」'
                        : '没有匹配筛选条件的模型'}
                    </div>
                  ) : (
                    groups.map(({ group, models: groupModels }) => {
                      const collapseKey = `${selectedService.id}:${group}`;
                      const isCollapsed = collapsed.has(collapseKey);
                      return (
                        <div key={group} className={styles.groupCard}>
                          <div className={styles.groupHead}>
                            <button
                              type="button"
                              className={styles.groupToggle}
                              aria-expanded={!isCollapsed}
                              onClick={() =>
                                setCollapsed((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(collapseKey)) next.delete(collapseKey);
                                  else next.add(collapseKey);
                                  return next;
                                })
                              }
                            >
                              <Icon
                                name={isCollapsed ? 'chevron-right' : 'chevron-down'}
                                size={15}
                              />
                              <span>{group || '未分组'}</span>
                              <span className={styles.groupCount}>{groupModels.length}</span>
                            </button>
                            <button
                              type="button"
                              className={styles.rowAction}
                              aria-label={`移除分组 ${group || '未分组'}`}
                              onClick={() =>
                                setConfirm({
                                  type: 'group',
                                  id: group,
                                  serviceId: selectedService.id,
                                  name: group || '未分组',
                                  modelIds: groupModels.map((item) => item.id),
                                })
                              }
                            >
                              <Icon name="minus" size={15} />
                            </button>
                          </div>
                          {!isCollapsed ? (
                            <div>
                              {groupModels.map((model) => {
                                const caps = getModelCaps(model);
                                return (
                                  <div key={model.id} className={styles.modelRow}>
                                    <span className={styles.modelAvatar}>
                                      {Array.from(
                                        model.display_name || model.name,
                                      )[0]?.toUpperCase() ?? 'M'}
                                    </span>
                                    <span className={styles.modelName}>
                                      {model.display_name || model.name}
                                      {model.display_name ? (
                                        <span className={styles.modelIdHint}>{model.name}</span>
                                      ) : null}
                                    </span>
                                    <span className={styles.caps}>
                                      {caps.map((cap) => {
                                        const meta = CAP_META[cap as keyof typeof CAP_META];
                                        if (!meta) return null;
                                        const iconName = meta.icon as IconName;
                                        return (
                                          <span
                                            key={cap}
                                            className={`${styles.capBadge} ${styles[`cap_${cap}`] ?? ''}`}
                                            title={meta.label}
                                            aria-label={meta.label}
                                          >
                                            <Icon name={iconName} size={12} />
                                          </span>
                                        );
                                      })}
                                    </span>
                                    <button
                                      type="button"
                                      className={styles.rowAction}
                                      aria-label={`编辑模型 ${model.name}`}
                                      onClick={() => openEditModel(model)}
                                    >
                                      <Icon name="settings" size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      className={styles.rowAction}
                                      aria-label={`移除模型 ${model.name}`}
                                      onClick={() =>
                                        setConfirm({
                                          type: 'model',
                                          id: model.id,
                                          serviceId: model.service_id,
                                          name: model.display_name || model.name,
                                        })
                                      }
                                    >
                                      <Icon name="minus" size={15} />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className={styles.emptyDetail}>
            <p>还没有模型服务商，添加一个开始配置模型。</p>
            <button type="button" className={styles.addBtn} onClick={openCreateProvider}>
              <Icon name="plus" size={15} />
              <span>添加服务商</span>
            </button>
          </div>
        )}
      </section>

      {menu ? (
        <div
          ref={menuRef}
          className={styles.menu}
          style={{ left: menu.x, top: menu.y }}
          role="menu"
        >
          {(() => {
            const service = services.find((item) => item.id === menu.serviceId);
            if (!service) return null;
            return (
              <>
                <button type="button" role="menuitem" onClick={() => openEditProvider(service)}>
                  <Icon name="pencil" size={14} />
                  <span>编辑服务商</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void duplicateService(service)}
                >
                  <Icon name="copy" size={14} />
                  <span>复制服务商</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuDanger}
                  onClick={() => {
                    setConfirm({
                      type: 'service',
                      id: service.id,
                      serviceId: service.id,
                      name: service.display_name,
                    });
                    setMenu(null);
                  }}
                >
                  <Icon name="trash" size={14} />
                  <span>删除服务商</span>
                </button>
              </>
            );
          })()}
        </div>
      ) : null}

      {drawer ? (
        <>
          <div className={styles.scrim} onClick={closeDrawer} aria-hidden="true" />
          <aside
            className={styles.drawer}
            role="dialog"
            aria-modal="true"
            aria-label={
              drawer === 'provider'
                ? providerForm?.mode === 'edit'
                  ? '编辑服务商'
                  : '添加服务商'
                : drawer === 'model'
                  ? modelForm?.mode === 'edit'
                    ? '编辑模型'
                    : '添加模型'
                  : drawer === 'apiopt'
                    ? 'API 选项'
                    : 'API 密钥'
            }
          >
            <header className={styles.drawerHead}>
              <h3>
                {drawer === 'provider'
                  ? providerForm?.mode === 'edit'
                    ? '编辑服务商'
                    : '添加服务商'
                  : drawer === 'model'
                    ? modelForm?.mode === 'edit'
                      ? '编辑模型'
                      : '添加模型'
                    : drawer === 'apiopt'
                      ? 'API 选项'
                      : 'API 密钥'}
              </h3>
              <button
                type="button"
                className={styles.iconBtn}
                aria-label="关闭"
                onClick={closeDrawer}
              >
                <Icon name="x" size={16} />
              </button>
            </header>

            {drawer === 'provider' && providerForm ? (
              <>
                <div className={styles.drawerBody}>
                  <label className={styles.field}>
                    <span>名称</span>
                    <input
                      type="text"
                      value={providerForm.name}
                      maxLength={80}
                      onChange={(event) =>
                        setProviderForm({ ...providerForm, name: event.target.value, error: '' })
                      }
                      placeholder="例如 DeepSeek"
                    />
                  </label>
                  <div className={styles.field}>
                    <span>接口类型</span>
                    <div className={styles.chips}>
                      {SERVICE_INTERFACE_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={`${styles.chip}${providerForm.iface === option.value ? ` ${styles.chipOn}` : ''}`}
                          aria-pressed={providerForm.iface === option.value}
                          onClick={() => setProviderForm({ ...providerForm, iface: option.value })}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className={styles.field}>
                    <span>API 地址</span>
                    <input
                      type="text"
                      value={providerForm.host}
                      onChange={(event) =>
                        setProviderForm({ ...providerForm, host: event.target.value, error: '' })
                      }
                      placeholder="https://api.example.com/v1"
                    />
                  </label>
                  <label className={styles.field}>
                    <span>API 密钥</span>
                    <input
                      type="password"
                      autoComplete="off"
                      value={providerForm.apiKey}
                      onChange={(event) =>
                        setProviderForm({ ...providerForm, apiKey: event.target.value, error: '' })
                      }
                      placeholder={
                        providerForm.mode === 'edit'
                          ? '留空保持不变；填写则替换为单条新密钥'
                          : '可留空，稍后在密钥列表补充'
                      }
                    />
                  </label>
                  {providerForm.error ? (
                    <p className={styles.formError}>{providerForm.error}</p>
                  ) : null}
                </div>
                <footer className={styles.drawerFoot}>
                  <button type="button" className={styles.btnGhost} onClick={closeDrawer}>
                    取消
                  </button>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={providerForm.saving}
                    onClick={() => void saveProvider()}
                  >
                    {providerForm.saving ? '保存中…' : '保存'}
                  </button>
                </footer>
              </>
            ) : null}

            {drawer === 'model' && modelForm ? (
              <>
                <div className={styles.drawerBody}>
                  <label className={styles.field}>
                    <span>模型 ID</span>
                    <input
                      type="text"
                      value={modelForm.modelId}
                      disabled={modelForm.mode === 'edit'}
                      onChange={(event) =>
                        setModelForm({ ...modelForm, modelId: event.target.value, error: '' })
                      }
                      placeholder="例如：deepseek-chat"
                    />
                  </label>
                  <label className={styles.field}>
                    <span>显示名称</span>
                    <input
                      type="text"
                      value={modelForm.displayName}
                      onChange={(event) =>
                        setModelForm({ ...modelForm, displayName: event.target.value, error: '' })
                      }
                      placeholder="留空则同模型 ID"
                    />
                  </label>
                  <label className={styles.field}>
                    <span>模型组</span>
                    <input
                      type="text"
                      value={modelForm.group}
                      onChange={(event) =>
                        setModelForm({ ...modelForm, group: event.target.value, error: '' })
                      }
                      placeholder="例如：deepseek / qwen / baai"
                    />
                    <span className={styles.hint}>列表按此分组显示；留空按模型 ID 推断。</span>
                  </label>
                  <div className={styles.field}>
                    <span>模型类型</span>
                    <div className={styles.chips}>
                      {MODEL_KIND_OPTIONS.map((option) => {
                        const on = modelForm.kinds.includes(option.value);
                        return (
                          <button
                            key={option.value}
                            type="button"
                            className={`${styles.chip}${on ? ` ${styles.chipOn}` : ''}`}
                            aria-pressed={on}
                            onClick={() =>
                              setModelForm({
                                ...modelForm,
                                kinds: on
                                  ? modelForm.kinds.filter((item) => item !== option.value)
                                  : [...modelForm.kinds, option.value],
                                error: '',
                              })
                            }
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className={styles.field}>
                    <span>能力与模态</span>
                    <div className={styles.chips}>
                      {MODEL_CAP_OPTIONS.map((option) => {
                        const on = modelForm.caps.includes(option.value);
                        return (
                          <button
                            key={option.value}
                            type="button"
                            className={`${styles.chip}${on ? ` ${styles.chipOn}` : ''}`}
                            aria-pressed={on}
                            onClick={() =>
                              setModelForm({
                                ...modelForm,
                                caps: on
                                  ? modelForm.caps.filter((item) => item !== option.value)
                                  : [...modelForm.caps, option.value],
                              })
                            }
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className={styles.fieldGrid}>
                    <label className={styles.field}>
                      <span>上下文窗口</span>
                      <input
                        type="number"
                        min={1}
                        value={modelForm.contextWindow}
                        onChange={(event) =>
                          setModelForm({
                            ...modelForm,
                            contextWindow: event.target.value,
                            error: '',
                          })
                        }
                        placeholder="131072"
                      />
                    </label>
                    <label className={styles.field}>
                      <span>最大输出</span>
                      <input
                        type="number"
                        min={1}
                        value={modelForm.maxOutput}
                        onChange={(event) =>
                          setModelForm({ ...modelForm, maxOutput: event.target.value, error: '' })
                        }
                        placeholder="8192"
                      />
                    </label>
                  </div>
                  <div className={styles.fieldGrid}>
                    <label className={styles.field}>
                      <span>输入单价（元/百万）</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={modelForm.inputPrice}
                        onChange={(event) =>
                          setModelForm({ ...modelForm, inputPrice: event.target.value, error: '' })
                        }
                        placeholder="2.00"
                      />
                    </label>
                    <label className={styles.field}>
                      <span>输出单价（元/百万）</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={modelForm.outputPrice}
                        onChange={(event) =>
                          setModelForm({ ...modelForm, outputPrice: event.target.value, error: '' })
                        }
                        placeholder="8.00"
                      />
                    </label>
                  </div>
                  {modelForm.mode === 'edit' ? (
                    <div className={styles.field}>
                      <span>启用状态</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={modelForm.enabled}
                        aria-label="启用模型"
                        className={`${styles.switch}${modelForm.enabled ? ` ${styles.switchOn}` : ''}`}
                        onClick={() => setModelForm({ ...modelForm, enabled: !modelForm.enabled })}
                      >
                        <span className={styles.switchThumb} />
                      </button>
                    </div>
                  ) : null}
                  {modelForm.error ? <p className={styles.formError}>{modelForm.error}</p> : null}
                </div>
                <footer className={styles.drawerFoot}>
                  <button type="button" className={styles.btnGhost} onClick={closeDrawer}>
                    取消
                  </button>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={modelForm.saving}
                    onClick={() => void saveModel()}
                  >
                    {modelForm.saving ? '保存中…' : '保存'}
                  </button>
                </footer>
              </>
            ) : null}

            {drawer === 'apiopt' && apiOptForm ? (
              <>
                <div className={styles.drawerBody}>
                  <label className={styles.field}>
                    <span>请求超时（秒）</span>
                    <input
                      type="number"
                      min={1}
                      max={600}
                      value={apiOptForm.timeout}
                      onChange={(event) =>
                        setApiOptForm({ ...apiOptForm, timeout: event.target.value, error: '' })
                      }
                      placeholder="120"
                    />
                    <span className={styles.hint}>留空则使用客户端默认值（最多 600 秒）。</span>
                  </label>
                  <label className={styles.field}>
                    <span>自定义请求头（JSON）</span>
                    <textarea
                      rows={5}
                      value={apiOptForm.headersText}
                      onChange={(event) =>
                        setApiOptForm({ ...apiOptForm, headersText: event.target.value, error: '' })
                      }
                      placeholder={'{\n  "X-Custom-Header": "value"\n}'}
                    />
                  </label>
                  <div className={styles.field}>
                    <span>流式响应</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={apiOptForm.stream}
                      aria-label="流式响应"
                      className={`${styles.switch}${apiOptForm.stream ? ` ${styles.switchOn}` : ''}`}
                      onClick={() => setApiOptForm({ ...apiOptForm, stream: !apiOptForm.stream })}
                    >
                      <span className={styles.switchThumb} />
                    </button>
                    <span className={styles.hint}>
                      关闭后对话请求回退为非流式 JSON，等待完整回答后一次返回。
                    </span>
                  </div>
                  <div className={styles.field}>
                    <span>API 地址</span>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      onClick={() => void restoreDefaultHost()}
                    >
                      <Icon name="rotate-ccw" size={14} />
                      <span>恢复默认地址</span>
                    </button>
                  </div>
                  {apiOptForm.error ? <p className={styles.formError}>{apiOptForm.error}</p> : null}
                </div>
                <footer className={styles.drawerFoot}>
                  <button type="button" className={styles.btnGhost} onClick={closeDrawer}>
                    取消
                  </button>
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={apiOptForm.saving}
                    onClick={() => void saveApiOptions()}
                  >
                    {apiOptForm.saving ? '保存中…' : '保存'}
                  </button>
                </footer>
              </>
            ) : null}

            {drawer === 'keys' && selectedService ? (
              <>
                <div className={styles.drawerBody}>
                  {keys.length === 0 ? (
                    <div className={styles.emptyModels}>尚未配置 API 密钥</div>
                  ) : (
                    keys.map((key) => (
                      <div key={key.id} className={styles.keyRow}>
                        <span className={styles.keyMask}>••••••••••••{key.api_key_last4}</span>
                        <span
                          className={`${styles.keyTag}${key.enabled ? ` ${styles.keyTagOn}` : ''}`}
                        >
                          {key.enabled ? '启用' : '已停用'}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={key.enabled}
                          aria-label={`切换密钥尾号 ${key.api_key_last4}`}
                          className={`${styles.switch}${key.enabled ? ` ${styles.switchOn}` : ''}`}
                          disabled={keyBusy}
                          onClick={() => void toggleServiceKey(key.id, !key.enabled)}
                        >
                          <span className={styles.switchThumb} />
                        </button>
                        <button
                          type="button"
                          className={styles.rowAction}
                          aria-label={`删除密钥尾号 ${key.api_key_last4}`}
                          disabled={keyBusy}
                          onClick={() => void removeServiceKey(key.id)}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                    ))
                  )}
                  <div className={styles.keyAddRow}>
                    <input
                      type="password"
                      autoComplete="off"
                      value={keyInput}
                      onChange={(event) => setKeyInput(event.target.value)}
                      placeholder="粘贴新的 API 密钥"
                      aria-label="新的 API 密钥"
                    />
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={keyBusy}
                      onClick={() => void addServiceKey()}
                    >
                      新增密钥
                    </button>
                  </div>
                </div>
                <footer className={styles.drawerFoot}>
                  <button type="button" className={styles.btnGhost} onClick={closeDrawer}>
                    关闭
                  </button>
                </footer>
              </>
            ) : null}
          </aside>
        </>
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.type === 'service'
            ? `删除服务商「${confirm.name}」？`
            : confirm?.type === 'model'
              ? `删除模型「${confirm.name}」？`
              : `移除分组「${confirm?.name ?? ''}」的模型？`
        }
        description={
          confirm?.type === 'service'
            ? '将同时删除该服务商下的模型；若存在默认绑定或知识库引用，服务端会阻止删除并保留配置。'
            : confirm?.type === 'model'
              ? '若模型仍被默认绑定或知识库引用，服务端会阻止删除并保留记录。'
              : '将逐个删除该分组下的模型；仍被默认绑定或知识库引用的模型会被保留。'
        }
        confirmLabel={
          confirm?.type === 'service'
            ? '删除服务商'
            : confirm?.type === 'model'
              ? '删除模型'
              : '移除模型'
        }
        danger
        busy={confirmBusy}
        onConfirm={() => void executeConfirm()}
        onCancel={() => {
          if (confirmBusy) return;
          setConfirm(null);
        }}
      />
    </div>
  );
}
