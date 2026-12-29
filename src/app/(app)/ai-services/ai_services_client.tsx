'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { Modal } from '@/components/ui/modal';
import { PageErrorState } from '@/components/ui/page_error_state';
import { useToast } from '@/components/ui/toast';
import {
  BINDING_ROLE_META,
  DEFAULT_BINDINGS,
  DEFAULT_MODEL_CARDS,
  formatServiceOptionLabel,
  getModelPresetPlaceholder,
  getModelTypeHint,
  getModelTypeLabel,
  hasFormErrors,
  normalizeBindings,
  parsePriceInputs,
  validateModelForm,
} from '@/lib/ui/ai_services';
import type {
  BindingKey,
  ModelBindingsDto,
  ModelDto,
  ModelServiceDto,
  ModelType,
} from '@/lib/ui/ai_services';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import { ModelServiceWorkspace } from './model_service_workspace';

type ViewMode = 'service' | 'default';
type MessageTone = 'ok' | 'err' | 'testing';

interface ViewMessage {
  kind: MessageTone;
  text: string;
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

  const [modelServiceFilter, setModelServiceFilter] = useState<'all' | string>('all');
  const [modelEditor, setModelEditor] = useState<ModelEditorState | null>(null);
  const [pendingEditModelId, setPendingEditModelId] = useState<string | null>(null);
  const [modelErrors, setModelErrors] = useState<{ serviceId?: string; name?: string }>({});
  const [modelMessage, setModelMessage] = useState<ViewMessage | null>(null);
  const [modelSaving, setModelSaving] = useState(false);

  const [bindingBusy, setBindingBusy] = useState<BindingKey | null>(null);
  const [bindingError, setBindingError] = useState<{ key: BindingKey; message: string } | null>(
    null,
  );
  const [temperature, setTemperature] = useState('0.2');
  const [temperatureDirty, setTemperatureDirty] = useState(false);
  const [temperatureNotice, setTemperatureNotice] = useState('');

  const refreshSeqRef = useRef(0);
  const modelSavingRef = useRef(false);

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

  const hasAnyServices = services.length > 0;

  const chatBindingModel = useMemo(() => {
    const id = bindings.chat;
    return id ? (models.find((model) => model.id === id) ?? null) : null;
  }, [bindings.chat, models]);
  const statusText = chatBindingModel ? '已配置' : '未连接';
  const summaryText = `${statusText} · ${
    hasAnyServices ? `${services.length} 个服务 · ${models.length} 个模型` : '尚未配置'
  }`;

  const resetTransientEditors = useCallback(() => {
    setModelEditor(null);
    setModelErrors({});
    setModelMessage(null);
  }, []);

  const openServiceView = useCallback(() => {
    resetTransientEditors();
    setView('service');
    setModelServiceFilter('all');
    setMobileDetail(services.length === 0);
  }, [resetTransientEditors, services.length]);

  const openDefaultView = useCallback(() => {
    resetTransientEditors();
    setView('default');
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
      setView('service');
      setSelectedId(id);
      setMobileDetail(true);
      setModelServiceFilter('all');
    },
    [resetTransientEditors, services],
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
        showToast('请先添加模型服务商，再添加模型', 'error');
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
    },
    [modelServiceFilter, selectedId, services, showToast, view],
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
        showToast('请先添加模型服务商，再添加模型', 'error');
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
    },
    [modelServiceFilter, selectedId, services, showToast, view],
  );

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
      setPendingEditModelId(target.id);
    });
  }, [models, selectService, showToast]);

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
        showToast(`模型已添加，但${bindWarning}`, 'error');
      } else {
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
  const setTemperatureValue = useCallback((value: string) => {
    setTemperature(value);
    setTemperatureDirty(true);
    setTemperatureNotice('');
  }, []);

  const saveTemperature = useCallback(() => {
    setTemperatureDirty(false);
    setTemperatureNotice('暂未开放，当前使用服务端默认参数');
  }, []);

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
              <button
                type="button"
                className="btn fg-ai-smallbtn"
                onClick={() => {
                  setView('service');
                  setMobileDetail(true);
                }}
              >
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
                    <ModelServiceWorkspace
                      services={services}
                      models={models}
                      bindings={bindings}
                      selectedServiceId={selectedId}
                      onSelectService={(id) => {
                        selectService(id);
                        setMobileDetail(true);
                      }}
                      refreshAll={refreshAll}
                      showToast={showToast}
                      pendingEditModelId={pendingEditModelId}
                      onPendingEditHandled={() => setPendingEditModelId(null)}
                    />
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
        </div>
      </div>
    </div>
  );
}
