'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { ProviderBrandIcon } from '@/components/model/provider_brand_icon';
import { ConfirmDialog } from '@/components/ui/confirm_dialog';
import { Modal } from '@/components/ui/modal';
import { PageErrorState } from '@/components/ui/page_error_state';
import { useToast } from '@/components/ui/toast';
import {
  AI_PROVIDER_PRESETS,
  BINDING_ROLE_META,
  BINDING_ROLE_ORDER,
  DEFAULT_BINDINGS,
  DEFAULT_MODEL_CARDS,
  buildCreateServicePayload,
  buildUpdateServicePayload,
  findPresetByService,
  formatServiceOptionLabel,
  getBrandKeyForProvider,
  getBrandKeyForService,
  getMissingPresetModels,
  getModelPresetPlaceholder,
  getModelTypeHint,
  getModelTypeLabel,
  getModelTypeSubLabel,
  getPresetByKey,
  getPresetKeyByBaseUrl,
  getProviderInitial,
  getProviderTone,
  getServiceModels,
  getServiceVerificationLabel,
  groupServicesByEnabled,
  hasFormErrors,
  isModelDefaultForAnyBinding,
  isServiceActive,
  isTestStatusFailed,
  formatPriceInput,
  maskApiKeyTail,
  normalizeBindings,
  parsePriceInputs,
  pickServiceTestTarget,
  validateModelForm,
  validateServiceForm,
} from '@/lib/ui/ai_services';
import type {
  BindingKey,
  ConnectionTestResultDto,
  ModelBindingsDto,
  ModelDto,
  ModelServiceDto,
  ModelType,
  ServiceFormErrors,
  ServiceFormValues,
} from '@/lib/ui/ai_services';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';

type ViewMode = 'service' | 'default';
type MessageTone = 'ok' | 'err' | 'testing';

interface ViewMessage {
  kind: MessageTone;
  text: string;
}

interface ScopedMessage extends ViewMessage {
  serviceId: string;
}

interface ModelEditorState {
  mode: 'create' | 'edit';
  id: string | null;
  serviceId: string;
  modelType: ModelType;
  name: string;
  /** 输入单价（元 / 百万 token），空串表示未填写（按 0 处理）。 */
  inputPrice: string;
  /** 输出单价（元 / 百万 token），仅对话模型可填。 */
  outputPrice: string;
  lockedService: boolean;
  bindKey: BindingKey | null;
}

type ConfirmState =
  | { type: 'delete_service'; id: string; name: string }
  | { type: 'disable_service'; id: string; name: string }
  | { type: 'clear_config' }
  | { type: 'delete_model'; id: string; name: string };

const EMPTY_SERVICE_FORM: ServiceFormValues = {
  presetKey: '',
  name: '',
  apiKey: '',
  baseUrl: '',
};

const PAGE_SIZE = 100;

function detailedErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const details = error.details as { issues?: unknown } | undefined;
    const issues = details?.issues;
    if (Array.isArray(issues) && issues.length > 0) {
      const first = issues[0] as { message?: unknown };
      if (typeof first?.message === 'string' && first.message.trim()) {
        return first.message;
      }
    }
    if (error.code === 'MODEL_IN_USE') {
      return error.message || '该资源正被默认绑定或知识库引用，无法删除';
    }
    return getApiErrorMessage(error, fallback);
  }
  return getApiErrorMessage(error, fallback);
}

function serviceHaystack(service: ModelServiceDto): string {
  return `${service.display_name} ${service.provider_key} ${service.base_url} ${service.api_key_last4}`.toLowerCase();
}

function modelHaystack(model: ModelDto, serviceName: string, verified: boolean): string {
  return [
    model.name,
    getModelTypeLabel(model.model_type),
    getModelTypeSubLabel(model.model_type),
    serviceName,
    verified ? '已验证' : '未验证',
  ]
    .join(' ')
    .toLowerCase();
}

function presetHaystack(key: string): string {
  const preset = getPresetByKey(key);
  if (!preset) return key;
  return `${key} ${preset.label} ${preset.name} ${preset.keywords} ${preset.baseUrl}`.toLowerCase();
}

function MessageBanner({ message, id }: { message: ViewMessage | null; id?: string }) {
  if (!message) return null;
  const iconName: IconName =
    message.kind === 'ok'
      ? 'circle-check'
      : message.kind === 'testing'
        ? 'refresh-cw'
        : 'circle-alert';
  return (
    <div className={`fg-ai-testmsg ${message.kind}`} id={id} role="status">
      <Icon name={iconName} size={15} />
      <span>{message.text}</span>
    </div>
  );
}

/** Model services workspace backed by real model-service, model and binding APIs. */
export function AiServicesClient() {
  const router = useRouter();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [services, setServices] = useState<ModelServiceDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [bindings, setBindings] = useState<ModelBindingsDto>(DEFAULT_BINDINGS);
  const [view, setView] = useState<ViewMode>('service');
  const [selectedId, setSelectedId] = useState('');
  const [mobileDetail, setMobileDetail] = useState(false);
  const [serviceQuery, setServiceQuery] = useState('');

  const [serviceEditId, setServiceEditId] = useState<'new' | string | null>(null);
  const [addPickerOpen, setAddPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [serviceForm, setServiceForm] = useState<ServiceFormValues>(EMPTY_SERVICE_FORM);
  const [serviceErrors, setServiceErrors] = useState<ServiceFormErrors>({});
  const [serviceMessage, setServiceMessage] = useState<ViewMessage | null>(null);
  const [listMessage, setListMessage] = useState<ScopedMessage | null>(null);
  const [serviceSaving, setServiceSaving] = useState(false);
  const [apiKeyVisible, setApiKeyVisible] = useState(false);
  const [testingServiceId, setTestingServiceId] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  const [modelQuery, setModelQuery] = useState('');
  const [modelTypeFilter, setModelTypeFilter] = useState<'all' | ModelType>('all');
  const [modelServiceFilter, setModelServiceFilter] = useState<'all' | string>('all');
  const [modelEditor, setModelEditor] = useState<ModelEditorState | null>(null);
  const [modelErrors, setModelErrors] = useState<{ serviceId?: string; name?: string }>({});
  const [modelMessage, setModelMessage] = useState<ViewMessage | null>(null);
  const [modelSaving, setModelSaving] = useState(false);
  const [modelNotice, setModelNotice] = useState<ViewMessage | null>(null);
  const [syncBusyScope, setSyncBusyScope] = useState<string | null>(null);

  const [bindingBusy, setBindingBusy] = useState<BindingKey | null>(null);
  const [bindingError, setBindingError] = useState<{ key: BindingKey; message: string } | null>(
    null,
  );
  const [temperature, setTemperature] = useState('0.2');
  const [temperatureDirty, setTemperatureDirty] = useState(false);
  const [temperatureNotice, setTemperatureNotice] = useState('');

  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  /**
   * 停用被拦截时的引用明细：默认绑定键与知识库。服务端 409 或预检查接口都会写入，
   * 页面据此在详情面板说明“为什么不能停用”并给出解除入口。
   */
  /** 模型删除被引用拦截时的明细，与服务商停用同一套“先解释再给出口”的做法。 */
  const [modelBlock, setModelBlock] = useState<{
    modelId: string;
    modelName: string;
    bindingKeys: string[];
    knowledgeBases: Array<{ id: string; name: string }>;
  } | null>(null);
  const [serviceBlock, setServiceBlock] = useState<{
    serviceId: string;
    bindingKeys: string[];
    knowledgeBases: Array<{ id: string; name: string }>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const refreshSeqRef = useRef(0);
  const testingGateRef = useRef(false);
  const serviceSavingRef = useRef(false);
  const modelSavingRef = useRef(false);
  const confirmBusyRef = useRef(false);
  const syncGateRef = useRef<string | null>(null);

  const refreshAll = useCallback(async (): Promise<{
    services: ModelServiceDto[];
    models: ModelDto[];
    bindings: ModelBindingsDto;
  } | null> => {
    const seq = ++refreshSeqRef.current;
    const [nextServices, nextModels, rawBindings] = await Promise.all([
      apiRequest<ModelServiceDto[]>(`/api/v1/model-services?page=1&page_size=${PAGE_SIZE}`),
      apiRequest<ModelDto[]>(`/api/v1/models?page=1&page_size=${PAGE_SIZE}`),
      apiRequest<Partial<ModelBindingsDto>>('/api/v1/model-bindings'),
    ]);
    if (seq !== refreshSeqRef.current) return null;
    const nextBindings = normalizeBindings(rawBindings);
    setServices(nextServices);
    setModels(nextModels);
    setBindings(nextBindings);
    setSelectedId((current) =>
      current && nextServices.some((service) => service.id === current)
        ? current
        : (nextServices[0]?.id ?? ''),
    );
    return { services: nextServices, models: nextModels, bindings: nextBindings };
  }, []);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const result = await refreshAll();
      if (!result) return;
      if (result.services.length === 0) {
        setMobileDetail(true);
      }
    } catch (error) {
      setLoadError(detailedErrorMessage(error, '加载模型服务失败，请稍后重试'));
    } finally {
      setLoading(false);
    }
  }, [refreshAll]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadInitial(), 0);
    return () => window.clearTimeout(timer);
  }, [loadInitial]);

  const selectedService = useMemo(
    () => services.find((service) => service.id === selectedId) ?? null,
    [services, selectedId],
  );
  const editingService = useMemo(
    () =>
      serviceEditId && serviceEditId !== 'new'
        ? (services.find((service) => service.id === serviceEditId) ?? null)
        : null,
    [services, serviceEditId],
  );
  const hasAnyServices = services.length > 0;

  const chatBindingModel = useMemo(() => {
    const id = bindings.chat;
    return id ? (models.find((model) => model.id === id) ?? null) : null;
  }, [bindings.chat, models]);
  const hasPartialConfiguration =
    !chatBindingModel && BINDING_ROLE_ORDER.some((key) => Boolean(bindings[key]));
  const statusText = chatBindingModel ? '已配置' : hasPartialConfiguration ? '部分配置' : '未连接';
  const summaryText = `${statusText} · ${
    hasAnyServices ? `${services.length} 个服务 · ${models.length} 个模型` : '尚未配置'
  }`;

  const resetTransientEditors = useCallback(() => {
    setServiceEditId(null);
    setServiceErrors({});
    setServiceMessage(null);
    setApiKeyVisible(false);
    setModelEditor(null);
    setModelErrors({});
    setModelMessage(null);
    setModelNotice(null);
    setListMessage(null);
  }, []);

  const openServiceView = useCallback(() => {
    resetTransientEditors();
    setView('service');
    setServiceQuery('');
    setModelQuery('');
    setModelTypeFilter('all');
    setModelServiceFilter('all');
    setMobileDetail(services.length === 0);
  }, [resetTransientEditors, services.length]);

  const openDefaultView = useCallback(() => {
    resetTransientEditors();
    setView('default');
    setServiceQuery('');
    setModelQuery('');
    setModelTypeFilter('all');
    setModelServiceFilter('all');
    setMobileDetail(true);
  }, [resetTransientEditors]);

  const openUsageView = useCallback(() => {
    resetTransientEditors();
    router.push('/usage');
  }, [resetTransientEditors, router]);

  const mobileBack = useCallback(() => {
    resetTransientEditors();
    if (view !== 'service') {
      setView('service');
    }
    setMobileDetail(false);
  }, [resetTransientEditors, view]);

  const selectService = useCallback(
    (id: string) => {
      if (!services.some((service) => service.id === id)) return;
      resetTransientEditors();
      setAddPickerOpen(false);
      setView('service');
      setSelectedId(id);
      setMobileDetail(true);
      setServiceQuery('');
      setModelQuery('');
      setModelTypeFilter('all');
      setModelServiceFilter('all');
    },
    [resetTransientEditors, services],
  );

  const startAddService = useCallback(() => {
    resetTransientEditors();
    setView('service');
    setMobileDetail(true);
    setServiceEditId(null);
    setPickerQuery('');
    setAddPickerOpen(true);
  }, [resetTransientEditors]);

  const startEditService = useCallback(
    (service: ModelServiceDto) => {
      resetTransientEditors();
      setView('service');
      setSelectedId(service.id);
      setMobileDetail(true);
      const preset = findPresetByService(service);
      setServiceEditId(service.id);
      setServiceForm({
        presetKey: preset?.key ?? '',
        name: service.display_name,
        apiKey: '',
        baseUrl: service.base_url,
      });
    },
    [resetTransientEditors],
  );

  const cancelServiceEdit = useCallback(() => {
    setServiceEditId(null);
    setAddPickerOpen(false);
    setServiceErrors({});
    setServiceMessage(null);
    setApiKeyVisible(false);
    if (!hasAnyServices) setMobileDetail(true);
  }, [hasAnyServices]);

  const applyPreset = useCallback(
    (key: string) => {
      const preset = getPresetByKey(key);
      if (!preset) return;
      const hadKey = serviceForm.apiKey.trim().length > 0;
      const currentName = serviceForm.name.trim();
      const wasPresetName =
        !currentName || AI_PROVIDER_PRESETS.some((item) => item.name === currentName);
      setServiceForm({
        presetKey: preset.key,
        name: wasPresetName ? preset.name : serviceForm.name,
        apiKey: '',
        baseUrl: preset.baseUrl,
      });
      setServiceErrors({});
      setServiceMessage(null);
      setApiKeyVisible(false);
      if (hadKey) {
        showToast('已切换服务商并清空原 API Key，请重新填写', 'warning');
      }
    },
    [serviceForm, showToast],
  );

  const startCustomService = useCallback(() => {
    setServiceForm({
      presetKey: '',
      name: '',
      apiKey: '',
      baseUrl: '',
    });
    setServiceErrors({});
    setServiceMessage(null);
    setApiKeyVisible(false);
    if (serviceForm.apiKey.trim()) {
      showToast('已切换到自定义服务商，原 API Key 已清空', 'warning');
    }
  }, [serviceForm.apiKey, showToast]);

  const onServiceBaseUrlChange = useCallback((value: string) => {
    setServiceForm((previous) => ({
      ...previous,
      baseUrl: value,
      presetKey: getPresetKeyByBaseUrl(value),
    }));
    setServiceErrors((previous) => ({ ...previous, baseUrl: undefined }));
    setServiceMessage(null);
  }, []);

  const checkServiceDraft = useCallback(() => {
    setServiceMessage({
      kind: 'err',
      text: '请先保存服务并添加模型，再在服务详情中点击「检查」测试真实连接。',
    });
  }, []);

  const saveService = useCallback(async () => {
    if (serviceSavingRef.current) return;
    const editing = Boolean(editingService);
    const validation = validateServiceForm(serviceForm, {
      editing,
      existingLast4: editingService?.api_key_last4 ?? null,
    });
    setServiceErrors(validation.errors);
    if (hasFormErrors(validation.errors)) {
      const firstError = validation.errors.baseUrl || validation.errors.apiKey || '请检查填写内容';
      setServiceMessage({ kind: 'err', text: firstError });
      return;
    }
    if (editing && editingService) {
      const patch = buildUpdateServicePayload(
        editingService,
        serviceForm,
        editingService.api_key_last4,
      );
      if (Object.keys(patch).length === 0) {
        setServiceEditId(null);
        setServiceErrors({});
        setServiceMessage(null);
        setApiKeyVisible(false);
        setServiceMessage({ kind: 'ok', text: '没有需要保存的修改' });
        return;
      }
      serviceSavingRef.current = true;
      setServiceSaving(true);
      setServiceMessage(null);
      try {
        await apiRequest<ModelServiceDto>(`/api/v1/model-services/${editingService.id}`, {
          method: 'PATCH',
          body: patch,
        });
        await refreshAll();
        setServiceEditId(null);
        setApiKeyVisible(false);
        setServiceMessage(null);
        showToast('服务已保存');
      } catch (error) {
        const message = detailedErrorMessage(error, '保存模型服务失败');
        setServiceMessage({ kind: 'err', text: message });
      } finally {
        serviceSavingRef.current = false;
        setServiceSaving(false);
      }
      return;
    }

    const payload = buildCreateServicePayload(serviceForm);
    serviceSavingRef.current = true;
    setServiceSaving(true);
    setServiceMessage(null);
    let created: ModelServiceDto | null = null;
    const createdModels: ModelDto[] = [];
    const syncFailures: string[] = [];
    let bindWarning = '';
    try {
      created = await apiRequest<ModelServiceDto>('/api/v1/model-services', {
        method: 'POST',
        body: payload,
      });
      const preset = findPresetByService(created);
      if (preset) {
        for (const presetModel of preset.models) {
          try {
            const model = await apiRequest<ModelDto>('/api/v1/models', {
              method: 'POST',
              body: {
                service_id: created.id,
                name: presetModel.name,
                model_type: presetModel.type,
              },
            });
            createdModels.push(model);
          } catch (error) {
            syncFailures.push(`${presetModel.name}（${detailedErrorMessage(error, '创建失败')}）`);
          }
        }
      }
      const latest = await refreshAll();
      if (latest && created) {
        const nextBindings: ModelBindingsDto = { ...latest.bindings };
        let bindingsChanged = false;
        for (const model of createdModels) {
          if (model.model_type === 'embedding' && !nextBindings.embedding) {
            nextBindings.embedding = model.id;
            bindingsChanged = true;
          }
          if (model.model_type === 'chat' && !nextBindings.chat) {
            nextBindings.chat = model.id;
            bindingsChanged = true;
          }
        }
        if (bindingsChanged) {
          try {
            const savedBindings = await apiRequest<Partial<ModelBindingsDto>>(
              '/api/v1/model-bindings',
              {
                method: 'PUT',
                body: nextBindings,
              },
            );
            setBindings(normalizeBindings(savedBindings));
          } catch (error) {
            bindWarning = `自动绑定默认模型失败：${detailedErrorMessage(error, '绑定失败')}`;
          }
        }
      }
      if (created) {
        setSelectedId(created.id);
        setView('service');
        setMobileDetail(true);
      }
      setServiceEditId(null);
      setServiceQuery('');
      setApiKeyVisible(false);
      setServiceForm(EMPTY_SERVICE_FORM);
      setModelQuery('');
      setModelTypeFilter('all');
      setModelServiceFilter('all');
      const partial = [
        bindWarning,
        syncFailures.length > 0
          ? `${syncFailures.length} 个推荐模型同步失败：${syncFailures.join('、')}`
          : '',
      ].filter(Boolean);
      if (partial.length > 0) {
        setListMessage({
          serviceId: created?.id ?? '',
          kind: 'err',
          text: `服务已保存，但${partial.join('；')}`,
        });
      } else if (createdModels.length > 0) {
        showToast(`已保存服务，并同步 ${createdModels.length} 个推荐模型`);
      } else if (created) {
        showToast('服务已保存，可继续为它添加模型');
      }
    } catch (error) {
      const message = detailedErrorMessage(error, '保存模型服务失败');
      setServiceMessage({ kind: 'err', text: message });
    } finally {
      serviceSavingRef.current = false;
      setServiceSaving(false);
    }
  }, [editingService, refreshAll, serviceForm, showToast]);

  const verifySavedService = useCallback(
    async (serviceId: string) => {
      if (testingGateRef.current) return;
      const service = services.find((item) => item.id === serviceId);
      if (!service) return;
      const target = pickServiceTestTarget(serviceId, models, bindings);
      if (!target) {
        const message = '该服务还没有可用模型，请先添加模型后再测试连接';
        setListMessage({ serviceId, kind: 'err', text: message });
        return;
      }
      testingGateRef.current = true;
      setTestingServiceId(serviceId);
      setListMessage({ serviceId, kind: 'testing', text: '正在测试连接，请稍候…' });
      try {
        const result = await apiRequest<ConnectionTestResultDto>(
          `/api/v1/model-services/${serviceId}/test`,
          {
            method: 'POST',
            body: { model_id: target.id },
          },
        );
        if (result.ok) {
          const text = `连接通过 · ${target.name} · ${result.latency_ms} ms`;
          setListMessage({ serviceId, kind: 'ok', text });
          showToast('连接测试通过');
        } else {
          const reason = result.message || result.error_code || '上游服务返回失败';
          const text = `连接失败：${reason}`;
          setListMessage({ serviceId, kind: 'err', text });
        }
        await refreshAll();
      } catch (error) {
        const message = `连接失败：${detailedErrorMessage(error, '无法连接测试服务')}`;
        setListMessage({ serviceId, kind: 'err', text: message });
        try {
          await refreshAll();
        } catch {
          // The inline message already reports the failed connection outcome.
        }
      } finally {
        testingGateRef.current = false;
        setTestingServiceId(null);
      }
    },
    [bindings, models, refreshAll, services, showToast],
  );

  const updateBindings = useCallback(
    async (key: BindingKey, modelId: string | null) => {
      if (bindingBusy) return;
      setBindingBusy(key);
      const next: ModelBindingsDto = { ...bindings, [key]: modelId };
      setBindingError(null);
      try {
        const saved = await apiRequest<Partial<ModelBindingsDto>>('/api/v1/model-bindings', {
          method: 'PUT',
          body: next,
        });
        setBindings(normalizeBindings(saved));
        setBindingError(null);
        if (modelId) {
          const model = models.find((item) => item.id === modelId);
          showToast(`已设为${BINDING_ROLE_META[key].title}${model ? `：${model.name}` : ''}`);
        } else {
          showToast(`已清除${BINDING_ROLE_META[key].title}`);
        }
      } catch (error) {
        setBindingError({ key, message: detailedErrorMessage(error, '更新默认模型失败') });
      } finally {
        setBindingBusy(null);
      }
    },
    [bindingBusy, bindings, models, showToast],
  );

  const setDefaultFromTable = useCallback(
    (type: string, modelId: string) => {
      if (type !== 'chat' && type !== 'embedding') return;
      void updateBindings(type, modelId);
    },
    [updateBindings],
  );

  const openModelEditor = useCallback(
    (roleKey: BindingKey, lockedServiceId?: string) => {
      const role = BINDING_ROLE_META[roleKey];
      let serviceId = lockedServiceId ?? '';
      if (!serviceId) {
        if (view === 'service' && selectedId) {
          serviceId = selectedId;
        } else if (
          modelServiceFilter !== 'all' &&
          services.some((item) => item.id === modelServiceFilter)
        ) {
          serviceId = modelServiceFilter;
        } else {
          serviceId = services[0]?.id ?? '';
        }
      }
      if (!serviceId) {
        setListMessage({ serviceId: '', kind: 'err', text: '请先添加模型服务商，再添加模型' });
        return;
      }
      setModelEditor({
        mode: 'create',
        id: null,
        serviceId,
        modelType: role.modelType,
        name: '',
        inputPrice: '',
        outputPrice: '',
        lockedService: Boolean(lockedServiceId),
        bindKey: role.key,
      });
      setModelErrors({});
      setModelMessage(null);
      setModelNotice(null);
    },
    [modelServiceFilter, selectedId, services, view],
  );

  const openAddModelDialog = useCallback(
    (presetType: ModelType = 'chat', serviceId?: string) => {
      let targetServiceId = serviceId ?? '';
      if (!targetServiceId) {
        if (view === 'service' && selectedId) {
          targetServiceId = selectedId;
        } else if (
          modelServiceFilter !== 'all' &&
          services.some((item) => item.id === modelServiceFilter)
        ) {
          targetServiceId = modelServiceFilter;
        } else {
          targetServiceId = services[0]?.id ?? '';
        }
      }
      if (!targetServiceId) {
        setListMessage({ serviceId: '', kind: 'err', text: '请先添加模型服务商，再添加模型' });
        return;
      }
      setModelEditor({
        mode: 'create',
        id: null,
        serviceId: targetServiceId,
        modelType: presetType,
        name: '',
        inputPrice: '',
        outputPrice: '',
        lockedService: false,
        bindKey: null,
      });
      setModelErrors({});
      setModelMessage(null);
      setModelNotice(null);
    },
    [modelServiceFilter, selectedId, services, view],
  );

  const editModel = useCallback((model: ModelDto) => {
    setModelEditor({
      mode: 'edit',
      id: model.id,
      serviceId: model.service_id,
      modelType:
        model.model_type === 'embedding'
          ? 'embedding'
          : model.model_type === 'image'
            ? 'image'
            : 'chat',
      name: model.name,
      inputPrice: formatPriceInput(model.input_price_per_million),
      outputPrice: formatPriceInput(model.output_price_per_million),
      lockedService: true,
      bindKey: null,
    });
    setModelErrors({});
    setModelMessage(null);
    setModelNotice(null);
  }, []);

  /**
   * 用量统计会把「未配置单价」的模型链到这里（/ai-services?model=<id>）。
   * 只处理一次，避免刷新数据后反复抢占用户当前视图。
   */
  const deepLinkModelRef = useRef(false);
  useEffect(() => {
    if (deepLinkModelRef.current || models.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const modelId = params.get('model');
    if (!modelId) return;
    deepLinkModelRef.current = true;
    const target = models.find((item) => item.id === modelId);
    // 放到本次渲染之后的微任务里执行：先让列表出首屏，再打开编辑器，
    // 不在 effect 内同步改状态，避免级联渲染。
    queueMicrotask(() => {
      if (!target) {
        showToast('未找到要配置的模型，可能已被删除');
        return;
      }
      setView('service');
      setMobileDetail(true);
      selectService(target.service_id);
      editModel(target);
    });
  }, [editModel, models, selectService, showToast]);

  const cancelModelEditor = useCallback(() => {
    setModelEditor(null);
    setModelErrors({});
    setModelMessage(null);
  }, []);

  const saveModel = useCallback(async () => {
    if (!modelEditor || modelSavingRef.current) return;
    const errors = validateModelForm(
      {
        serviceId: modelEditor.serviceId,
        modelType: modelEditor.modelType,
        name: modelEditor.name,
      },
      { editingId: modelEditor.id, existingModels: models },
    );
    setModelErrors(errors);
    if (hasFormErrors(errors)) {
      const firstError = errors.name || errors.serviceId || '请检查模型信息';
      setModelMessage({ kind: 'err', text: firstError });
      return;
    }
    const priceCheck = parsePriceInputs(
      modelEditor.inputPrice,
      modelEditor.modelType === 'chat' ? modelEditor.outputPrice : '',
    );
    if (!priceCheck.ok) {
      setModelMessage({ kind: 'err', text: priceCheck.message });
      return;
    }
    modelSavingRef.current = true;
    setModelSaving(true);
    setModelMessage(null);
    const editorSnapshot = modelEditor;
    const trimmedName = editorSnapshot.name.trim();
    let bindWarning = '';
    try {
      if (editorSnapshot.mode === 'edit' && editorSnapshot.id) {
        const existing = models.find((model) => model.id === editorSnapshot.id);
        const patch: Record<string, unknown> = {};
        if (!existing || existing.name !== trimmedName) {
          patch.name = trimmedName;
        }
        if (priceCheck.input !== Number(existing?.input_price_per_million ?? 0)) {
          patch.input_price_per_million = priceCheck.input;
        }
        if (priceCheck.output !== Number(existing?.output_price_per_million ?? 0)) {
          patch.output_price_per_million = priceCheck.output;
        }
        if (Object.keys(patch).length === 0) {
          setModelEditor(null);
          setModelErrors({});
          return;
        }
        await apiRequest<ModelDto>(`/api/v1/models/${editorSnapshot.id}`, {
          method: 'PATCH',
          body: patch,
        });
        await refreshAll();
        setModelEditor(null);
        setModelErrors({});
        showToast('模型已保存');
        return;
      }
      const created = await apiRequest<ModelDto>('/api/v1/models', {
        method: 'POST',
        body: {
          service_id: editorSnapshot.serviceId,
          name: trimmedName,
          model_type: editorSnapshot.modelType,
          input_price_per_million: priceCheck.input,
          output_price_per_million: priceCheck.output,
        },
      });
      const latest = await refreshAll();
      if (latest) {
        const nextBindings: ModelBindingsDto = { ...latest.bindings };
        let changed = false;
        if (editorSnapshot.bindKey && !nextBindings[editorSnapshot.bindKey]) {
          nextBindings[editorSnapshot.bindKey] = created.id;
          changed = true;
        } else if (editorSnapshot.modelType === 'embedding' && !nextBindings.embedding) {
          nextBindings.embedding = created.id;
          changed = true;
        } else if (
          editorSnapshot.modelType === 'chat' &&
          !editorSnapshot.bindKey &&
          !nextBindings.chat
        ) {
          nextBindings.chat = created.id;
          changed = true;
        }
        if (changed) {
          try {
            const savedBindings = await apiRequest<Partial<ModelBindingsDto>>(
              '/api/v1/model-bindings',
              {
                method: 'PUT',
                body: nextBindings,
              },
            );
            setBindings(normalizeBindings(savedBindings));
          } catch (error) {
            bindWarning = `自动绑定默认模型失败：${detailedErrorMessage(error, '绑定失败')}`;
          }
        }
      }
      setModelEditor(null);
      setModelErrors({});
      if (bindWarning) {
        setModelNotice({ kind: 'err', text: `模型已添加，但${bindWarning}` });
      } else {
        setModelNotice(null);
        showToast(`已添加${getModelTypeLabel(editorSnapshot.modelType)}`);
      }
    } catch (error) {
      const message = detailedErrorMessage(error, '保存模型失败');
      setModelMessage({ kind: 'err', text: message });
    } finally {
      modelSavingRef.current = false;
      setModelSaving(false);
    }
  }, [modelEditor, models, refreshAll, showToast]);

  /** 删除模型前先查引用：有引用就渲染说明块，没有才弹确认。 */
  const requestDeleteModel = useCallback(
    async (model: ModelDto) => {
      try {
        const refs = await apiRequest<{
          binding_keys: string[];
          knowledge_bases: Array<{ id: string; name: string }>;
        }>(`/api/v1/models/${model.id}/references`);
        if (refs.binding_keys.length > 0 || refs.knowledge_bases.length > 0) {
          setModelBlock({
            modelId: model.id,
            modelName: model.name,
            bindingKeys: refs.binding_keys,
            knowledgeBases: refs.knowledge_bases,
          });
          return;
        }
      } catch (error) {
        showToast(detailedErrorMessage(error, '检查模型引用失败'));
        return;
      }
      setConfirmState({ type: 'delete_model', id: model.id, name: model.name });
    },
    [showToast],
  );

  const syncPresetModels = useCallback(
    async (scopeServiceId: string) => {
      if (syncGateRef.current) return;
      const scoped = scopeServiceId
        ? services.filter((service) => service.id === scopeServiceId)
        : services;
      let bindWarning = '';
      const pending: { service: ModelServiceDto; presetName: string; type: ModelType }[] = [];
      for (const service of scoped) {
        const preset = findPresetByService(service);
        if (!preset) continue;
        for (const presetModel of getMissingPresetModels(service, models)) {
          pending.push({ service, presetName: presetModel.name, type: presetModel.type });
        }
      }
      if (pending.length === 0) {
        showToast('当前服务没有可补充的推荐模型', 'info');
        return;
      }
      syncGateRef.current = scopeServiceId || 'all';
      setSyncBusyScope(scopeServiceId || 'all');
      setModelNotice(null);
      const createdModels: ModelDto[] = [];
      const failures: string[] = [];
      try {
        for (const item of pending) {
          try {
            const created = await apiRequest<ModelDto>('/api/v1/models', {
              method: 'POST',
              body: {
                service_id: item.service.id,
                name: item.presetName,
                model_type: item.type,
              },
            });
            createdModels.push(created);
          } catch (error) {
            failures.push(`${item.presetName}（${detailedErrorMessage(error, '创建失败')}）`);
          }
        }
        const latest = await refreshAll();
        if (latest && createdModels.length > 0) {
          const nextBindings: ModelBindingsDto = { ...latest.bindings };
          let changed = false;
          for (const model of createdModels) {
            if (model.model_type === 'embedding' && !nextBindings.embedding) {
              nextBindings.embedding = model.id;
              changed = true;
            }
            if (model.model_type === 'chat' && !nextBindings.chat) {
              nextBindings.chat = model.id;
              changed = true;
            }
          }
          if (changed) {
            try {
              const savedBindings = await apiRequest<Partial<ModelBindingsDto>>(
                '/api/v1/model-bindings',
                {
                  method: 'PUT',
                  body: nextBindings,
                },
              );
              setBindings(normalizeBindings(savedBindings));
            } catch (error) {
              bindWarning = `自动绑定默认模型失败：${detailedErrorMessage(error, '绑定失败')}`;
            }
          }
        }
        const partial = [
          failures.length > 0 ? `部分推荐模型同步失败：${failures.join('、')}` : '',
          bindWarning,
        ].filter(Boolean);
        if (partial.length > 0) {
          setModelNotice({ kind: 'err', text: partial.join('；') });
        } else {
          setModelNotice(null);
          showToast(`已同步 ${createdModels.length} 个推荐模型`);
        }
      } catch (error) {
        const message = detailedErrorMessage(error, '同步推荐模型失败');
        setModelNotice({ kind: 'err', text: message });
      } finally {
        syncGateRef.current = null;
        setSyncBusyScope(null);
      }
    },
    [models, refreshAll, services, showToast],
  );

  const requestDisableService = useCallback((service: ModelServiceDto) => {
    setConfirmState({ type: 'disable_service', id: service.id, name: service.display_name });
  }, []);

  const changeServiceStatus = useCallback(
    async (service: ModelServiceDto, nextStatus: 'active' | 'disabled') => {
      if (statusBusyId) return;
      setStatusBusyId(service.id);
      try {
        if (nextStatus === 'disabled') {
          const refs = await apiRequest<{
            binding_keys: string[];
            knowledge_bases: Array<{ id: string; name: string }>;
          }>(`/api/v1/model-services/${service.id}/references`);
          if (refs.binding_keys.length > 0 || refs.knowledge_bases.length > 0) {
            setServiceBlock({
              serviceId: service.id,
              bindingKeys: refs.binding_keys,
              knowledgeBases: refs.knowledge_bases,
            });
            selectService(service.id);
            return;
          }
        }
        await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}`, {
          method: 'PATCH',
          body: { status: nextStatus },
        });
        await refreshAll();
        setServiceBlock(null);
        showToast(nextStatus === 'active' ? '模型服务已启用' : '模型服务已停用');
      } catch (error) {
        if (error instanceof ApiError && error.code === 'MODEL_IN_USE') {
          const details = error.details as
            { binding_keys?: unknown; knowledge_base_ids?: unknown } | undefined;
          const bindingKeys = Array.isArray(details?.binding_keys)
            ? details.binding_keys.filter((key): key is string => typeof key === 'string')
            : [];
          const kbIds = Array.isArray(details?.knowledge_base_ids)
            ? details.knowledge_base_ids.filter((id): id is string => typeof id === 'string')
            : [];
          setServiceBlock({
            serviceId: service.id,
            bindingKeys,
            knowledgeBases: kbIds.map((id) => ({ id, name: '' })),
          });
          selectService(service.id);
        } else {
          showToast(detailedErrorMessage(error, '更新模型服务状态失败'));
        }
      } finally {
        setStatusBusyId(null);
      }
    },
    [refreshAll, selectService, showToast, statusBusyId],
  );

  const setTemperatureValue = useCallback((value: string) => {
    setTemperature(value);
    setTemperatureDirty(true);
    setTemperatureNotice('');
  }, []);

  const saveTemperature = useCallback(() => {
    setTemperatureDirty(false);
    setTemperatureNotice('暂未开放，当前使用服务端默认参数');
  }, []);

  const openPresetFromQuick = useCallback(
    (key: string) => {
      const existing = services.find((service) => {
        const preset = findPresetByService(service);
        return preset?.key === key;
      });
      if (existing) {
        selectService(existing.id);
        return;
      }
      const preset = getPresetByKey(key);
      if (!preset) return;
      resetTransientEditors();
      setView('service');
      setMobileDetail(true);
      setServiceEditId('new');
      setServiceForm({
        presetKey: preset.key,
        name: preset.name,
        apiKey: '',
        baseUrl: preset.baseUrl,
      });
    },
    [resetTransientEditors, selectService, services],
  );

  const executeConfirm = useCallback(async () => {
    if (!confirmState || confirmBusyRef.current) return;
    const current = confirmState;
    confirmBusyRef.current = true;
    setConfirmBusy(true);
    try {
      if (current.type === 'disable_service') {
        const service = services.find((item) => item.id === current.id);
        try {
          if (service) {
            await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}`, {
              method: 'PATCH',
              body: { status: 'disabled' },
            });
            await refreshAll();
            showToast('模型服务已停用');
          }
        } catch (error) {
          if (error instanceof ApiError && error.code === 'MODEL_IN_USE') {
            const details = error.details as
              { binding_keys?: unknown; knowledge_base_ids?: unknown } | undefined;
            setServiceBlock({
              serviceId: current.id,
              bindingKeys: Array.isArray(details?.binding_keys)
                ? details.binding_keys.filter((key): key is string => typeof key === 'string')
                : [],
              knowledgeBases: Array.isArray(details?.knowledge_base_ids)
                ? details.knowledge_base_ids
                    .filter((id): id is string => typeof id === 'string')
                    .map((id) => ({ id, name: '' }))
                : [],
            });
            selectService(current.id);
          } else {
            const message = detailedErrorMessage(error, '停用模型服务失败');
            setListMessage({ serviceId: current.id, kind: 'err', text: `停用被阻止：${message}` });
          }
        }
        setConfirmState(null);
        return;
      }
      if (current.type === 'delete_service') {
        try {
          await apiRequest<void>(`/api/v1/model-services/${current.id}`, { method: 'DELETE' });
          await refreshAll();
          setServiceEditId((editId) => (editId === current.id ? null : editId));
          setListMessage(null);
          showToast('模型服务已删除');
          setConfirmState(null);
        } catch (error) {
          const message = detailedErrorMessage(error, '删除模型服务失败');
          setListMessage({ serviceId: current.id, kind: 'err', text: `删除被阻止：${message}` });
          setConfirmState(null);
        }
        return;
      }
      if (current.type === 'delete_model') {
        try {
          await apiRequest<void>(`/api/v1/models/${current.id}`, { method: 'DELETE' });
          await refreshAll();
          setModelEditor((editor) => (editor?.id === current.id ? null : editor));
          setModelNotice(null);
          showToast('模型已删除');
          setConfirmState(null);
        } catch (error) {
          const message = detailedErrorMessage(error, '删除模型失败');
          if (error instanceof ApiError && error.code === 'MODEL_IN_USE') {
            const details = error.details as
              { binding_keys?: unknown; knowledge_base_ids?: unknown } | undefined;
            const bindingKeys = Array.isArray(details?.binding_keys)
              ? details.binding_keys.filter((key): key is string => typeof key === 'string')
              : [];
            const kbIds = Array.isArray(details?.knowledge_base_ids)
              ? details.knowledge_base_ids.filter((id): id is string => typeof id === 'string')
              : [];
            setModelBlock({
              modelId: current.id,
              modelName: current.name,
              bindingKeys,
              knowledgeBases: kbIds.map((id) => ({ id, name: '' })),
            });
            setModelNotice(null);
          } else {
            setModelNotice({ kind: 'err', text: `删除被阻止：${message}` });
          }
          setConfirmState(null);
        }
        return;
      }
      if (current.type === 'clear_config') {
        const snapshot = services;
        try {
          const cleared = await apiRequest<Partial<ModelBindingsDto>>('/api/v1/model-bindings', {
            method: 'PUT',
            body: DEFAULT_BINDINGS,
          });
          setBindings(normalizeBindings(cleared));
          let deletedCount = 0;
          for (const service of snapshot) {
            try {
              await apiRequest<void>(`/api/v1/model-services/${service.id}`, { method: 'DELETE' });
              deletedCount += 1;
            } catch (error) {
              const message = detailedErrorMessage(error, '删除模型服务失败');
              throw new Error(`已清理绑定，但删除「${service.display_name}」被阻止：${message}`);
            }
          }
          await refreshAll();
          setSelectedId('');
          setServiceEditId(null);
          setListMessage(null);
          setMobileDetail(true);
          showToast(
            deletedCount > 0 ? `已清除 ${deletedCount} 个模型服务配置` : '已清除默认模型绑定',
          );
        } catch (error) {
          await refreshAll().catch(() => null);
          const message = detailedErrorMessage(error, '清除配置失败');
          setListMessage({ serviceId: selectedId, kind: 'err', text: message });
        }
        setConfirmState(null);
      }
    } finally {
      confirmBusyRef.current = false;
      setConfirmBusy(false);
    }
  }, [confirmState, refreshAll, selectService, selectedId, services, showToast]);

  const renderNav = () => (
    <nav className="fg-cs-nav" aria-label="模型服务导航">
      <div className="fg-cs-navtitle">模型服务</div>
      <button
        type="button"
        className={`fg-cs-navitem${view === 'service' ? ' active' : ''}`}
        id="fgAiNavService"
        onClick={openServiceView}
      >
        <Icon name="settings" size={16} />
        <span>服务商</span>
      </button>
      <button
        type="button"
        className={`fg-cs-navitem${view === 'default' ? ' active' : ''}`}
        id="fgAiNavDefault"
        onClick={openDefaultView}
      >
        <Icon name="sliders" size={16} />
        <span>默认模型</span>
      </button>
      <button type="button" className="fg-cs-navitem" id="fgAiNavUsage" onClick={openUsageView}>
        <Icon name="bar-chart-2" size={16} />
        <span>用量统计</span>
      </button>
    </nav>
  );

  const renderProviders = () => {
    const query = serviceQuery.trim().toLowerCase();
    const matchedServices = services.filter(
      (service) => !query || serviceHaystack(service).includes(query),
    );
    const { enabled, disabled } = groupServicesByEnabled(matchedServices);

    const renderRow = (service: ModelServiceDto) => {
      const active = view === 'service' && selectedId === service.id && serviceEditId !== 'new';
      const editing = serviceEditId === service.id;
      const tone = getProviderTone(service.display_name);
      const brandKey = getBrandKeyForService(service);
      const isOn = isServiceActive(service);
      const busy = statusBusyId === service.id;
      return (
        <div
          key={service.id}
          className={`fg-cs-providerrow${active ? ' is-active' : ''}${editing ? ' editing' : ''}`}
          data-svc-row={service.id}
        >
          <button
            type="button"
            className="fg-cs-provider fg-ai-svcrow"
            data-tone={tone}
            title={getServiceVerificationLabel(service)}
            onClick={() => selectService(service.id)}
          >
            <span
              className={`fg-cs-providericon${brandKey ? ' fg-cs-brandicon' : ''}`}
              {...(brandKey ? { 'data-brand': brandKey } : { 'data-tone': String(tone) })}
              aria-hidden="true"
            >
              {brandKey ? (
                <ProviderBrandIcon brandKey={brandKey} size={24} />
              ) : (
                <span>{getProviderInitial(service.display_name)}</span>
              )}
            </span>
            <span className="fg-cs-providername">{service.display_name}</span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={isOn}
            aria-label={`${isOn ? '停用' : '启用'} ${service.display_name}`}
            title={isOn ? '停用' : '启用'}
            className={`fg-cs-switch fg-cs-rowswitch${isOn ? ' on' : ''}`}
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              void changeServiceStatus(service, isOn ? 'disabled' : 'active');
            }}
          >
            <i aria-hidden="true" />
          </button>
          <span className="fg-cs-providerchev" aria-hidden="true">
            <Icon name="chevron-right" size={16} />
          </span>
        </div>
      );
    };

    return (
      <aside
        className={`fg-cs-providers${hasAnyServices ? '' : ' is-quick'}`}
        aria-label="服务商列表"
      >
        {addPickerOpen ? null : (
          <div className="fg-cs-providerbar">
            <div className="fg-cs-search">
              <Icon name="search" size={14} />
              <input
                id="fgAiSvcSearch"
                type="search"
                value={serviceQuery}
                placeholder="搜索服务商"
                autoComplete="off"
                onChange={(event) => setServiceQuery(event.target.value)}
              />
            </div>
          </div>
        )}
        <div className="fg-cs-providerlist">
          {hasAnyServices ? null : <div className="fg-cs-listempty">还没有接入任何服务商</div>}
          <div className="fg-cs-grouphead">
            <span>已启用</span>
            <span className="fg-cs-groupcount">{enabled.length}</span>
          </div>
          {enabled.length > 0 ? (
            enabled.map(renderRow)
          ) : (
            <div className="fg-cs-listempty">
              {query ? '没有匹配的已启用服务商' : '没有已启用的服务商'}
            </div>
          )}
          <div className="fg-cs-grouphead">
            <span>未启用</span>
            <span className="fg-cs-groupcount">{disabled.length}</span>
          </div>
          {disabled.length > 0 ? (
            disabled.map(renderRow)
          ) : (
            <div className="fg-cs-listempty">
              {query ? '没有匹配的未启用服务商' : '没有未启用的服务商'}
            </div>
          )}
          {query && matchedServices.length === 0 ? (
            <div className="fg-cs-listempty">没有匹配的服务商</div>
          ) : null}
        </div>
        <div className="fg-cs-providerfoot">
          <button
            type="button"
            className="btn fg-cs-addproviderbtn"
            aria-label="添加服务商"
            title="添加服务商"
            onClick={startAddService}
          >
            <Icon name="plus" size={14} />
            <span>添加服务商</span>
          </button>
        </div>
      </aside>
    );
  };

  const renderServiceForm = () => {
    const activePreset = getPresetByKey(serviceForm.presetKey);
    const editing = Boolean(editingService);
    return (
      <div className="fg-ai-editor fg-cs-editor">
        <div className="fg-ai-form fg-cs-form">
          <div className="fg-ai-field fg-cs-field">
            <div className="fg-cs-fieldhead">
              <label className="fg-cs-label" htmlFor="paSvcName">
                名称
              </label>
              <span className="fg-cs-hint">选填</span>
            </div>
            <input
              className="form-control"
              id="paSvcName"
              value={serviceForm.name}
              placeholder="例如 DeepSeek 主账号"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) =>
                setServiceForm((previous) => ({ ...previous, name: event.target.value }))
              }
            />
          </div>
          <div className="fg-ai-field fg-cs-field">
            <div className="fg-cs-fieldhead">
              <label className="fg-cs-label" htmlFor="paKey">
                API 密钥
                <span className="fg-cs-req" aria-hidden="true">
                  *
                </span>
              </label>
              <span className="fg-cs-hint">
                <Icon name="lock" size={12} />
                <span>服务端加密保存</span>
              </span>
            </div>
            <div className="fg-cs-inputline">
              <div className="fg-cs-inputwrap">
                <input
                  className="form-control"
                  id="paKey"
                  type={apiKeyVisible ? 'text' : 'password'}
                  aria-required="true"
                  aria-invalid={Boolean(serviceErrors.apiKey)}
                  aria-describedby={serviceErrors.apiKey ? 'paKeyError' : undefined}
                  value={serviceForm.apiKey}
                  placeholder={
                    editing
                      ? `已保存，尾号 ${editingService?.api_key_last4 || '****'}；留空保持不变`
                      : '请输入 API Key'
                  }
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setServiceForm((previous) => ({ ...previous, apiKey: event.target.value }));
                    setServiceErrors((previous) => ({ ...previous, apiKey: undefined }));
                    setServiceMessage(null);
                  }}
                />
                <button
                  type="button"
                  className="fg-input-eye"
                  aria-label={apiKeyVisible ? '隐藏 API Key' : '显示 API Key'}
                  title={apiKeyVisible ? '隐藏 API Key' : '显示 API Key'}
                  onClick={() => setApiKeyVisible((visible) => !visible)}
                >
                  <Icon name="eye" size={16} />
                </button>
              </div>
              <button
                type="button"
                className="btn fg-cs-checkbtn"
                id="fgAiSvcTestBtn"
                onClick={checkServiceDraft}
              >
                <span>检查</span>
              </button>
            </div>
            {serviceErrors.apiKey ? (
              <div id="paKeyError" className="fg-cs-error" role="alert">
                {serviceErrors.apiKey}
              </div>
            ) : null}
            <div className="fg-cs-hint2">
              {
                '密钥仅保存在服务端（AES-256-GCM），不随备份导出；可防直接查看存储，不能阻止使用此账号的人。'
              }
            </div>
          </div>
          <details className="fg-cs-advanced" open>
            <summary>
              <span>接口地址</span>
              <span className="fg-cs-advhint">
                {activePreset ? `已自动填入 ${activePreset.label} 地址` : '自定义服务需填写'}
              </span>
              <Icon name="chevron-right" size={14} />
            </summary>
            <div className="fg-cs-advancedbody">
              <div className="fg-ai-field fg-cs-field">
                <div className="fg-cs-fieldhead">
                  <label className="fg-cs-label" htmlFor="paBaseUrl">
                    API 地址
                    <span className="fg-cs-req" aria-hidden="true">
                      *
                    </span>
                  </label>
                  <span className="fg-cs-hint">OpenAI 兼容格式</span>
                </div>
                <input
                  className="form-control"
                  id="paBaseUrl"
                  value={serviceForm.baseUrl}
                  aria-required="true"
                  placeholder="例如 https://api.deepseek.com/v1"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={Boolean(serviceErrors.baseUrl)}
                  aria-describedby={serviceErrors.baseUrl ? 'paBaseUrlError' : undefined}
                  onChange={(event) => onServiceBaseUrlChange(event.target.value)}
                />
                {serviceErrors.baseUrl ? (
                  <div id="paBaseUrlError" className="fg-cs-error" role="alert">
                    {serviceErrors.baseUrl}
                  </div>
                ) : null}
              </div>
            </div>
          </details>
          <div className="fg-ai-editorfoot fg-cs-formfoot">
            <button
              type="button"
              className="btn btn-primary fg-cs-primarybtn"
              id="fgAiSvcSaveBtn"
              onClick={() => void saveService()}
              disabled={serviceSaving}
            >
              {serviceSaving ? '保存中…' : '保存服务'}
            </button>
            {hasAnyServices ? (
              <button
                type="button"
                className="btn fg-cs-ghostbtn"
                onClick={cancelServiceEdit}
                disabled={serviceSaving}
              >
                取消
              </button>
            ) : null}
          </div>
          <MessageBanner message={serviceMessage} id="fgAiSvcTestMsg" />
        </div>
      </div>
    );
  };

  const renderModelEditor = () => {
    if (!modelEditor) return null;
    const label = getModelTypeLabel(modelEditor.modelType);
    const placeholder = getModelPresetPlaceholder(modelEditor.modelType);
    const typeSelectable = modelEditor.mode === 'create' && modelEditor.bindKey === null;
    return (
      <Modal
        open
        title={modelEditor.mode === 'edit' ? '编辑模型' : '添加模型'}
        description={
          modelEditor.mode === 'edit'
            ? '修改展示名称与单价，不改变模型类型与服务商。'
            : '选择类型后填写模型 ID；保存后即可在知识库或默认模型里选用。'
        }
        onClose={cancelModelEditor}
        footer={
          <div className="fg-ai-modeleditfoot">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void saveModel()}
              disabled={modelSaving}
            >
              {modelSaving ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={cancelModelEditor}
              disabled={modelSaving}
            >
              取消
            </button>
          </div>
        }
      >
        <div className="fg-ai-modeleditor" id="fgAiModelEditor" data-role={modelEditor.modelType}>
          {typeSelectable ? (
            <div className="fg-ai-field">
              <div className="fg-ai-labelrow">
                <label className="fg-ai-label" htmlFor="paModelType">
                  类型
                </label>
                <span className="fg-ai-tag muted">决定可用范围</span>
              </div>
              <span className="kb-picker filled">
                <span className="kb-picker-ico" aria-hidden="true">
                  <Icon name="box" size={16} />
                </span>
                <select
                  className="kb-picker-select"
                  id="paModelType"
                  value={modelEditor.modelType}
                  onChange={(event) => {
                    const nextType = event.target.value as ModelType;
                    setModelEditor((previous) =>
                      previous
                        ? {
                            ...previous,
                            modelType: nextType,
                            inputPrice: nextType === 'image' ? '' : previous.inputPrice,
                            outputPrice: nextType === 'chat' ? previous.outputPrice : '',
                          }
                        : previous,
                    );
                    setModelErrors({});
                    setModelMessage(null);
                  }}
                >
                  <option value="chat">对话模型</option>
                  <option value="embedding">向量模型</option>
                  <option value="image">图片模型</option>
                </select>
                <span className="kb-picker-chev" aria-hidden="true">
                  <Icon name="chevron-down" size={14} />
                </span>
              </span>
            </div>
          ) : (
            <div className="fg-ai-field">
              <div className="fg-ai-labelrow">
                <span className="fg-ai-label">类型</span>
                <span className="fg-ai-tag muted">保存后不可更改</span>
              </div>
              <div className="fg-cs-readinput">
                <Icon name="box" size={14} />
                <span className="fg-cs-mono">{label}</span>
              </div>
            </div>
          )}
          {!modelEditor.lockedService ? (
            <div className="fg-ai-field">
              <div className="fg-ai-labelrow">
                <label className="fg-ai-label" htmlFor="paModelService">
                  所属服务
                </label>
                <span className="fg-ai-tag muted">绑定 API 地址与密钥</span>
              </div>
              <span className="kb-picker filled">
                <span className="kb-picker-ico" aria-hidden="true">
                  <Icon name="globe" size={16} />
                </span>
                <select
                  className="kb-picker-select"
                  id="paModelService"
                  value={modelEditor.serviceId}
                  onChange={(event) => {
                    const next = event.target.value;
                    setModelEditor((previous) =>
                      previous ? { ...previous, serviceId: next } : previous,
                    );
                    setModelErrors({});
                    setModelMessage(null);
                  }}
                >
                  {services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {formatServiceOptionLabel(service)}
                    </option>
                  ))}
                </select>
                <span className="kb-picker-chev" aria-hidden="true">
                  <Icon name="chevron-down" size={14} />
                </span>
              </span>
            </div>
          ) : (
            <div className="fg-ai-field">
              <div className="fg-ai-labelrow">
                <span className="fg-ai-label">所属服务</span>
                <span className="fg-ai-tag muted">模型归属当前服务商，暂不支持更换</span>
              </div>
              <div className="fg-cs-readinput">
                <Icon name="box" size={14} />
                <span className="fg-cs-mono">
                  {services.find((service) => service.id === modelEditor.serviceId)?.display_name ||
                    '未知服务'}
                </span>
              </div>
            </div>
          )}
          <div className="fg-ai-field">
            <div className="fg-ai-labelrow">
              <label className="fg-ai-label" htmlFor="paModelName">
                模型 ID
              </label>
              <span className="fg-ai-tag muted">{label}</span>
            </div>
            <input
              className="form-control"
              id="paModelName"
              value={modelEditor.name}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                const value = event.target.value;
                setModelEditor((previous) => (previous ? { ...previous, name: value } : previous));
                setModelErrors((previous) => ({ ...previous, name: undefined }));
                setModelMessage(null);
              }}
            />
            {modelErrors.name ? <div className="fg-cs-error">{modelErrors.name}</div> : null}
            <div className="fg-ai-hint">{getModelTypeHint(modelEditor.modelType)}</div>
          </div>
          {modelEditor.modelType === 'image' ? null : (
            <div className="fg-ai-pricegroup">
              <div className="fg-ai-field">
                <div className="fg-ai-labelrow">
                  <label className="fg-ai-label" htmlFor="paModelInputPrice">
                    输入单价
                  </label>
                  <span className="fg-ai-tag muted">元 / 百万 token</span>
                </div>
                <input
                  className="form-control"
                  id="paModelInputPrice"
                  inputMode="decimal"
                  value={modelEditor.inputPrice}
                  placeholder="留空即未配置，如 2"
                  autoComplete="off"
                  onChange={(event) => {
                    const value = event.target.value;
                    setModelEditor((previous) =>
                      previous ? { ...previous, inputPrice: value } : previous,
                    );
                    setModelMessage(null);
                  }}
                />
              </div>
              {modelEditor.modelType === 'chat' ? (
                <div className="fg-ai-field">
                  <div className="fg-ai-labelrow">
                    <label className="fg-ai-label" htmlFor="paModelOutputPrice">
                      输出单价
                    </label>
                    <span className="fg-ai-tag muted">元 / 百万 token</span>
                  </div>
                  <input
                    className="form-control"
                    id="paModelOutputPrice"
                    inputMode="decimal"
                    value={modelEditor.outputPrice}
                    placeholder="留空即未配置，如 8"
                    autoComplete="off"
                    onChange={(event) => {
                      const value = event.target.value;
                      setModelEditor((previous) =>
                        previous ? { ...previous, outputPrice: value } : previous,
                      );
                      setModelMessage(null);
                    }}
                  />
                </div>
              ) : null}
              <div className="fg-ai-hint" id="fgAiModelPriceHint">
                单价用于用量统计的成本折算：留空表示未配置，报表会标注成本按 0 记；填 0
                表示免费额度（已定价，成本记 0 且不再提示）。
              </div>
            </div>
          )}
          <MessageBanner message={modelMessage} id="fgAiModelMsg" />
        </div>
      </Modal>
    );
  };

  const presetPreviewList = (scopeServiceId: string) => {
    const scopedService = scopeServiceId
      ? (services.find((service) => service.id === scopeServiceId) ?? null)
      : null;
    const presetKeys = scopedService
      ? (() => {
          const preset = findPresetByService(scopedService);
          return preset ? [preset.key] : [];
        })()
      : AI_PROVIDER_PRESETS.map((preset) => preset.key);
    const items = presetKeys.flatMap((key) => {
      const preset = getPresetByKey(key);
      if (!preset) return [];
      const service =
        scopedService ?? services.find((item) => findPresetByService(item)?.key === key) ?? null;
      return preset.models.map((presetModel) => ({ key, preset, presetModel, service }));
    });
    if (items.length === 0) return null;
    const query = modelQuery.trim().toLowerCase();
    const typeFilter = modelTypeFilter;
    const filtered = items.filter((item) => {
      if (typeFilter !== 'all' && item.presetModel.type !== typeFilter) return false;
      if (!query) return true;
      const haystack =
        `${item.presetModel.name} ${getModelTypeLabel(item.presetModel.type)} ${item.preset.label} ${item.preset.keywords}`.toLowerCase();
      return haystack.includes(query);
    });
    const filteredActive = Boolean(query || typeFilter !== 'all');
    const syncingScope = scopeServiceId || 'all';
    return (
      <>
        <div className="fg-ai-toolbar fg-ai-modeltoolbar fg-ai-presettoolbar">
          <div className="fg-ai-searchwrap">
            <Icon name="search" size={15} />
            <input
              className="form-control"
              id="fgAiModelSearch"
              type="search"
              value={modelQuery}
              placeholder="搜索模型或服务商"
              autoComplete="off"
              onChange={(event) => setModelQuery(event.target.value)}
            />
          </div>
          <select
            className="form-control fg-ai-filter"
            id="fgAiModelTypeFilter"
            aria-label="按模型类型筛选"
            value={modelTypeFilter}
            onChange={(event) => setModelTypeFilter(event.target.value as 'all' | ModelType)}
          >
            <option value="all">全部类型</option>
            <option value="chat">对话模型</option>
            <option value="embedding">向量模型</option>
            <option value="image">图片模型</option>
          </select>
          <button
            type="button"
            className="btn fg-ai-smallbtn"
            id="fgAiModelResetBtn"
            disabled={!filteredActive}
            onClick={() => {
              setModelQuery('');
              setModelTypeFilter('all');
            }}
          >
            <Icon name="rotate-ccw" size={12} />
            <span>重置</span>
          </button>
          <span className="fg-ai-filtercount" id="fgAiModelCount">
            {filteredActive
              ? `显示 ${filtered.length} / 共 ${items.length} 个预设模型`
              : `共 ${items.length} 个预设模型`}
          </span>
        </div>
        <div className="fg-ai-tablewrap">
          <table className="fg-ai-table" id="fgAiPresetTable" data-model-scope={scopeServiceId}>
            <colgroup>
              <col className="fg-ai-col-model" />
              <col className="fg-ai-col-type" />
              <col className="fg-ai-col-provider" />
              <col className="fg-ai-col-default" />
              <col className="fg-ai-col-actions" />
            </colgroup>
            <thead>
              <tr>
                <th>模型名称</th>
                <th>类型</th>
                <th>服务商</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr
                  key={`${item.key}:${item.presetModel.type}:${item.presetModel.name}`}
                  className="fg-ai-presetlistrow"
                  data-model-type={item.presetModel.type}
                  data-model-service={item.service?.id ?? ''}
                >
                  <td data-label="模型名称">
                    <div className="fg-ai-modelcell">
                      <span className="fg-ai-modelmark">
                        <Icon
                          name={
                            item.presetModel.type === 'embedding' ? 'database' : 'message-square'
                          }
                          size={15}
                        />
                      </span>
                      <div className="fg-ai-modeltext">
                        <div className="fg-ai-modelname">
                          <span>{item.presetModel.name}</span>
                        </div>
                        <div className="fg-ai-modelsub">
                          <span>{getModelTypeLabel(item.presetModel.type)}</span>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td data-label="类型">
                    <span className="fg-ai-cell">
                      <span className="fg-ai-typechip" data-type={item.presetModel.type}>
                        {getModelTypeLabel(item.presetModel.type)}
                      </span>
                    </span>
                  </td>
                  <td data-label="服务商">
                    <span className="fg-ai-cell fg-ai-providercell">
                      <span className="fg-cs-svcmark fg-cs-brandicon" data-brand={item.key}>
                        <ProviderBrandIcon brandKey={item.key} size={18} />
                      </span>
                      <span className="fg-cs-svctext">
                        <b>{item.preset.label}</b>
                      </span>
                    </span>
                  </td>
                  <td data-label="状态">
                    <span className="fg-ai-cell">
                      <span className="fg-ai-presetstate">
                        {item.service ? '待同步' : '未连接'}
                      </span>
                    </span>
                  </td>
                  <td data-label="操作">
                    <span className="fg-ai-cell fg-ai-modelactions">
                      {item.service ? (
                        <button
                          type="button"
                          className="btn fg-ai-smallbtn"
                          disabled={syncBusyScope === syncingScope}
                          onClick={() => void syncPresetModels(item.service?.id ?? '')}
                        >
                          <Icon name="plus" size={12} />
                          <span>同步</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn fg-ai-smallbtn"
                          onClick={() => openPresetFromQuick(item.key)}
                        >
                          <Icon name="plug" size={12} />
                          <span>连接</span>
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="fg-ai-empty fg-ai-filterempty" hidden={filtered.length > 0}>
          <Icon name="search" size={16} />
          <span>没有符合筛选条件的模型，调整关键词或筛选条件后再试。</span>
        </div>
      </>
    );
  };

  const renderModelBlock = (scopeServiceId: string) => {
    const scope = scopeServiceId;
    const scopeService = scope ? (services.find((service) => service.id === scope) ?? null) : null;
    const allEntries = scope ? getServiceModels(models, scope) : models;
    const query = modelQuery.trim().toLowerCase();
    const visibleEntries = allEntries.filter((model) => {
      if (modelTypeFilter !== 'all' && model.model_type !== modelTypeFilter) return false;
      if (!scope && modelServiceFilter !== 'all' && model.service_id !== modelServiceFilter)
        return false;
      if (!query) return true;
      const service = services.find((item) => item.id === model.service_id);
      const verified = service?.last_test_status === 'ok';
      return modelHaystack(model, service?.display_name ?? '', verified).includes(query);
    });
    const filtered = Boolean(
      query || modelTypeFilter !== 'all' || (!scope && modelServiceFilter !== 'all'),
    );
    const countText = filtered
      ? `显示 ${visibleEntries.length} / 共 ${allEntries.length} 个模型`
      : `共 ${allEntries.length} 个模型`;
    let content: ReactNode = null;
    if (!hasAnyServices) {
      content = (
        <>
          <div className="fg-ai-empty">
            <span className="fg-ai-emptyico">
              <Icon name="info" size={16} />
            </span>
            <span>还没有可用的模型服务。先连接一个服务商并填入 API 密钥。</span>
            <button type="button" className="btn fg-ai-smallbtn" onClick={startAddService}>
              去连接模型服务
            </button>
          </div>
          {presetPreviewList(scope)}
        </>
      );
    } else if (allEntries.length === 0) {
      const preset = scopeService ? findPresetByService(scopeService) : null;
      const canSync = scope ? Boolean(preset) : true;
      content = scope ? (
        <div className="fg-cs-modelblank" id="fgAiModelBlank">
          <svg viewBox="0 0 48 48" aria-hidden="true" width="48" height="48">
            <rect
              x="6"
              y="10"
              width="36"
              height="28"
              rx="4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path d="M6 18h36" stroke="currentColor" strokeWidth="1.6" />
            <circle cx="11.5" cy="14" r="1.1" fill="currentColor" />
            <circle cx="15.5" cy="14" r="1.1" fill="currentColor" />
          </svg>
          <b>请选择模型</b>
          <span>点击上方的获取模型列表按钮添加模型</span>
        </div>
      ) : (
        <>
          <div className="fg-ai-empty">
            <span className="fg-ai-emptyico">
              <Icon name="info" size={16} />
            </span>
            <span>当前还没有添加任何模型，可一键同步预设模型，或用上方按钮手动添加。</span>
            {canSync ? (
              <button
                type="button"
                className="btn fg-ai-smallbtn"
                disabled={syncBusyScope === (scope || 'all')}
                onClick={() => void syncPresetModels(scope)}
              >
                {syncBusyScope === (scope || 'all') ? '同步中…' : '同步预设模型'}
              </button>
            ) : null}
          </div>
          {presetPreviewList(scope)}
        </>
      );
    } else {
      const serviceOptions = (
        <>
          <option value="all">全部服务商</option>
          {services.map((service) => (
            <option key={service.id} value={service.id}>
              {service.display_name}
            </option>
          ))}
        </>
      );
      content = (
        <>
          <div className="fg-ai-toolbar fg-ai-modeltoolbar">
            <div className="fg-ai-searchwrap">
              <Icon name="search" size={15} />
              <input
                className="form-control"
                id="fgAiModelSearch"
                type="search"
                value={modelQuery}
                placeholder="搜索模型或服务商"
                autoComplete="off"
                onChange={(event) => setModelQuery(event.target.value)}
              />
            </div>
            <select
              className="form-control fg-ai-filter"
              id="fgAiModelTypeFilter"
              aria-label="按模型类型筛选"
              value={modelTypeFilter}
              onChange={(event) => setModelTypeFilter(event.target.value as 'all' | ModelType)}
            >
              <option value="all">全部类型</option>
              <option value="chat">对话模型</option>
              <option value="embedding">向量模型</option>
              <option value="image">图片模型</option>
            </select>
            {scope ? null : (
              <select
                className="form-control fg-ai-filter"
                id="fgAiModelSvcFilter"
                aria-label="按服务商筛选"
                value={modelServiceFilter}
                onChange={(event) => setModelServiceFilter(event.target.value)}
              >
                {serviceOptions}
              </select>
            )}
            <button
              type="button"
              className="btn fg-ai-smallbtn"
              id="fgAiModelResetBtn"
              disabled={!filtered}
              onClick={() => {
                setModelQuery('');
                setModelTypeFilter('all');
                if (!scope) setModelServiceFilter('all');
              }}
            >
              <Icon name="rotate-ccw" size={12} />
              <span>重置</span>
            </button>
            <span className="fg-ai-filtercount" id="fgAiModelCount">
              {countText}
            </span>
          </div>
          <div className="fg-ai-tablewrap">
            <table className="fg-ai-table" id="fgAiModelTable" data-model-scope={scope}>
              <colgroup>
                <col className="fg-ai-col-model" />
                <col className="fg-ai-col-type" />
                <col className="fg-ai-col-provider" />
                <col className="fg-ai-col-default" />
                <col className="fg-ai-col-actions" />
              </colgroup>
              <thead>
                <tr>
                  <th>模型名称</th>
                  <th>类型</th>
                  <th>服务商</th>
                  <th>默认</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleEntries.map((model) => {
                  const service = services.find((item) => item.id === model.service_id);
                  const verified = service?.last_test_status === 'ok';
                  const isDefault = isModelDefaultForAnyBinding(model.id, bindings);
                  const isEditing = modelEditor?.id === model.id;
                  const brandKey = service
                    ? getBrandKeyForProvider(service.display_name, service.base_url)
                    : '';
                  const tone = getProviderTone(service?.display_name ?? '');
                  const rowMatch =
                    (!query ||
                      modelHaystack(model, service?.display_name ?? '', verified).includes(
                        query,
                      )) &&
                    (modelTypeFilter === 'all' || model.model_type === modelTypeFilter) &&
                    (scope ||
                      modelServiceFilter === 'all' ||
                      model.service_id === modelServiceFilter);
                  return (
                    <tr
                      key={model.id}
                      className={`fg-ai-modelrow${isDefault ? ' is-default' : ''}${isEditing ? ' editing' : ''}`}
                      data-model-id={model.id}
                      data-model-type={model.model_type}
                      data-model-service={model.service_id}
                      hidden={!rowMatch}
                    >
                      <td data-label="模型名称">
                        <div className="fg-ai-modelcell">
                          <span className="fg-ai-modelmark">
                            <Icon
                              name={
                                model.model_type === 'embedding' ? 'database' : 'message-square'
                              }
                              size={15}
                            />
                          </span>
                          <div className="fg-ai-modeltext">
                            <div className="fg-ai-modelname">
                              <span>{model.name}</span>
                            </div>
                            <div className="fg-ai-modelsub">
                              <span>{getModelTypeSubLabel(model.model_type)}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td data-label="类型">
                        <span className="fg-ai-cell">
                          <span className="fg-ai-typechip" data-type={model.model_type}>
                            {getModelTypeLabel(model.model_type)}
                          </span>
                        </span>
                      </td>
                      <td data-label="服务商">
                        <span className="fg-ai-cell fg-ai-providercell">
                          <span
                            className={`fg-cs-svcmark${brandKey ? ' fg-cs-brandicon' : ''}`}
                            {...(brandKey
                              ? { 'data-brand': brandKey }
                              : { 'data-tone': String(tone) })}
                          >
                            {brandKey ? (
                              <ProviderBrandIcon brandKey={brandKey} size={18} />
                            ) : (
                              getProviderInitial(service?.display_name ?? '未知服务')
                            )}
                          </span>
                          <span className="fg-cs-svctext">
                            <b>{service?.display_name ?? '未知服务'}</b>
                            <span
                              className={`fg-ai-svcverify${verified ? ' ok' : ''}`}
                              data-model-svc-status={service?.id ?? ''}
                            >
                              <i />
                              <span>{verified ? '已验证' : '未验证'}</span>
                            </span>
                          </span>
                        </span>
                      </td>
                      <td data-label="默认">
                        <span className="fg-ai-cell">
                          {model.model_type === 'image' ? (
                            <span className="fg-ai-tag muted">知识库内按库选择</span>
                          ) : isDefault ? (
                            <span className="fg-ai-defaultbadge">
                              <Icon name="check" size={11} />
                              <span>当前默认</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn fg-ai-smallbtn fg-cs-defaultbtn"
                              disabled={bindingBusy !== null}
                              onClick={() => setDefaultFromTable(model.model_type, model.id)}
                            >
                              <Icon name="check" size={12} />
                              <span>设为默认</span>
                            </button>
                          )}
                        </span>
                      </td>
                      <td data-label="操作">
                        <span className="fg-ai-cell fg-ai-modelactions">
                          {isEditing ? (
                            <span className="fg-ai-editinghint">
                              正在编辑，请在上方表单保存或取消
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="btn fg-ai-smallbtn"
                                onClick={() => editModel(model)}
                              >
                                <Icon name="pencil" size={12} />
                                <span>编辑</span>
                              </button>
                              <button
                                type="button"
                                className="btn fg-ai-iconbtn danger"
                                title="删除模型"
                                aria-label={`删除模型 ${model.name}`}
                                onClick={() => void requestDeleteModel(model)}
                              >
                                <Icon name="trash" size={15} />
                              </button>
                            </>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="fg-ai-empty fg-ai-filterempty" hidden={visibleEntries.length > 0}>
            <Icon name="search" size={16} />
            <span>没有符合筛选条件的模型，调整关键词或筛选条件后再试。</span>
          </div>
        </>
      );
    }
    return (
      <>
        <MessageBanner message={modelNotice} id="fgAiModelListMsg" />
        {modelBlock ? (
          <div className="fg-ai-testmsg err fg-ai-svcblock" id="fgAiModelBlock" role="alert">
            <Icon name="circle-alert" size={15} />
            <div className="fg-ai-svcblockbody">
              <b>「{modelBlock.modelName}」正在被使用，暂不能删除</b>
              <p>删除会让下面的引用立刻失效，先把引用换到别的模型，再回来删除。</p>
              <ul>
                {modelBlock.bindingKeys.map((key) => (
                  <li key={key}>
                    默认绑定：
                    {key === 'chat'
                      ? '对话默认模型'
                      : key === 'embedding'
                        ? '嵌入默认模型'
                        : key === 'fallback_chat'
                          ? '降级对话模型'
                          : key}
                  </li>
                ))}
                {modelBlock.knowledgeBases.map((kb) => (
                  <li key={kb.id}>知识库：{kb.name || '正在使用该模型的向量能力'}</li>
                ))}
              </ul>
              <div className="fg-ai-svcblockactions">
                <button
                  type="button"
                  className="btn fg-cs-ghostbtn"
                  onClick={() => {
                    setModelBlock(null);
                    setView('default');
                    setMobileDetail(true);
                  }}
                >
                  去默认模型
                </button>
                <button
                  type="button"
                  className="btn fg-cs-ghostbtn"
                  onClick={() => router.push('/knowledge-bases')}
                >
                  去知识库
                </button>
                <button
                  type="button"
                  className="btn fg-cs-ghostbtn"
                  onClick={() => setModelBlock(null)}
                >
                  知道了
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {content}
      </>
    );
  };

  const renderServicePanel = () => {
    const isAdding = serviceEditId === 'new' || (!hasAnyServices && !editingService);
    if (addPickerOpen) {
      const pickerNeedle = pickerQuery.trim().toLowerCase();
      const pickerPresets = AI_PROVIDER_PRESETS.filter(
        (preset) => !pickerNeedle || presetHaystack(preset.key).includes(pickerNeedle),
      );
      return (
        <section
          className="fg-cs-detail fg-ai-panel"
          id="fgAiPanelProviderPicker"
          role="region"
          aria-label="添加服务商"
        >
          <header className="fg-cs-detailhead">
            <div className="fg-cs-titlewrap">
              <h2>添加服务商</h2>
            </div>
            <button type="button" className="btn fg-cs-ghostbtn" onClick={cancelServiceEdit}>
              取消
            </button>
          </header>
          <div className="fg-cs-detailbody">
            <div className="fg-cs-pickerbar">
              <div className="fg-cs-search">
                <Icon name="search" size={14} />
                <input
                  id="fgAiPickerSearch"
                  type="search"
                  value={pickerQuery}
                  placeholder="搜索服务商"
                  autoComplete="off"
                  onChange={(event) => setPickerQuery(event.target.value)}
                />
              </div>
            </div>
            <div className="fg-cs-pickergrid" role="group" aria-label="服务商预设">
              {pickerPresets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  className="fg-cs-pickercard"
                  data-preset={preset.key}
                  onClick={() => {
                    applyPreset(preset.key);
                    setAddPickerOpen(false);
                    setServiceEditId('new');
                  }}
                >
                  <span className="fg-cs-providericon fg-cs-brandicon" aria-hidden="true">
                    <ProviderBrandIcon brandKey={preset.key} size={24} />
                  </span>
                  <span className="fg-cs-pickername">{preset.label}</span>
                  <Icon name="chevron-right" size={15} />
                </button>
              ))}
              <button
                type="button"
                className="fg-cs-pickercard is-custom"
                onClick={() => {
                  startCustomService();
                  setAddPickerOpen(false);
                  setServiceEditId('new');
                }}
              >
                <span className="fg-cs-providericon" data-tone="5" aria-hidden="true">
                  <Icon name="plug" size={20} />
                </span>
                <span className="fg-cs-pickername">自定义服务商</span>
                <Icon name="chevron-right" size={15} />
              </button>
            </div>
            {pickerPresets.length === 0 ? (
              <div className="fg-cs-listempty">没有匹配的服务商，试试自定义服务商</div>
            ) : null}
          </div>
        </section>
      );
    }
    if (isAdding || editingService) {
      const editing = Boolean(editingService);
      const panelPreset = getPresetByKey(serviceForm.presetKey);
      const panelTitle = editing
        ? '编辑模型服务'
        : panelPreset
          ? `连接 ${panelPreset.label}`
          : '连接模型服务';
      return (
        <section
          className="fg-cs-detail fg-ai-panel fg-ai-serviceformpanel"
          id={isAdding ? 'fgAiPanelServiceEdit' : 'fgAiPanelProviderEdit'}
          role="region"
          aria-label={panelTitle}
        >
          {hasAnyServices ? (
            <button type="button" className="fg-ai-backbtn" onClick={mobileBack}>
              <Icon name="chevron-left" size={15} />
              <span>返回模型服务</span>
            </button>
          ) : null}
          <header className="fg-cs-detailhead">
            <div className="fg-cs-titlewrap">
              <h2>{panelTitle}</h2>
            </div>
          </header>
          <div className="fg-cs-detailbody">{renderServiceForm()}</div>
        </section>
      );
    }
    if (!selectedService) return null;
    const entries = getServiceModels(models, selectedService.id);
    const preset = findPresetByService(selectedService);
    const presetLabel = preset?.label ?? '';
    const tone = getProviderTone(selectedService.display_name);
    const brandKey = getBrandKeyForService(selectedService);
    const active = isServiceActive(selectedService);
    const testing = testingServiceId === selectedService.id;
    const displayService: ModelServiceDto = testing
      ? { ...selectedService, last_test_status: 'testing' }
      : selectedService;
    const verificationLabel = getServiceVerificationLabel(displayService);
    const verificationOk = displayService.last_test_status === 'ok';
    const scopedListMessage =
      listMessage && listMessage.serviceId === selectedService.id ? listMessage : null;
    const persistedFailure =
      !scopedListMessage && isTestStatusFailed(selectedService) && selectedService.last_test_error
        ? `连接失败：${selectedService.last_test_error}`
        : null;
    const effectiveListMessage: ViewMessage | null =
      scopedListMessage ?? (persistedFailure ? { kind: 'err', text: persistedFailure } : null);
    return (
      <section
        className="fg-cs-detail fg-ai-panel fg-ai-providerpanel"
        id="fgAiPanelProvider"
        data-svc-panel={selectedService.id}
        data-tone={tone}
        role="region"
        aria-label={selectedService.display_name}
      >
        <button type="button" className="fg-ai-backbtn" onClick={mobileBack}>
          <Icon name="chevron-left" size={15} />
          <span>返回模型服务</span>
        </button>
        <header className="fg-cs-detailhead">
          <div className="fg-cs-titlewrap">
            <span
              className={`fg-cs-providericon fg-cs-titleicon${brandKey ? ' fg-cs-brandicon' : ''}`}
              {...(brandKey ? { 'data-brand': brandKey } : { 'data-tone': String(tone) })}
              aria-hidden="true"
            >
              {brandKey ? (
                <ProviderBrandIcon brandKey={brandKey} size={24} />
              ) : (
                <span>{getProviderInitial(selectedService.display_name)}</span>
              )}
            </span>
            <h2>{selectedService.display_name}</h2>
            <span
              className={`fg-ai-vchip${verificationOk ? ' ok' : ''}${displayService.last_test_status === 'failed' ? ' err' : ''}`}
              data-svc-verified={selectedService.id}
            >
              {verificationOk ? <Icon name="circle-check" size={12} /> : null}
              <span>{verificationLabel}</span>
            </span>
            {presetLabel && presetLabel !== selectedService.display_name ? (
              <span className="fg-cs-subtle">{presetLabel}</span>
            ) : null}
          </div>
          <div className="fg-cs-headactions">
            <button
              type="button"
              className="btn fg-cs-headadd fg-cs-headadd-compact fg-ai-addservicebtn"
              aria-label="编辑服务商"
              title="编辑服务商"
              onClick={() => startEditService(selectedService)}
            >
              <Icon name="pencil" size={14} />
              <span>编辑</span>
            </button>
            <button
              type="button"
              className="btn fg-cs-iconbtn danger"
              title="删除服务"
              aria-label={`删除服务 ${selectedService.display_name}`}
              onClick={() =>
                setConfirmState({
                  type: 'delete_service',
                  id: selectedService.id,
                  name: selectedService.display_name,
                })
              }
            >
              <Icon name="trash" size={15} />
            </button>
            <button
              type="button"
              className={`fg-cs-switch${active ? ' on' : ''}`}
              role="switch"
              aria-checked={active}
              aria-label={active ? '停用服务' : '启用服务'}
              disabled={statusBusyId === selectedService.id}
              onClick={() => {
                if (statusBusyId) return;
                if (active) requestDisableService(selectedService);
                else void changeServiceStatus(selectedService, 'active');
              }}
            >
              <i />
            </button>
          </div>
        </header>
        <div className="fg-cs-detailbody">
          {serviceBlock && serviceBlock.serviceId === selectedService.id ? (
            <div className="fg-ai-testmsg err fg-ai-svcblock" id="fgAiSvcBlock" role="alert">
              <Icon name="circle-alert" size={15} />
              <div className="fg-ai-svcblockbody">
                <b>该服务商正在被使用，暂不能停用</b>
                <p>停用会让下面的引用立刻失效，因此需要先解除引用，再回来停用。</p>
                <ul>
                  {serviceBlock.bindingKeys.map((key) => (
                    <li key={key}>
                      默认绑定：
                      {key === 'chat'
                        ? '对话默认模型'
                        : key === 'embedding'
                          ? '嵌入默认模型'
                          : key === 'fallback_chat'
                            ? '降级对话模型'
                            : key}
                    </li>
                  ))}
                  {serviceBlock.knowledgeBases.map((kb) => (
                    <li key={kb.id}>知识库：{kb.name || '正在使用该服务商的嵌入模型'}</li>
                  ))}
                </ul>
                <div className="fg-ai-svcblockactions">
                  <button
                    type="button"
                    className="btn fg-cs-ghostbtn"
                    onClick={() => {
                      setServiceBlock(null);
                      setView('default');
                      setMobileDetail(true);
                    }}
                  >
                    去默认模型
                  </button>
                  <button
                    type="button"
                    className="btn fg-cs-ghostbtn"
                    onClick={() => router.push('/knowledge-bases')}
                  >
                    去知识库
                  </button>
                  <button
                    type="button"
                    className="btn fg-cs-ghostbtn"
                    onClick={() => setServiceBlock(null)}
                  >
                    知道了
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          <div className="fg-cs-field">
            <div className="fg-cs-fieldhead">
              <label>API 密钥</label>
              <span className="fg-cs-hint">已保存在服务端</span>
            </div>
            <div className="fg-cs-inputline">
              <div className="fg-cs-readinput">
                <Icon name="lock" size={14} />
                <span className="fg-cs-mono">{maskApiKeyTail(selectedService.api_key_last4)}</span>
              </div>
              <button
                type="button"
                className="btn fg-cs-checkbtn"
                data-svc-test={selectedService.id}
                disabled={testingServiceId !== null}
                onClick={() => void verifySavedService(selectedService.id)}
              >
                <span>{testing ? '检查中…' : '检查'}</span>
              </button>
            </div>
            <div className="fg-cs-hint2">
              密钥以服务端密钥加密保存（可防直接查看存储，不能阻止使用此账号的人），不随备份导出；点击「编辑」可修改。
            </div>
          </div>
          <div className="fg-cs-field">
            <div className="fg-cs-fieldhead">
              <label>API 地址</label>
            </div>
            <div className="fg-cs-readinput">
              <Icon name="globe" size={14} />
              <span className="fg-cs-mono">{selectedService.base_url || '未填写 API 地址'}</span>
            </div>
          </div>
          <MessageBanner message={effectiveListMessage} id="fgAiSvcListMsg" />
          {selectedService.last_test_status === 'failed' &&
          selectedService.last_test_error &&
          scopedListMessage ? (
            <div className="fg-cs-hint2">
              最近一次测试：{selectedService.last_test_at || '未知时间'} · 失败原因已保存在服务端。
            </div>
          ) : null}
          <div className="fg-cs-modelsection">
            <div className="fg-cs-modelhead">
              <div className="fg-cs-modeltitle">
                <h3>模型</h3>
                <span className="fg-cs-modelcount">{entries.length}</span>
              </div>
              <div className="fg-cs-modeltoolbar">
                <button
                  type="button"
                  className="btn fg-cs-fetchbtn"
                  disabled={syncBusyScope === selectedService.id}
                  onClick={() => void syncPresetModels(selectedService.id)}
                >
                  <Icon name="download" size={13} />
                  <span>{syncBusyScope === selectedService.id ? '获取中…' : '获取模型列表'}</span>
                </button>
                <button
                  type="button"
                  className="btn fg-cs-plusbtn"
                  aria-label="添加模型"
                  title="添加模型"
                  onClick={() => openAddModelDialog('chat', selectedService.id)}
                >
                  <Icon name="plus" size={14} />
                </button>
              </div>
            </div>
            {renderModelBlock(selectedService.id)}
          </div>
          <div className="fg-cs-dangerrow">
            <button
              type="button"
              className="btn btn-ghost fg-ai-clear"
              onClick={() => setConfirmState({ type: 'clear_config' })}
            >
              清除配置
            </button>
          </div>
        </div>
      </section>
    );
  };

  const renderBindingSelect = (
    bindingKey: BindingKey,
    modelType: ModelType,
    options: { id: string; label: string },
  ) => {
    const entries = models.filter((model) => model.model_type === modelType);
    const boundId = bindings[bindingKey] ?? '';
    const validId = entries.some((model) => model.id === boundId) ? boundId : '';
    const roleError = bindingError?.key === bindingKey ? bindingError.message : null;
    return (
      <>
        <div className="fg-ai-bindselectrow">
          <select
            className="form-control"
            id={options.id}
            aria-label={options.label}
            aria-describedby={roleError ? 'fgAiBindingError' : undefined}
            value={validId}
            disabled={entries.length === 0 || bindingBusy !== null}
            onChange={(event) => void updateBindings(bindingKey, event.target.value || null)}
          >
            {entries.length === 0 ? (
              <option value="">暂未配置</option>
            ) : (
              <>
                <option value="">暂未配置</option>
                {services.map((service) => {
                  const serviceEntries = entries.filter((model) => model.service_id === service.id);
                  if (serviceEntries.length === 0) return null;
                  return (
                    <optgroup key={service.id} label={service.display_name || '未命名服务'}>
                      {serviceEntries.map((model) => (
                        <option key={model.id} value={model.id} disabled={!model.enabled}>
                          {model.name}
                          {model.enabled ? '' : '（已停用）'}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </>
            )}
          </select>
          <span className="fg-ai-bindchev" aria-hidden="true">
            <Icon name="chevron-down" size={14} />
          </span>
        </div>
        {roleError ? (
          <div
            id="fgAiBindingError"
            className="kb-action-error fg-ai-binderror"
            role="alert"
            aria-live="assertive"
          >
            <Icon name="alert-triangle" size={14} />
            <span>{roleError}</span>
            <button
              type="button"
              className="kb-action-error-close"
              aria-label="关闭提示"
              onClick={() => setBindingError(null)}
            >
              <Icon name="x" size={13} />
            </button>
          </div>
        ) : null}
      </>
    );
  };

  const renderDefaultPanel = () => {
    return (
      <section
        className="fg-ai-panel fg-ai-defaultpanel"
        id="fgAiPanelDefault"
        role="region"
        aria-label="默认模型"
      >
        <div className="fg-ai-panelhead">
          <div>
            <h2>默认模型</h2>
            <p>设置对话、知识库检索默认使用的模型。</p>
          </div>
        </div>
        <div className="fg-ai-panelbody fg-ai-defaultbody">
          {!hasAnyServices ? (
            <div className="fg-ai-empty">
              <span className="fg-ai-emptyico">
                <Icon name="info" size={16} />
              </span>
              <span>
                还没有可用的模型服务。先连接一个服务商并填入 API 密钥，再添加对话、嵌入模型。
              </span>
              <button type="button" className="btn fg-ai-smallbtn" onClick={startAddService}>
                去连接模型服务
              </button>
            </div>
          ) : (
            <>
              <div className="fg-cs-defaultsection">
                <div className="fg-cs-defaultsectionhead">
                  <span className="fg-cs-defaultsectiontitle">
                    <Icon name="sliders" size={14} />
                    <span>默认模型角色</span>
                  </span>
                  <span className="fg-cs-defaultsectionhint">未单独指定时按下列默认值工作</span>
                </div>
                <div className="fg-ai-bindgrid fg-cs-defaultlist">
                  {DEFAULT_MODEL_CARDS.map((card) => {
                    const entries = card.modelType
                      ? models.filter((model) => model.model_type === card.modelType)
                      : [];
                    const boundId = card.bindingKey ? (bindings[card.bindingKey] ?? '') : '';
                    const current = entries.find((model) => model.id === boundId) ?? null;
                    const currentService = current
                      ? (services.find((service) => service.id === current.service_id) ?? null)
                      : null;
                    const currentText = currentService
                      ? `${currentService.display_name} · ${currentService.last_test_status === 'ok' ? '已验证' : '未验证'}`
                      : entries.length > 0
                        ? '尚未选择默认模型'
                        : '尚未添加可用模型';
                    const iconName: IconName =
                      card.id === 'image'
                        ? 'image'
                        : card.id === 'embedding'
                          ? 'database'
                          : 'message-square';
                    const addLabel = card.bindingKey
                      ? BINDING_ROLE_META[card.bindingKey].addLabel
                      : '';
                    return (
                      <div
                        className={`fg-ai-bindcard${card.unavailableReason && card.id !== 'image' ? ' is-unavailable' : ''}`}
                        data-role={card.id}
                        key={card.id}
                        aria-disabled={
                          card.unavailableReason && card.id !== 'image' ? true : undefined
                        }
                      >
                        <div className="fg-ai-bindmain">
                          <span className="fg-ai-bindicon">
                            <Icon name={iconName} size={17} />
                          </span>
                          <div className="fg-ai-bindtext">
                            <div className="fg-ai-bindtitle">
                              <b>{card.title}</b>
                              <span className="fg-ai-bindtype">{card.typeLabel}</span>
                            </div>
                            <div className="fg-ai-binddesc">{card.desc}</div>
                          </div>
                        </div>
                        <div className="fg-ai-bindside">
                          {card.id === 'image' ? (
                            <div className="fg-ai-bindmeta">
                              <span className="fg-ai-bindcurrent" title={card.desc}>
                                {entries.length > 0
                                  ? `已添加 ${entries.length} 个图片模型，按库选用`
                                  : '尚未添加图片模型'}
                              </span>
                              <button
                                type="button"
                                className="btn fg-ai-addbtn fg-ai-bindadd"
                                disabled={!hasAnyServices}
                                title={!hasAnyServices ? '请先添加服务' : '添加图片模型'}
                                onClick={() => openAddModelDialog('image')}
                              >
                                <Icon name="plus" size={12} />
                                <span>添加图片模型</span>
                              </button>
                            </div>
                          ) : card.unavailableReason ? (
                            <div className="fg-cs-rolelocked" role="note">
                              <Icon name="lock" size={13} />
                              <span>{card.unavailableReason}</span>
                            </div>
                          ) : card.bindingKey && card.modelType ? (
                            <>
                              {renderBindingSelect(card.bindingKey, card.modelType, {
                                id: `fgAiDefault_${card.id}`,
                                label: `${card.title}默认绑定`,
                              })}
                              <div className="fg-ai-bindmeta">
                                <span className="fg-ai-bindcurrent" title={currentText}>
                                  {currentText}
                                </span>
                                <button
                                  type="button"
                                  className="btn fg-ai-addbtn fg-ai-bindadd"
                                  disabled={!hasAnyServices}
                                  title={!hasAnyServices ? '请先添加服务' : '添加模型并绑定到服务'}
                                  onClick={() => openModelEditor(card.bindingKey as BindingKey)}
                                >
                                  <Icon name="plus" size={12} />
                                  <span>{addLabel}</span>
                                </button>
                              </div>
                            </>
                          ) : null}
                        </div>
                        {card.fallbackBindingKey ? (
                          <div className="fg-cs-fallbackrow">
                            <span className="fg-cs-fallbacklabel">
                              <Icon name="layers" size={13} />
                              <span>{card.fallbackTitle}</span>
                            </span>
                            <div className="fg-cs-fallbackcontrol">
                              {renderBindingSelect(card.fallbackBindingKey, 'chat', {
                                id: 'fgAiDefault_fallback',
                                label: '降级模型绑定',
                              })}
                            </div>
                            <span className="fg-cs-fallbackhint">
                              主模型失败时自动切换；不配置则直接报错
                            </span>
                          </div>
                        ) : null}
                        {card.bindingKey && !card.unavailableReason && entries.length === 0 ? (
                          <div className="fg-ai-bindempty">
                            {card.id === 'chat'
                              ? '暂未配置对话模型；没有默认对话模型时仅使用本地资料摘录回答。'
                              : '暂未配置嵌入模型；不配置时使用全文关键词检索。'}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="fg-cs-defaultsection fg-cs-paramsection">
                <div className="fg-cs-defaultsectionhead">
                  <span className="fg-cs-defaultsectiontitle">
                    <Icon name="message-square" size={14} />
                    <span>对话参数</span>
                  </span>
                  <span className="fg-cs-defaultsectionhint">应用于默认助手模型的回答</span>
                </div>
                <div className="fg-ai-tempblock fg-cs-paramrow">
                  <div className="fg-ai-temphead">
                    <div className="fg-ai-labelrow">
                      <label className="fg-ai-label" htmlFor="paTemp">
                        回答温度
                      </label>
                      <span className="fg-ai-tag muted">0–2，默认 0.2</span>
                    </div>
                    <div className="fg-ai-hint">
                      数值越低越稳定，越高越发散；当前仅支持服务端默认参数，参数保存暂未开放。
                    </div>
                  </div>
                  <div className="fg-ai-tempcontrol">
                    <input
                      className="fg-cs-temprange"
                      id="paTempRange"
                      type="range"
                      min="0"
                      max="2"
                      step="0.1"
                      value={temperature}
                      aria-label="回答温度滑块"
                      onChange={(event) => setTemperatureValue(event.target.value)}
                    />
                    <input
                      className="form-control"
                      id="paTemp"
                      type="number"
                      min="0"
                      max="2"
                      step="0.1"
                      inputMode="decimal"
                      value={temperature}
                      aria-label="回答温度数值"
                      onChange={(event) => setTemperatureValue(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      id="fgAiTempSaveBtn"
                      disabled={!temperatureDirty}
                      onClick={saveTemperature}
                    >
                      保存配置
                    </button>
                    <span className="fg-ai-tempstate" id="fgAiTempState">
                      {temperatureNotice}
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </section>
    );
  };

  if (loading) {
    return (
      <div className="page fg-st-page fg-cs-page">
        <h1 className="fg-cs-sr">模型服务</h1>
        <div className="fg-st-scroll">
          <div className="fg-v9-single fg-ai-page">
            <div className="fg-ai-empty" role="status">
              <span className="fg-ai-emptyico">
                <Icon name="refresh-cw" size={16} />
              </span>
              <span>正在加载模型服务…</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="page fg-st-page fg-cs-page">
        <h1 className="fg-cs-sr">模型服务</h1>
        <div className="fg-st-scroll">
          <div className="fg-v9-single fg-ai-page">
            <PageErrorState
              className="fg-ai-empty"
              title="模型服务加载失败"
              message={loadError}
              onRetry={() => void loadInitial()}
            />
          </div>
        </div>
      </div>
    );
  }

  const workspaceClass = `fg-cs-workspace${
    view === 'service'
      ? hasAnyServices
        ? ' has-providers'
        : ' is-quick has-single'
      : ' has-single'
  }${mobileDetail ? ' is-mobile-detail' : ''}`;

  const confirmCopy = (() => {
    if (!confirmState) return null;
    if (confirmState.type === 'delete_service') {
      return {
        title: `删除模型服务「${confirmState.name}」？`,
        description:
          '将同时删除该服务商下的模型；若存在默认绑定或知识库引用，服务端会阻止删除并保留配置。',
        confirmLabel: '删除服务',
        danger: true,
      };
    }
    if (confirmState.type === 'disable_service') {
      return {
        title: `停用模型服务「${confirmState.name}」？`,
        description:
          '停用后其下模型不能用于对话或检索；默认绑定会保留，但相关请求会返回未配置错误。',
        confirmLabel: '停用服务',
        danger: true,
      };
    }
    if (confirmState.type === 'delete_model') {
      return {
        title: `删除模型「${confirmState.name}」？`,
        description: '若模型仍被默认绑定或知识库引用，服务端会阻止删除并保留记录。',
        confirmLabel: '删除模型',
        danger: true,
      };
    }
    return {
      title: '清除全部模型配置？',
      description:
        '将清除默认模型绑定，并删除当前全部模型服务与模型；若存在知识库引用，删除会被服务端阻止。',
      confirmLabel: '清除配置',
      danger: true,
    };
  })();

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page fg-st-page fg-cs-page">
          <h1 className="fg-cs-sr">模型服务</h1>
          <span className="fg-ai-summarypill fg-cs-sr" id="fgAiSummaryPill">
            {summaryText}
          </span>
          <div className="fg-st-scroll">
            <div className="fg-v9-single fg-ai-page">
              <div className={workspaceClass}>
                {renderNav()}
                <div className="fg-cs-body">
                  {view === 'service' ? (
                    <>
                      {renderProviders()}
                      {renderServicePanel()}
                    </>
                  ) : (
                    <section className="fg-cs-detail fg-cs-content">
                      <button type="button" className="fg-ai-backbtn" onClick={mobileBack}>
                        <Icon name="chevron-left" size={15} />
                        <span>返回模型服务</span>
                      </button>
                      {renderDefaultPanel()}
                    </section>
                  )}
                </div>
              </div>
            </div>
          </div>
          {renderModelEditor()}
          <ConfirmDialog
            open={confirmState !== null}
            title={confirmCopy?.title ?? ''}
            description={confirmCopy?.description ?? ''}
            confirmLabel={confirmCopy?.confirmLabel}
            danger={confirmCopy?.danger}
            busy={confirmBusy}
            onConfirm={() => void executeConfirm()}
            onCancel={() => {
              if (confirmBusy) return;
              setConfirmState(null);
            }}
          />
        </div>
      </div>
    </div>
  );
}
