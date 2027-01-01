'use client';

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';
import { ProviderBrandIcon } from '@/components/model/provider_brand_icon';
import { HexYIcon } from '@/components/model/kb_model_badge';
import { ConfirmDialog } from '@/components/ui/confirm_dialog';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';

function modelInUseOccupancyText(details: unknown): string {
  if (!details || typeof details !== 'object') return '';
  const record = details as {
    knowledge_bases?: Array<{ id?: unknown; name?: unknown }>;
    knowledge_base_ids?: unknown[];
    retrieval_settings?: { rerank_model?: boolean; extension_model?: boolean };
  };
  const parts: string[] = [];
  const names = (record.knowledge_bases ?? [])
    .map((item) => (typeof item?.name === 'string' ? `「${item.name}」` : ''))
    .filter(Boolean);
  if (names.length > 0) parts.push(`知识库 ${names.join('、')}`);
  else if (Array.isArray(record.knowledge_base_ids) && record.knowledge_base_ids.length > 0) {
    parts.push(`${record.knowledge_base_ids.length} 个知识库`);
  }
  if (record.retrieval_settings?.rerank_model) parts.push('检索设置（重排模型）');
  if (record.retrieval_settings?.extension_model) parts.push('检索设置（问题优化模型）');
  return parts.join('、');
}

import type { ToastTone } from '@/lib/ui/toast_policy';
import {
  MODEL_ENDPOINT_TYPES,
  MODEL_ENDPOINT_TYPE_LABELS,
  endpointPath,
  findEndpointInputIssues,
  isChatEndpointType,
  normalizeEndpointDefaults,
  selectDefaultChatEndpoint,
  type ModelEndpointType,
  type ModelServiceEndpointInput,
} from '@/lib/model/endpoints';
import {
  filterProviderPresets,
  getProviderPreset,
  isCustomProviderKey,
  providerKeyForPresetId,
  type ProviderPreset,
} from '@/lib/model/provider_presets';
import {
  buildDuplicateProviderName,
  buildDuplicateServicePayload,
  formatCustomHeadersInput,
  getBrandKeyForService,
  getDuplicateProviderEndpointPrefill,
  getModelCaps,
  getModelKinds,
  getServiceBaseUrl,
  guessModelGroupFromName,
  legacyModelTypeFromKinds,
  nextProviderKeyForNewService,
  normalizeBaseUrlInput,
  normalizeKeyLabelInput,
  parseCustomHeadersInput,
  validateApiKeyInput,
  validateBaseUrlInput,
} from '@/lib/ui/ai_services';
import { resolveModelBrandKey as resolveKbModelBrandKey } from '@/lib/ui/kb_models';
import type {
  ModelDto,
  ModelServiceDto,
  ModelServiceKeyCheckAllDto,
  ModelServiceKeyCheckResultDto,
  ModelServiceKeyDto,
  ModelServiceKeyRevealDto,
} from '@/lib/ui/ai_services';

type ShowToast = (message: string, tone?: ToastTone) => void;

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to a temporary textarea below.
  }
  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

export interface ModelCapBadge {
  readonly label: string;
  readonly icon: IconName;
  readonly cls: 'reasoning' | 'tools' | 'vision' | 'video' | 'free';
  readonly aliases?: readonly string[];
}

/** Row capability badges rendered on model rows (labels/icons follow the locked prototype). */
export const MODEL_CAP_BADGES: Record<string, ModelCapBadge> = {
  reasoning: { label: '推理', icon: 'bulb', cls: 'reasoning' },
  tools: { label: '工具调用', icon: 'wrench', cls: 'tools' },
  vision: { label: '视觉', icon: 'eye', cls: 'vision' },
  audio: { label: '音频', icon: 'headset', cls: 'video' },
  video: { label: '视频', icon: 'ms-video', cls: 'video' },
  free: { label: '免费', icon: 'gift', cls: 'free' },
};

const KIND_CHIPS: readonly { value: string; label: string; icon: IconName }[] = [
  { value: 'text', label: '文本', icon: 'file-text' },
  { value: 'image', label: '图片', icon: 'image' },
  { value: 'embedding', label: '嵌入', icon: 'layers' },
  { value: 'rerank', label: '重排', icon: 'arrow-down' },
];

const CAPABILITY_CHIPS: readonly { value: string; label: string; icon: IconName }[] = [
  { value: 'reasoning', label: '推理', icon: 'bulb' },
  { value: 'tools', label: '工具调用', icon: 'wrench' },
];

const MODALITY_CHIPS: readonly { value: string; label: string; icon: IconName }[] = [
  { value: 'vision', label: '视觉', icon: 'eye' },
  { value: 'audio', label: '音频', icon: 'headset' },
  { value: 'video', label: '视频', icon: 'ms-video' },
];

const CONTEXT_GROUP = {
  key: 'ctx',
  label: '上下文窗口',
  chips: [
    ['128K', '128000'],
    ['200K', '200000'],
    ['256K', '262144'],
    ['400K', '400000'],
    ['512K', '524288'],
    ['1M', '1000000'],
  ],
  placeholder: '例如：128000',
} as const;

const MAX_OUTPUT_GROUP = {
  key: 'maxOut',
  label: '最大输出 Tokens',
  chips: [
    ['16K', '16384'],
    ['32K', '32768'],
    ['64K', '65536'],
    ['128K', '128000'],
    ['256K', '256000'],
  ],
  placeholder: '例如：8192',
} as const;

/** Turns API failures into the message shown inside forms and toasts. */
export function modelServiceErrorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.code === 'MODEL_IN_USE') {
      const occupied = modelInUseOccupancyText(error.details);
      if (occupied) return `该模型配置正被${occupied}引用，请先更换关联配置`;
    }
    const details = error.details as { issues?: unknown } | undefined;
    const issues = details?.issues;
    if (Array.isArray(issues) && issues.length > 0) {
      const first = issues[0] as { message?: unknown } | undefined;
      if (typeof first?.message === 'string' && first.message.trim()) {
        return first.message;
      }
    }
    return error.message || fallback;
  }
  return getApiErrorMessage(error, fallback);
}

interface DrawerShellProps {
  name: string;
  title: ReactNode;
  titleText: string;
  onClose: () => void;
  children: ReactNode;
  foot?: ReactNode;
  tools?: ReactNode;
}

function DrawerShell({ name, title, titleText, onClose, children, foot, tools }: DrawerShellProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <>
      <div className="msc-scrim" onClick={onClose} aria-hidden="true" />
      <section
        className={`msc-drawer msc-drawer--${name}`}
        role="dialog"
        aria-modal="true"
        aria-label={titleText}
      >
        <div className="msc-drawer_head">
          <h3>{title}</h3>
          {tools ? <div className="msc-drawer_head-tools">{tools}</div> : null}
          <button type="button" className="msc-ib" aria-label="关闭" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <div className="msc-drawer_body">{children}</div>
        {foot ? <div className="msc-drawer_foot">{foot}</div> : null}
      </section>
    </>,
    document.body,
  );
}

interface ModalShellProps {
  className?: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
  foot: ReactNode;
}

function ModalShell({ className = '', title, onClose, children, foot }: ModalShellProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <>
      <div className="msc-modal-scrim" onClick={onClose} aria-hidden="true" />
      <section
        className={`msc-modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="msc-modal__head">
          <h3>{title}</h3>
          <button type="button" className="msc-ib" aria-label="关闭" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <div className="msc-modal__body">{children}</div>
        <div className="msc-modal__foot">{foot}</div>
      </section>
    </>,
    document.body,
  );
}

function parseOptionalTokenBound(
  raw: string,
  label: string,
): { ok: true; value: number | null } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, message: `${label}需为 1 到 100000000 的整数或留空` };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 1 || value > 100_000_000) {
    return { ok: false, message: `${label}需为 1 到 100000000 的整数或留空` };
  }
  return { ok: true, value };
}

function parsePriceField(
  raw: string,
): { ok: true; value: number } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: '请输入 0 到 1000000 之间的数字' };
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    return { ok: false, message: '单价需为 0 到 1000000 之间的数字' };
  }
  return { ok: true, value };
}

function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  if (/[\u4e00-\u9fa5]/.test(trimmed)) return trimmed.slice(0, 1);
  const ascii = trimmed.replace(/[^A-Za-z0-9]/g, '');
  return ascii.slice(0, 2).toUpperCase() || '?';
}

function isCustomProvider(service: Pick<ModelServiceDto, 'provider_key' | 'display_name'>) {
  return isCustomProviderKey(service.provider_key) || /自建|自定义/.test(service.display_name);
}

export function resolveModelBrandKey(model: ModelDto, service: ModelServiceDto): string {
  return resolveKbModelBrandKey(
    { name: `${model.name} ${model.display_name ?? ''}`, service_id: service.id },
    [
      {
        id: service.id,
        display_name: service.display_name,
        provider_key: service.provider_key,
        base_url: getServiceBaseUrl(service),
        status: service.status,
      },
    ],
  );
}

export function modelInitialText(model: ModelDto): string {
  const text = (model.display_name || model.name || '?').trim();
  return text.charAt(0).toUpperCase() || '?';
}

/** Provider avatar for business rows: brand glyph, custom hex mark, or initial text. */
export function ProviderAvatar({
  service,
  size = 20,
}: {
  service: ModelServiceDto;
  size?: number;
}) {
  const custom = isCustomProvider(service);
  const brandKey = custom ? '' : getBrandKeyForService(service);
  return (
    <ProviderAvatarByKey
      brandKey={brandKey}
      custom={custom}
      fallback={initialOf(service.display_name)}
      size={size}
    />
  );
}

function ProviderAvatarByKey({
  brandKey,
  custom,
  fallback,
  size,
}: {
  brandKey: string;
  custom: boolean;
  fallback: string;
  size: number;
}) {
  if (custom) {
    return (
      <span style={{ display: 'inline-flex' }}>
        <HexYIcon size={size} />
      </span>
    );
  }
  if (brandKey) {
    return <ProviderBrandIcon brandKey={brandKey} size={size} />;
  }
  return <span>{fallback}</span>;
}

/* ------------------------------------------------------------------ */
/* 添加自定义服务商                                                    */
/* ------------------------------------------------------------------ */

export interface ProviderAddModalProps {
  onClose: () => void;
  onDone: (serviceId: string) => Promise<void> | void;
  showToast: ShowToast;
  /** 传入源服务时进入「复制服务商」模式：跳过预设列表，预填源配置（不复制密钥与模型）。 */
  duplicateSource?: ModelServiceDto | null;
  /** 当前全部服务商（用于生成同预设多实例的唯一 provider_key）。 */
  existingServices?: readonly ModelServiceDto[];
}

/** 预设选择 → 预填表单（锁定原型「添加自定义服务商」/「复制服务商」抽屉字段不变）。 */
export function ProviderAddModal({
  onClose,
  onDone,
  showToast,
  duplicateSource = null,
  existingServices = [],
}: ProviderAddModalProps) {
  const duplicating = Boolean(duplicateSource);
  const duplicatePrefill = duplicateSource
    ? getDuplicateProviderEndpointPrefill(duplicateSource)
    : { host: '', hostAnthropic: '' };
  const [step, setStep] = useState<'presets' | 'form'>(duplicating ? 'form' : 'presets');
  const [query, setQuery] = useState('');
  const [presetId, setPresetId] = useState('');
  const [name, setName] = useState(() =>
    duplicateSource ? buildDuplicateProviderName(duplicateSource.display_name) : '',
  );
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [host, setHost] = useState(duplicatePrefill.host);
  const [hostAnthropic, setHostAnthropic] = useState(duplicatePrefill.hostAnthropic);
  const [moreOpen, setMoreOpen] = useState(false);
  const [headers, setHeaders] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectedPreset = presetId ? getProviderPreset(presetId) : null;

  function choosePreset(preset: ProviderPreset | null) {
    setError('');
    setPresetId(preset ? preset.id : '');
    setApiKey('');
    setShowKey(false);
    setHeaders('');
    setMoreOpen(false);
    if (preset) {
      setName(preset.name);
      if (preset.endpointType === 'anthropic') {
        setHost('');
        setHostAnthropic(preset.host);
      } else {
        setHost(preset.host);
        setHostAnthropic('');
      }
    } else {
      setName('');
      setHost('');
      setHostAnthropic('');
    }
    setStep('form');
  }

  function backToPresets() {
    if (saving) return;
    setError('');
    setQuery('');
    setStep('presets');
  }

  async function save() {
    if (saving) return;
    setError('');
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请填写服务商名称');
      return;
    }
    if (trimmedName.length > 32) {
      setError('服务商名称不能超过 32 个字符');
      return;
    }
    const openaiHost = normalizeBaseUrlInput(host);
    const anthropicHost = normalizeBaseUrlInput(hostAnthropic);
    if (!openaiHost && !anthropicHost) {
      setError('请输入 API 地址');
      return;
    }
    for (const candidate of [openaiHost, anthropicHost]) {
      if (!candidate) continue;
      const hostError = validateBaseUrlInput(candidate);
      if (hostError) {
        setError(hostError);
        return;
      }
    }
    const trimmedKey = apiKey.trim();
    if (trimmedKey && (trimmedKey.length < 8 || trimmedKey.length > 512 || /\s/.test(trimmedKey))) {
      setError('API 密钥至少 8 位且不能包含空白字符');
      return;
    }
    const parsedHeaders = parseCustomHeadersInput(headers);
    if (!parsedHeaders.ok) {
      setError(parsedHeaders.message);
      return;
    }
    let payload: Record<string, unknown>;
    if (duplicateSource) {
      const built = buildDuplicateServicePayload({
        source: duplicateSource,
        existingServices,
        displayName: trimmedName,
        host,
        hostAnthropic,
        headersInput: headers,
        apiKey: trimmedKey,
      });
      if (!built.ok) {
        setError(built.message);
        return;
      }
      payload = built.payload;
    } else {
      // provider_key 显式取所选预设 ID；同预设第二实例自动顺延 `-2` 起（不与已有 key 冲突）。
      const providerKey = nextProviderKeyForNewService(
        existingServices,
        providerKeyForPresetId(presetId),
      );
      const endpoints: ModelServiceEndpointInput[] = [];
      if (openaiHost) {
        const openaiType = selectedPreset?.endpointType === 'gemini' ? 'gemini' : 'openai-chat';
        endpoints.push({ type: openaiType, base_url: openaiHost, is_default_chat: true });
      }
      if (anthropicHost) {
        endpoints.push({
          type: 'anthropic',
          base_url: anthropicHost,
          is_default_chat: !openaiHost,
        });
      }
      payload = {
        provider_key: providerKey,
        display_name: trimmedName,
        endpoints,
      };
      if (trimmedKey) payload.api_key = trimmedKey;
      if (Object.keys(parsedHeaders.headers).length > 0) {
        payload.custom_headers = parsedHeaders.headers;
      }
    }
    setSaving(true);
    try {
      const created = await apiRequest<ModelServiceDto>('/api/v1/model-services', {
        method: 'POST',
        body: payload,
      });
      showToast(duplicating ? '已复制服务商' : '已添加服务商', 'success');
      await onDone(created.id);
    } catch (err) {
      setError(modelServiceErrorText(err, duplicating ? '复制服务商失败' : '添加服务商失败'));
      setSaving(false);
    }
  }

  if (step === 'presets' && !duplicating) {
    const presets = filterProviderPresets(query);
    return (
      <ModalShell
        className="msc-modal--lg"
        title="添加服务商"
        onClose={onClose}
        foot={
          <div className="msc-modal__foot-right">
            <button type="button" className="msc-btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="msc-btn" onClick={() => choosePreset(null)}>
              自定义服务商
            </button>
          </div>
        }
      >
        <div className="msc-preset-search">
          <input
            className="msc-inp"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索服务商"
            aria-label="搜索服务商"
            autoComplete="off"
          />
        </div>
        {presets.length === 0 ? (
          <div className="msc-empty" style={{ minHeight: 90 }}>
            没有匹配的服务商预设
          </div>
        ) : (
          <div className="msc-preset-list" id="mscPresetList">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="msc-preset-row"
                data-msc-preset={preset.id}
                onClick={() => choosePreset(preset)}
              >
                <span className={`msc-preset-row__ico${preset.brandKey ? ' has-brand' : ''}`}>
                  {preset.brandKey ? (
                    <ProviderBrandIcon
                      brandKey={preset.brandKey}
                      size={20}
                      fallbackText={initialOf(preset.name)}
                    />
                  ) : (
                    initialOf(preset.name)
                  )}
                </span>
                <span className="msc-preset-row__txt">
                  <b>{preset.name}</b>
                  <small>{preset.desc || preset.host}</small>
                </span>
                <span className="msc-help-inline">选择</span>
              </button>
            ))}
          </div>
        )}
      </ModalShell>
    );
  }

  const title = duplicating
    ? '复制服务商'
    : selectedPreset
      ? `添加 ${selectedPreset.name}`
      : '添加自定义服务商';

  return (
    <ModalShell
      className="msc-modal--lg"
      title={title}
      onClose={() => {
        if (!saving) onClose();
      }}
      foot={
        <>
          {selectedPreset && !duplicating ? (
            <button
              type="button"
              className="msc-btn msc-btn--ghost"
              disabled={saving}
              onClick={backToPresets}
            >
              ← 重新选择预设
            </button>
          ) : null}
          <div className="msc-modal__foot-right">
            <button type="button" className="msc-btn" disabled={saving} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="msc-btn msc-btn--primary"
              disabled={saving}
              onClick={() => void save()}
            >
              {saving ? (duplicating ? '复制中…' : '保存中…') : duplicating ? '复制' : '添加'}
            </button>
          </div>
        </>
      }
    >
      <div className="msc-field">
        <label className="msc-field-title" htmlFor="mscPvName">
          服务商名称<span className="msc-req">*</span>
        </label>
        <input
          className="msc-inp"
          id="mscPvName"
          maxLength={32}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
          placeholder="例如：OpenAI"
          autoComplete="off"
        />
      </div>
      <div className="msc-field">
        <label className="msc-field-title" htmlFor="mscPvKey">
          API 密钥
        </label>
        <div className="msc-group-input">
          <input
            id="mscPvKey"
            type={showKey ? 'text' : 'password'}
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value);
              setError('');
            }}
            placeholder="输入 API 密钥"
            autoComplete="off"
          />
          <button
            type="button"
            className="msc-ib msc-ib--h20"
            aria-label="显示或隐藏密钥"
            onClick={() => setShowKey((prev) => !prev)}
          >
            <Icon name={showKey ? 'eye-off' : 'eye'} size={14} />
          </button>
          <button
            type="button"
            className="msc-ib msc-ib--h20"
            aria-label="复制密钥"
            title="复制密钥"
            disabled={!apiKey.trim() || saving}
            onClick={() => {
              const value = apiKey.trim();
              if (!value) return;
              void copyTextToClipboard(value).then((copied) => {
                showToast(
                  copied ? '已复制密钥' : '复制失败，请手动复制',
                  copied ? 'success' : 'error',
                );
              });
            }}
          >
            <Icon name="copy" size={14} />
          </button>
        </div>
      </div>
      <div className="msc-form-section">
        <div className="msc-form-section__title">端点设置</div>
        <div className="msc-form-section__fields">
          <div className="msc-field">
            <label className="msc-field-title" htmlFor="mscPvHost">
              OpenAI
            </label>
            <input
              className="msc-inp"
              id="mscPvHost"
              value={host}
              onChange={(event) => {
                setHost(event.target.value);
                setError('');
              }}
              placeholder="Base URL: https://example.com"
            />
            <span className="msc-field-help">输入 API 根地址以预览最终请求路径</span>
          </div>
          <div className="msc-field">
            <label className="msc-field-title" htmlFor="mscPvAnth">
              Anthropic
            </label>
            <input
              className="msc-inp"
              id="mscPvAnth"
              value={hostAnthropic}
              onChange={(event) => {
                setHostAnthropic(event.target.value);
                setError('');
              }}
              placeholder="Base URL: https://example.com"
            />
            <span className="msc-field-help">输入 API 根地址以预览最终请求路径</span>
          </div>
        </div>
      </div>
      <button
        type="button"
        className="msc-more-toggle"
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen((prev) => !prev)}
      >
        <span>更多选项</span>
        <Icon name={moreOpen ? 'chevron-up' : 'chevron-down'} size={14} />
      </button>
      {moreOpen ? (
        <div className="msc-form-card">
          <label className="msc-field-title" htmlFor="mscPvHeaders">
            自定义请求头（JSON）
          </label>
          <textarea
            className="msc-textarea"
            id="mscPvHeaders"
            value={headers}
            onChange={(event) => {
              setHeaders(event.target.value);
              setError('');
            }}
            placeholder='{"X-Custom-Header":"value"}'
          />
        </div>
      ) : null}
      {error ? (
        <p className="msc-form-error" role="alert">
          {error}
        </p>
      ) : null}
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* 编辑服务商（仅名称，按锁定原型）                                    */
/* ------------------------------------------------------------------ */

export interface ProviderEditDrawerProps {
  service: ModelServiceDto;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  showToast: ShowToast;
}

export function ProviderEditDrawer({
  service,
  onClose,
  onSaved,
  showToast,
}: ProviderEditDrawerProps) {
  const [name, setName] = useState(service.display_name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    if (saving) return;
    setError('');
    const trimmed = name.trim();
    if (!trimmed) {
      setError('服务商名称不能为空');
      return;
    }
    if (trimmed.length > 32) {
      setError('服务商名称不能超过 32 个字符');
      return;
    }
    if (trimmed === service.display_name) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}`, {
        method: 'PATCH',
        body: { display_name: trimmed },
      });
      showToast(`已保存「${trimmed}」`, 'success');
      await onSaved();
    } catch (err) {
      setError(modelServiceErrorText(err, '保存服务商失败'));
      setSaving(false);
    }
  }

  return (
    <DrawerShell
      name="provider"
      title="编辑"
      titleText="编辑服务商"
      onClose={() => {
        if (!saving) onClose();
      }}
      foot={
        <div className="msc-modal__foot-right">
          <button type="button" className="msc-btn" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="msc-btn msc-btn--primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      }
    >
      <div className="msc-field">
        <label className="msc-field-title" htmlFor="mscPvName">
          服务商名称<span className="msc-req">*</span>
        </label>
        <input
          className="msc-inp"
          id="mscPvName"
          maxLength={32}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
          placeholder="例如：OpenAI"
          autoComplete="off"
        />
      </div>
      {error ? (
        <p className="msc-form-error" role="alert">
          {error}
        </p>
      ) : null}
    </DrawerShell>
  );
}

/* ------------------------------------------------------------------ */
/* 模型添加 / 编辑                                                     */
/* ------------------------------------------------------------------ */

function ChipsGroup({
  label,
  items,
  selected,
  disabled,
  onToggle,
}: {
  label: string;
  items: readonly { value: string; label: string; icon: IconName }[];
  selected: readonly string[];
  disabled?: boolean;
  onToggle: (value: string) => void;
}) {
  return (
    <div className="msc-edit-group">
      <div className="msc-edit-label">{label}</div>
      <div className="msc-chips" role="group" aria-label={label}>
        {items.map((item) => {
          const on = selected.includes(item.value);
          return (
            <button
              key={item.value}
              type="button"
              className="msc-chip msc-chip--icon"
              aria-pressed={on}
              disabled={disabled}
              onClick={() => onToggle(item.value)}
            >
              <Icon name={item.icon} size={14} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ContextCard({
  ctx,
  maxOut,
  disabled,
  onCtxChange,
  onCtxBlur,
  onCtxChip,
  onMaxOutChange,
  onMaxOutBlur,
  onMaxOutChip,
}: {
  ctx: string;
  maxOut: string;
  disabled?: boolean;
  onCtxChange: (value: string) => void;
  onCtxBlur: () => void;
  onCtxChip: (value: string) => void;
  onMaxOutChange: (value: string) => void;
  onMaxOutBlur: () => void;
  onMaxOutChip: (value: string) => void;
}) {
  const groups = [
    {
      ...CONTEXT_GROUP,
      value: ctx,
      onChange: onCtxChange,
      onBlur: onCtxBlur,
      onChip: onCtxChip,
    },
    {
      ...MAX_OUTPUT_GROUP,
      value: maxOut,
      onChange: onMaxOutChange,
      onBlur: onMaxOutBlur,
      onChip: onMaxOutChip,
    },
  ];
  return (
    <div className="msc-ctx-card">
      {groups.map((group) => (
        <div key={group.key} className="msc-ctx-field">
          <div className="msc-edit-label">{group.label}</div>
          <div className="msc-ctx-chips">
            {group.chips.map(([chipLabel, chipValue]) => (
              <button
                key={chipValue}
                type="button"
                className="msc-ctx-chip"
                aria-pressed={group.value === chipValue}
                title={chipValue}
                disabled={disabled}
                onClick={() => group.onChip(chipValue)}
              >
                {chipLabel}
              </button>
            ))}
          </div>
          <input
            className="msc-inp msc-ctx-num"
            type="number"
            min={1}
            step={1}
            value={group.value}
            disabled={disabled}
            onChange={(event) => group.onChange(event.target.value)}
            onBlur={group.onBlur}
            onKeyDown={(event) => {
              if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            }}
            placeholder="例如：128000"
            aria-label={group.label}
          />
        </div>
      ))}
    </div>
  );
}

export interface ModelAddModalProps {
  service: ModelServiceDto;
  onClose: () => void;
  onDone: () => Promise<void> | void;
  showToast: ShowToast;
}

export function ModelAddModal({ service, onClose, onDone, showToast }: ModelAddModalProps) {
  const [modelId, setModelId] = useState('');
  const [modelName, setModelName] = useState('');
  const [group, setGroup] = useState('');
  const [kinds, setKinds] = useState<string[]>(['text']);
  const [caps, setCaps] = useState<string[]>([]);
  const [ctx, setCtx] = useState('');
  const [maxOut, setMaxOut] = useState('');
  const [moresOpen, setMoresOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  }

  async function save() {
    if (saving) return;
    setError('');
    const trimmedId = modelId.trim();
    if (!trimmedId) {
      setError('请填写模型 ID');
      return;
    }
    if (trimmedId.length > 160) {
      setError('模型 ID 不能超过 160 个字符');
      return;
    }
    const finalKinds = kinds.length > 0 ? kinds : ['text'];
    const ctxParsed = parseOptionalTokenBound(ctx, '上下文窗口');
    if (!ctxParsed.ok) {
      setError(ctxParsed.message);
      return;
    }
    const maxOutParsed = parseOptionalTokenBound(maxOut, '最大输出');
    if (!maxOutParsed.ok) {
      setError(maxOutParsed.message);
      return;
    }
    const trimmedName = modelName.trim();
    const payload: Record<string, unknown> = {
      service_id: service.id,
      name: trimmedId,
      model_type: legacyModelTypeFromKinds(finalKinds),
      model_group: group.trim() || guessModelGroupFromName(trimmedId),
      model_kinds: finalKinds,
    };
    if (trimmedName) payload.display_name = trimmedName;
    if (caps.length > 0) payload.capabilities = { caps };
    if (ctxParsed.value !== null) payload.context_window = ctxParsed.value;
    if (maxOutParsed.value !== null) payload.max_output_tokens = maxOutParsed.value;
    setSaving(true);
    try {
      await apiRequest<ModelDto>('/api/v1/models', { method: 'POST', body: payload });
      showToast('已添加模型', 'success');
      await onDone();
    } catch (err) {
      setError(modelServiceErrorText(err, '添加模型失败'));
      setSaving(false);
    }
  }

  return (
    <ModalShell
      className="msc-modal--md msc-modal--model"
      title="添加模型"
      onClose={() => {
        if (!saving) onClose();
      }}
      foot={
        <div className="msc-modal__foot-right">
          <button type="button" className="msc-btn" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="msc-btn msc-btn--primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? '保存中…' : '添加模型'}
          </button>
        </div>
      }
    >
      <div className="msc-model-form">
        <div className="msc-model-field-list">
          <div className="msc-mfield--h">
            <label className="msc-field-title" htmlFor="mscMId">
              模型 ID<span className="msc-req">*</span>
            </label>
            <input
              className="msc-inp"
              id="mscMId"
              maxLength={160}
              value={modelId}
              onChange={(event) => {
                setModelId(event.target.value);
                setError('');
              }}
              placeholder="例如：gpt-5.5"
              autoComplete="off"
            />
          </div>
          <div className="msc-mfield--h">
            <label className="msc-field-title" htmlFor="mscMName">
              模型名称
            </label>
            <input
              className="msc-inp"
              id="mscMName"
              maxLength={160}
              value={modelName}
              onChange={(event) => setModelName(event.target.value)}
              placeholder="例如：GPT-5.5"
            />
          </div>
          <div className="msc-mfield--h">
            <label className="msc-field-title" htmlFor="mscMGroup">
              分组名称
            </label>
            <input
              className="msc-inp"
              id="mscMGroup"
              maxLength={60}
              value={group}
              onChange={(event) => setGroup(event.target.value)}
              placeholder="例如：ChatGPT"
            />
          </div>
        </div>
        <button
          type="button"
          className="msc-model-more"
          aria-expanded={moresOpen}
          onClick={() => setMoresOpen((prev) => !prev)}
        >
          更多设置
          <Icon name={moresOpen ? 'chevron-up' : 'chevron-down'} size={16} />
        </button>
        {moresOpen ? (
          <div className="msc-model-fields">
            <div className="msc-edit-card">
              <ChipsGroup
                label="模型类型"
                items={KIND_CHIPS}
                selected={kinds}
                disabled={saving}
                onToggle={(value) => setKinds((prev) => toggle(prev, value))}
              />
              <ChipsGroup
                label="模型能力"
                items={CAPABILITY_CHIPS}
                selected={caps}
                disabled={saving}
                onToggle={(value) => setCaps((prev) => toggle(prev, value))}
              />
              <ChipsGroup
                label="输入模态"
                items={MODALITY_CHIPS}
                selected={caps}
                disabled={saving}
                onToggle={(value) => setCaps((prev) => toggle(prev, value))}
              />
            </div>
            <ContextCard
              ctx={ctx}
              maxOut={maxOut}
              disabled={saving}
              onCtxChange={setCtx}
              onCtxBlur={() => undefined}
              onCtxChip={setCtx}
              onMaxOutChange={setMaxOut}
              onMaxOutBlur={() => undefined}
              onMaxOutChip={setMaxOut}
            />
          </div>
        ) : null}
        {error ? (
          <p className="msc-form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </ModalShell>
  );
}

interface ModelDraft {
  displayName: string;
  group: string;
  kinds: string[];
  caps: string[];
  capabilities: Record<string, unknown>;
  ctx: string;
  maxOut: string;
  inputPrice: string;
  outputPrice: string;
}

function buildModelDraft(model: ModelDto): ModelDraft {
  return {
    displayName: model.display_name || model.name,
    group: model.model_group ?? '',
    kinds: getModelKinds(model),
    caps: getModelCaps(model),
    capabilities: { ...model.capabilities },
    ctx: model.context_window != null ? String(model.context_window) : '',
    maxOut: model.max_output_tokens != null ? String(model.max_output_tokens) : '',
    inputPrice:
      Number(model.input_price_per_million ?? 0) > 0 ? String(model.input_price_per_million) : '',
    outputPrice:
      Number(model.output_price_per_million ?? 0) > 0 ? String(model.output_price_per_million) : '',
  };
}

function draftTokenNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export interface ModelEditDrawerProps {
  service: ModelServiceDto;
  model: ModelDto;
  onClose: () => void;
  refreshAll: () => Promise<unknown>;
  showToast: ShowToast;
}

export function ModelEditDrawer({
  service,
  model,
  onClose,
  refreshAll,
  showToast,
}: ModelEditDrawerProps) {
  const committedRef = useRef<ModelDraft>(buildModelDraft(model));
  const busyRef = useRef(false);
  const [draft, setDraft] = useState<ModelDraft>(() => buildModelDraft(model));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [moresOpen, setMoresOpen] = useState(true);

  async function commit(next: ModelDraft, patch: Record<string, unknown>) {
    if (busyRef.current) return;
    if (Object.keys(patch).length === 0) {
      setDraft(next);
      setError('');
      return;
    }
    const previous = committedRef.current;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setDraft(next);
    try {
      await apiRequest<ModelDto>(`/api/v1/models/${model.id}`, {
        method: 'PATCH',
        body: patch,
      });
      committedRef.current = next;
      await refreshAll();
    } catch (err) {
      setDraft(previous);
      setError(modelServiceErrorText(err, '保存模型失败'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function toggleCapFrom(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  }

  function toggleKind(value: string) {
    if (busyRef.current) return;
    const has = draft.kinds.includes(value);
    const nextKinds = has ? draft.kinds.filter((item) => item !== value) : [...draft.kinds, value];
    if (nextKinds.length === 0) {
      setError('至少选择一个模型类型');
      return;
    }
    void commit({ ...draft, kinds: nextKinds }, { model_kinds: nextKinds });
  }

  function toggleCap(value: string) {
    if (busyRef.current) return;
    setError('');
    const nextCaps = toggleCapFrom(draft.caps, value);
    const nextCapabilities = { ...draft.capabilities, caps: nextCaps };
    void commit(
      { ...draft, caps: nextCaps, capabilities: nextCapabilities },
      { capabilities: nextCapabilities },
    );
  }

  function setTokenValue(field: 'ctx' | 'maxOut', value: string) {
    if (busyRef.current) return;
    const next = { ...draft, [field]: value };
    const nextNumber = value.trim() === '' ? null : Number(value);
    const committedNumber = draftTokenNumber(committedRef.current[field]);
    if (nextNumber === committedNumber) {
      setDraft(next);
      setError('');
      return;
    }
    const patchKey = field === 'ctx' ? 'context_window' : 'max_output_tokens';
    void commit(next, { [patchKey]: nextNumber });
  }

  function commitTokenInput(field: 'ctx' | 'maxOut') {
    const label = field === 'ctx' ? '上下文窗口' : '最大输出';
    const parsed = parseOptionalTokenBound(draft[field], label);
    if (!parsed.ok) {
      setError(parsed.message);
      setDraft((prev) => ({ ...prev, [field]: committedRef.current[field] }));
      return;
    }
    const next = { ...draft, [field]: parsed.value === null ? '' : String(parsed.value) };
    const committedNumber = draftTokenNumber(committedRef.current[field]);
    if (parsed.value === committedNumber) {
      setDraft(next);
      setError('');
      return;
    }
    const patchKey = field === 'ctx' ? 'context_window' : 'max_output_tokens';
    void commit(next, { [patchKey]: parsed.value });
  }

  function commitDisplayName() {
    if (busyRef.current) return;
    const trimmed = draft.displayName.trim();
    const previous = committedRef.current.displayName;
    if (trimmed === previous) {
      setDraft((prev) => ({ ...prev, displayName: previous }));
      setError('');
      return;
    }
    if (!trimmed) {
      setError('模型名称不能为空');
      setDraft((prev) => ({ ...prev, displayName: previous }));
      return;
    }
    if (trimmed.length > 160) {
      setError('模型名称不能超过 160 个字符');
      setDraft((prev) => ({ ...prev, displayName: previous }));
      return;
    }
    void commit({ ...draft, displayName: trimmed }, { display_name: trimmed });
  }

  function commitGroup() {
    if (busyRef.current) return;
    const trimmed = draft.group.trim();
    const previous = committedRef.current.group;
    if (trimmed === previous) {
      setDraft((prev) => ({ ...prev, group: previous }));
      setError('');
      return;
    }
    if (trimmed.length > 60) {
      setError('分组名称不能超过 60 个字符');
      setDraft((prev) => ({ ...prev, group: previous }));
      return;
    }
    void commit({ ...draft, group: trimmed }, { model_group: trimmed });
  }

  function commitPrice(field: 'inputPrice' | 'outputPrice') {
    if (busyRef.current) return;
    const raw = draft[field].trim();
    const previous = committedRef.current[field];
    if (raw === previous) {
      setDraft((prev) => ({ ...prev, [field]: previous }));
      setError('');
      return;
    }
    const parsed = parsePriceField(raw);
    if (!parsed.ok) {
      setError(parsed.message);
      setDraft((prev) => ({ ...prev, [field]: previous }));
      return;
    }
    const normalized = String(parsed.value);
    const next = { ...draft, [field]: normalized };
    const patchKey =
      field === 'inputPrice' ? 'input_price_per_million' : 'output_price_per_million';
    void commit(next, { [patchKey]: parsed.value });
  }

  async function copyModelId() {
    try {
      await navigator.clipboard.writeText(model.name);
      showToast('已复制', 'success');
    } catch {
      showToast('复制失败', 'error');
    }
  }

  return (
    <DrawerShell name="model" title="编辑模型" titleText="编辑模型" onClose={onClose}>
      <div className="msc-mfield-v">
        <span className="msc-field-title">模型 ID</span>
        <div className="msc-readonly-row">
          <input className="msc-inp" value={model.name} disabled aria-label="模型 ID" />
          <button
            type="button"
            className="msc-ib"
            aria-label="复制模型 ID"
            title="复制模型 ID"
            onClick={() => void copyModelId()}
          >
            <Icon name="copy" size={14} />
          </button>
        </div>
      </div>
      <div className="msc-mfield-v">
        <label className="msc-field-title" htmlFor="mscMfName">
          模型名称
        </label>
        <input
          className="msc-inp"
          id="mscMfName"
          maxLength={160}
          value={draft.displayName}
          disabled={busy}
          onChange={(event) => {
            setDraft((prev) => ({ ...prev, displayName: event.target.value }));
            setError('');
          }}
          onBlur={commitDisplayName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
          }}
          placeholder="模型名称"
        />
      </div>
      <div className="msc-mfield-v">
        <label className="msc-field-title" htmlFor="mscMfGroup">
          分组名称
        </label>
        <input
          className="msc-inp"
          id="mscMfGroup"
          maxLength={60}
          value={draft.group}
          disabled={busy}
          onChange={(event) => {
            setDraft((prev) => ({ ...prev, group: event.target.value }));
            setError('');
          }}
          onBlur={commitGroup}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
          }}
          placeholder="例如：deepseek-chat"
        />
      </div>
      <button
        type="button"
        className="msc-model-more msc-model-more-toggle--drawer"
        aria-expanded={moresOpen}
        onClick={() => setMoresOpen((prev) => !prev)}
      >
        更多设置
        <Icon name={moresOpen ? 'chevron-up' : 'chevron-down'} size={16} />
      </button>
      {error ? (
        <p className="msc-form-error" role="alert">
          {error}
        </p>
      ) : null}
      {moresOpen ? (
        <div className="msc-model-fields">
          <div className="msc-edit-card">
            <ChipsGroup
              label="模型类型"
              items={KIND_CHIPS}
              selected={draft.kinds}
              disabled={busy}
              onToggle={toggleKind}
            />
            <ChipsGroup
              label="模型能力"
              items={CAPABILITY_CHIPS}
              selected={draft.caps}
              disabled={busy}
              onToggle={toggleCap}
            />
            <ChipsGroup
              label="输入模态"
              items={MODALITY_CHIPS}
              selected={draft.caps}
              disabled={busy}
              onToggle={toggleCap}
            />
          </div>
          <ContextCard
            ctx={draft.ctx}
            maxOut={draft.maxOut}
            disabled={busy}
            onCtxChange={(value) => setDraft((prev) => ({ ...prev, ctx: value }))}
            onCtxBlur={() => commitTokenInput('ctx')}
            onCtxChip={(value) => setTokenValue('ctx', value)}
            onMaxOutChange={(value) => setDraft((prev) => ({ ...prev, maxOut: value }))}
            onMaxOutBlur={() => commitTokenInput('maxOut')}
            onMaxOutChip={(value) => setTokenValue('maxOut', value)}
          />
          <div className="msc-price-card">
            <div className="msc-edit-label" style={{ fontWeight: 600, color: 'var(--color-text)' }}>
              模型定价
            </div>
            <div className="msc-price-grid">
              <label>
                输入价格
                <input
                  className="msc-inp"
                  type="number"
                  step="any"
                  min={0}
                  value={draft.inputPrice}
                  disabled={busy}
                  onChange={(event) => {
                    setDraft((prev) => ({ ...prev, inputPrice: event.target.value }));
                    setError('');
                  }}
                  onBlur={() => commitPrice('inputPrice')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                  }}
                  placeholder="0.32"
                />
              </label>
              <label>
                输出价格
                <input
                  className="msc-inp"
                  type="number"
                  step="any"
                  min={0}
                  value={draft.outputPrice}
                  disabled={busy}
                  onChange={(event) => {
                    setDraft((prev) => ({ ...prev, outputPrice: event.target.value }));
                    setError('');
                  }}
                  onBlur={() => commitPrice('outputPrice')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                  }}
                  placeholder="0.89"
                />
              </label>
            </div>
            <div className="msc-edit-note">单位：¥ / 百万 Tokens</div>
          </div>
        </div>
      ) : null}
      <span className="msc-field-help">所属服务商：{service.display_name}</span>
    </DrawerShell>
  );
}

/* ------------------------------------------------------------------ */
/* API 密钥抽屉（基础：列表 / 启停 / 删除 / 新增，按契约能力）         */
/* ------------------------------------------------------------------ */

export interface KeysDrawerProps {
  service: ModelServiceDto;
  onClose: () => void;
  refreshAll: () => Promise<unknown>;
  showToast: ShowToast;
}

type KeyCheckState =
  | { status: 'checking' }
  | { status: 'ok'; latency: number }
  | { status: 'failed'; latency?: number; message: string; errorCode?: string | null };

function keyCheckSummary(check: KeyCheckState): string {
  if (check.status === 'checking') return '检查中…';
  if (check.status === 'ok') return `通过 · ${check.latency}ms`;
  const latency = typeof check.latency === 'number' ? ` · ${check.latency}ms` : '';
  return `失败${latency} · ${check.message}`;
}

export function KeysDrawer({ service, onClose, refreshAll, showToast }: KeysDrawerProps) {
  const keys = service.keys ?? [];
  const enabledCount = keys.filter((item) => item.enabled).length;
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editKey, setEditKey] = useState('');
  const [editInitialKey, setEditInitialKey] = useState('');
  const [showEdit, setShowEdit] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ModelServiceKeyDto | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealingIds, setRevealingIds] = useState<Set<string>>(new Set());
  const [checkResults, setCheckResults] = useState<Record<string, KeyCheckState>>({});
  const [checkingAll, setCheckingAll] = useState(false);
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const anyChecking = Object.values(checkResults).some((item) => item.status === 'checking');

  function closeEdit() {
    setEditingId(null);
    setEditLabel('');
    setEditKey('');
    setEditInitialKey('');
    setShowEdit(false);
  }

  async function revealKeyValue(keyId: string): Promise<string | null> {
    const cached = revealed[keyId];
    if (cached) return cached;
    setRevealingIds((prev) => new Set(prev).add(keyId));
    try {
      const result = await apiRequest<ModelServiceKeyRevealDto>(
        `/api/v1/model-services/${service.id}/keys/${keyId}/reveal`,
        { method: 'POST' },
      );
      setRevealed((prev) => ({ ...prev, [keyId]: result.api_key }));
      return result.api_key;
    } catch (err) {
      showToast(modelServiceErrorText(err, '读取密钥失败'), 'error');
      return null;
    } finally {
      setRevealingIds((prev) => {
        const next = new Set(prev);
        next.delete(keyId);
        return next;
      });
    }
  }

  async function toggleReveal(keyId: string) {
    if (revealed[keyId]) {
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[keyId];
        return next;
      });
      return;
    }
    await revealKeyValue(keyId);
  }

  async function copyKey(keyId: string) {
    const plain = revealed[keyId] ?? (await revealKeyValue(keyId));
    if (!plain) return;
    const copied = await copyTextToClipboard(plain);
    showToast(copied ? '已复制密钥' : '复制失败，请手动复制', copied ? 'success' : 'error');
  }

  async function addKey() {
    if (busyRef.current) return;
    setError('');
    const labelResult = normalizeKeyLabelInput(newLabel);
    if (!labelResult.ok) {
      setError(labelResult.message);
      return;
    }
    const keyError = validateApiKeyInput(newKey);
    if (keyError) {
      setError(keyError);
      return;
    }
    const value = newKey.trim();
    busyRef.current = true;
    setBusy(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}/keys`, {
        method: 'POST',
        body: { api_key: value, label: labelResult.label },
      });
      setNewKey('');
      setNewLabel('');
      setShowNew(false);
      setAdding(false);
      showToast('已新增密钥', 'success');
      await refreshAll();
    } catch (err) {
      const message = modelServiceErrorText(err, '新增密钥失败');
      setError(message);
      if (err instanceof ApiError && err.code === 'CONFLICT') {
        showToast(message || '该密钥已存在', 'error');
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function startEdit(key: ModelServiceKeyDto) {
    if (busyRef.current) return;
    setError('');
    const plain = await revealKeyValue(key.id);
    if (plain === null) return;
    setAdding(false);
    setNewKey('');
    setNewLabel('');
    setEditingId(key.id);
    setEditLabel(key.label ?? '');
    setEditKey(plain);
    setEditInitialKey(plain);
    setShowEdit(false);
  }

  async function saveEdit(key: ModelServiceKeyDto) {
    if (busyRef.current) return;
    setError('');
    const labelResult = normalizeKeyLabelInput(editLabel);
    if (!labelResult.ok) {
      setError(labelResult.message);
      return;
    }
    const keyError = validateApiKeyInput(editKey);
    if (keyError) {
      setError(keyError);
      return;
    }
    const value = editKey.trim();
    const body: { label?: string | null; api_key?: string } = {};
    if ((labelResult.label ?? null) !== (key.label ?? null)) body.label = labelResult.label;
    if (value !== editInitialKey) body.api_key = value;
    if (body.label === undefined && body.api_key === undefined) {
      closeEdit();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}/keys/${key.id}`, {
        method: 'PATCH',
        body,
      });
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[key.id];
        return next;
      });
      setCheckResults((prev) => {
        const next = { ...prev };
        delete next[key.id];
        return next;
      });
      closeEdit();
      showToast('已保存密钥', 'success');
      await refreshAll();
    } catch (err) {
      const message = modelServiceErrorText(err, '保存密钥失败');
      setError(message);
      if (err instanceof ApiError && err.code === 'CONFLICT') {
        showToast(message || '该密钥已存在', 'error');
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function toggleKey(keyId: string, enabled: boolean) {
    if (busyRef.current) return;
    setError('');
    busyRef.current = true;
    setBusy(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}/keys/${keyId}`, {
        method: 'PATCH',
        body: { enabled },
      });
      await refreshAll();
    } catch (err) {
      setError(modelServiceErrorText(err, '更新密钥失败'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function confirmDelete() {
    const key = pendingDelete;
    if (!key || busyRef.current) return;
    setError('');
    busyRef.current = true;
    setBusy(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}/keys/${key.id}`, {
        method: 'DELETE',
      });
      setPendingDelete(null);
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[key.id];
        return next;
      });
      setCheckResults((prev) => {
        const next = { ...prev };
        delete next[key.id];
        return next;
      });
      if (editingId === key.id) closeEdit();
      showToast('已删除密钥', 'success');
      await refreshAll();
    } catch (err) {
      setPendingDelete(null);
      setError(modelServiceErrorText(err, '删除密钥失败'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function checkKey(keyId: string) {
    if (checkingAll || checkResults[keyId]?.status === 'checking') return;
    setCheckResults((prev) => ({ ...prev, [keyId]: { status: 'checking' } }));
    try {
      const result = await apiRequest<ModelServiceKeyCheckResultDto>(
        `/api/v1/model-services/${service.id}/keys/${keyId}/check`,
        { method: 'POST' },
      );
      const latency = Math.round(result.latency_ms ?? 0);
      setCheckResults((prev) => ({
        ...prev,
        [keyId]: result.ok
          ? { status: 'ok', latency }
          : {
              status: 'failed',
              latency,
              message: result.message || '连接失败',
              errorCode: result.error_code ?? null,
            },
      }));
      if (result.ok) {
        showToast(`密钥检查通过（${latency}ms）`, 'success');
      } else {
        showToast(`密钥检查失败：${result.message || '请检查密钥配置'}`, 'error');
      }
    } catch (err) {
      const message = modelServiceErrorText(err, '密钥检查失败');
      setCheckResults((prev) => ({
        ...prev,
        [keyId]: { status: 'failed', message },
      }));
      showToast(`密钥检查失败：${message}`, 'error');
    }
  }

  async function checkAllKeys() {
    if (checkingAll || keys.length === 0) return;
    setCheckingAll(true);
    setCheckResults((prev) => {
      const next = { ...prev };
      for (const key of keys) next[key.id] = { status: 'checking' };
      return next;
    });
    try {
      const result = await apiRequest<ModelServiceKeyCheckAllDto>(
        `/api/v1/model-services/${service.id}/keys/check-all`,
        { method: 'POST' },
      );
      const nextResults: Record<string, KeyCheckState> = {};
      for (const key of keys) {
        const item = result.results.find((entry) => entry.key_id === key.id);
        if (!item) {
          nextResults[key.id] = { status: 'failed', message: '未返回检查结果' };
          continue;
        }
        const latency = Math.round(item.latency_ms ?? 0);
        nextResults[key.id] = item.ok
          ? { status: 'ok', latency }
          : {
              status: 'failed',
              latency,
              message: item.message || '连接失败',
              errorCode: item.error_code ?? null,
            };
      }
      setCheckResults((prev) => ({ ...prev, ...nextResults }));
      const passed = result.results.filter((item) => item.ok).length;
      const failed = result.results.length - passed;
      showToast(
        failed === 0
          ? `全部密钥检查通过（${passed} 条）`
          : `全部检查完成：${passed} 条通过，${failed} 条失败`,
        failed === 0 ? 'success' : 'error',
      );
    } catch (err) {
      const message = modelServiceErrorText(err, '全部检查失败');
      setCheckResults((prev) => {
        const next = { ...prev };
        for (const key of keys) delete next[key.id];
        return next;
      });
      setError(message);
      showToast(`全部检查失败：${message}`, 'error');
    } finally {
      setCheckingAll(false);
    }
  }

  function draftInputs(options: {
    labelValue: string;
    onLabelChange: (value: string) => void;
    keyValue: string;
    onKeyChange: (value: string) => void;
    showKey: boolean;
    onToggleShow: () => void;
    labelAria: string;
    keyAria: string;
  }) {
    return (
      <div className="msc-keys-draft">
        <input
          className="msc-inp"
          value={options.labelValue}
          disabled={busy}
          onChange={(event) => options.onLabelChange(event.target.value)}
          placeholder="标签（可选）"
          aria-label={options.labelAria}
          autoComplete="off"
        />
        <div className="msc-group-input">
          <input
            type={options.showKey ? 'text' : 'password'}
            value={options.keyValue}
            disabled={busy}
            onChange={(event) => options.onKeyChange(event.target.value)}
            placeholder="API 密钥"
            aria-label={options.keyAria}
            autoComplete="off"
          />
          <button
            type="button"
            className="msc-ib msc-ib--h20"
            aria-label="显示或隐藏"
            title="显示或隐藏"
            disabled={busy}
            onClick={options.onToggleShow}
          >
            <Icon name={options.showKey ? 'eye-off' : 'eye'} size={14} />
          </button>
        </div>
      </div>
    );
  }

  const title = (
    <>
      API 密钥管理{' '}
      <span className="msc-help-ico" title="管理该服务商可用的 API 密钥">
        <Icon name="circle-help" size={14} />
      </span>
    </>
  );

  return (
    <>
      <DrawerShell
        name="keys"
        title={title}
        titleText="API 密钥管理"
        onClose={onClose}
        tools={
          <button
            type="button"
            className="msc-btn msc-btn--sm"
            title={keys.length === 0 ? '暂无密钥可检查' : '检查全部密钥'}
            disabled={
              adding ||
              editingId !== null ||
              busy ||
              checkingAll ||
              anyChecking ||
              keys.length === 0
            }
            onClick={() => void checkAllKeys()}
          >
            <Icon name="refresh-cw" size={12} />
            {checkingAll ? '检查中…' : '全部检查'}
          </button>
        }
        foot={<span className="msc-help-inline">{`${enabledCount} / ${keys.length} 已启用`}</span>}
      >
        <div className="msc-keys-wrap">
          <div className="msc-keys-box">
            {keys.length === 0 && !adding ? (
              <div className="msc-keys-empty">未配置 API 密钥</div>
            ) : null}
            {keys.map((key) => {
              const isLastEnabled = key.enabled && enabledCount <= 1;
              const isRevealed = Object.prototype.hasOwnProperty.call(revealed, key.id);
              const isRevealing = revealingIds.has(key.id);
              const check = checkResults[key.id];
              if (editingId === key.id) {
                return (
                  <div key={key.id} className="msc-keyrow">
                    <div className="msc-keys-draft-row">
                      {draftInputs({
                        labelValue: editLabel,
                        onLabelChange: (value) => {
                          setEditLabel(value);
                          setError('');
                        },
                        keyValue: editKey,
                        onKeyChange: (value) => {
                          setEditKey(value);
                          setError('');
                        },
                        showKey: showEdit,
                        onToggleShow: () => setShowEdit((prev) => !prev),
                        labelAria: '编辑密钥标签',
                        keyAria: '编辑 API 密钥',
                      })}
                      <div className="msc-keys-draft-acts">
                        <button
                          type="button"
                          className="msc-key-icon-btn"
                          aria-label="保存"
                          title="保存"
                          disabled={busy}
                          onClick={() => void saveEdit(key)}
                        >
                          <Icon name="check" size={12} />
                        </button>
                        <button
                          type="button"
                          className="msc-key-icon-btn is-danger"
                          aria-label="取消"
                          title="取消"
                          disabled={busy}
                          onClick={() => {
                            closeEdit();
                            setError('');
                          }}
                        >
                          <Icon name="x" size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }
              return (
                <div key={key.id} className="msc-keyrow">
                  <div className="msc-key-row-main">
                    {key.label ? <span className="msc-key-label">{key.label}</span> : null}
                    <button
                      type="button"
                      className="msc-key-value"
                      title="点击复制密钥"
                      disabled={busy || isRevealing}
                      onClick={() => void copyKey(key.id)}
                    >
                      {isRevealed ? revealed[key.id] : `••••••••••••${key.api_key_last4}`}
                    </button>
                    {check ? (
                      <span
                        className={`msc-key-result${
                          check.status === 'ok'
                            ? ' is-ok'
                            : check.status === 'failed'
                              ? ' is-failed'
                              : ''
                        }`}
                        title={keyCheckSummary(check)}
                      >
                        {keyCheckSummary(check)}
                      </span>
                    ) : null}
                  </div>
                  <div className="msc-key-acts">
                    <button
                      type="button"
                      className="msc-ib msc-ib--h20"
                      aria-label="检查密钥"
                      title="检查"
                      disabled={busy || checkingAll || check?.status === 'checking'}
                      onClick={() => void checkKey(key.id)}
                    >
                      <Icon name="play" size={12} />
                    </button>
                    <button
                      type="button"
                      className="msc-ib msc-ib--h20"
                      aria-label="复制密钥"
                      title="复制"
                      disabled={busy || isRevealing}
                      onClick={() => void copyKey(key.id)}
                    >
                      <Icon name="copy" size={12} />
                    </button>
                    <button
                      type="button"
                      className="msc-ib msc-ib--h20"
                      aria-label={isRevealed ? '隐藏密钥' : '显示密钥'}
                      title={isRevealed ? '隐藏' : '显示'}
                      disabled={busy || isRevealing}
                      onClick={() => void toggleReveal(key.id)}
                    >
                      <Icon name={isRevealed ? 'eye-off' : 'eye'} size={12} />
                    </button>
                    <button
                      type="button"
                      className="msc-ib msc-ib--h20"
                      aria-label="编辑密钥"
                      title="编辑"
                      disabled={busy || isRevealing}
                      onClick={() => void startEdit(key)}
                    >
                      <Icon name="pencil" size={12} />
                    </button>
                    <button
                      type="button"
                      className="msc-ib is-danger msc-ib--h20"
                      aria-label="删除密钥"
                      title="删除"
                      disabled={busy}
                      onClick={() => setPendingDelete(key)}
                    >
                      <Icon name="trash" size={12} />
                    </button>
                    <button
                      type="button"
                      className="msc-switch msc-switch--sm"
                      role="switch"
                      aria-checked={key.enabled}
                      aria-label="启用或停用密钥"
                      title={isLastEnabled ? '至少保留一把启用的密钥' : '启用或停用'}
                      disabled={busy || isLastEnabled}
                      onClick={() => void toggleKey(key.id, !key.enabled)}
                    />
                  </div>
                </div>
              );
            })}
            {adding ? (
              <div className="msc-keyrow">
                <div className="msc-keys-draft-row">
                  {draftInputs({
                    labelValue: newLabel,
                    onLabelChange: (value) => {
                      setNewLabel(value);
                      setError('');
                    },
                    keyValue: newKey,
                    onKeyChange: (value) => {
                      setNewKey(value);
                      setError('');
                    },
                    showKey: showNew,
                    onToggleShow: () => setShowNew((prev) => !prev),
                    labelAria: '密钥标签（可选）',
                    keyAria: '新的 API 密钥',
                  })}
                  <div className="msc-keys-draft-acts">
                    <button
                      type="button"
                      className="msc-key-icon-btn"
                      aria-label="保存"
                      title="保存"
                      disabled={busy}
                      onClick={() => void addKey()}
                    >
                      <Icon name="check" size={12} />
                    </button>
                    <button
                      type="button"
                      className="msc-key-icon-btn is-danger"
                      aria-label="取消"
                      title="取消"
                      disabled={busy}
                      onClick={() => {
                        setAdding(false);
                        setNewKey('');
                        setNewLabel('');
                        setShowNew(false);
                        setError('');
                      }}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
          {error ? (
            <p className="msc-form-error" role="alert">
              {error}
            </p>
          ) : null}
          <button
            type="button"
            className="msc-full-add"
            disabled={adding || editingId !== null || busy || checkingAll}
            onClick={() => {
              setEditingId(null);
              closeEdit();
              setAdding(true);
              setError('');
            }}
          >
            <Icon name="plus" size={14} />
            添加 API 密钥
          </button>
        </div>
      </DrawerShell>
      <ConfirmDialog
        open={pendingDelete !== null}
        title="删除 API 密钥"
        description={
          pendingDelete
            ? `确定删除${
                pendingDelete.label
                  ? `「${pendingDelete.label}」`
                  : `尾号 ${pendingDelete.api_key_last4} 的 API 密钥`
              }吗？删除后无法恢复。`
            : ''
        }
        confirmLabel="删除"
        cancelLabel="取消"
        danger
        busy={busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!busy) setPendingDelete(null);
        }}
      />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* API 设置抽屉（连接与流式 / 自定义请求头，均为契约真实字段）          */
/* ------------------------------------------------------------------ */

export interface ApiSettingsDrawerProps {
  service: ModelServiceDto;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  showToast: ShowToast;
}

interface EndpointDraft {
  key: string;
  id?: string;
  type: ModelEndpointType;
  base_url: string;
  is_default_chat: boolean;
}

interface HeaderRowDraft {
  key: string;
  value: string;
}

function ensureDefaultChatDraft(list: EndpointDraft[]): EndpointDraft[] {
  const hasChat = list.some((endpoint) => isChatEndpointType(endpoint.type));
  if (!hasChat) {
    return list.some((endpoint) => endpoint.is_default_chat)
      ? list.map((endpoint) => ({ ...endpoint, is_default_chat: false }))
      : list;
  }
  if (list.some((endpoint) => endpoint.is_default_chat && isChatEndpointType(endpoint.type))) {
    return list;
  }
  const firstChatIndex = list.findIndex((endpoint) => isChatEndpointType(endpoint.type));
  return list.map((endpoint, index) => ({
    ...endpoint,
    is_default_chat: index === firstChatIndex,
  }));
}

function initialEndpointDrafts(service: ModelServiceDto): EndpointDraft[] {
  const stored = Array.isArray(service.endpoints) ? service.endpoints : [];
  if (stored.length > 0) {
    return ensureDefaultChatDraft(
      stored.map((endpoint) => ({
        key: endpoint.id,
        id: endpoint.id,
        type: endpoint.type,
        base_url: endpoint.base_url,
        is_default_chat: endpoint.is_default_chat,
      })),
    );
  }
  return [
    {
      key: 'legacy-openai-chat',
      type: 'openai-chat',
      base_url: getServiceBaseUrl(service),
      is_default_chat: true,
    },
  ];
}

export function ApiSettingsDrawer({
  service,
  onClose,
  onSaved,
  showToast,
}: ApiSettingsDrawerProps) {
  const defaultHost = getServiceBaseUrl(service);
  const [endpoints, setEndpoints] = useState<EndpointDraft[]>(() => initialEndpointDrafts(service));
  const [headerMode, setHeaderMode] = useState<'kv' | 'json'>('kv');
  const [headerRows, setHeaderRows] = useState<HeaderRowDraft[]>(() =>
    Object.entries(service.custom_headers ?? {}).map(([key, value]) => ({ key, value })),
  );
  const [headersText, setHeadersText] = useState(formatCustomHeadersInput(service.custom_headers));
  const [timeout, setTimeoutValue] = useState(
    service.request_timeout_seconds != null ? String(service.request_timeout_seconds) : '',
  );
  const [stream, setStream] = useState(service.stream_enabled !== false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const newEndpointSeq = useRef(0);

  function changeEndpointType(key: string, nextType: ModelEndpointType) {
    setError('');
    setEndpoints((prev) =>
      ensureDefaultChatDraft(
        prev.map((endpoint) =>
          endpoint.key === key
            ? {
                ...endpoint,
                type: nextType,
                is_default_chat: isChatEndpointType(nextType) ? endpoint.is_default_chat : false,
              }
            : endpoint,
        ),
      ),
    );
  }

  function changeEndpointUrl(key: string, value: string) {
    setError('');
    setEndpoints((prev) =>
      prev.map((endpoint) => (endpoint.key === key ? { ...endpoint, base_url: value } : endpoint)),
    );
  }

  function setDefaultChatEndpoint(key: string) {
    setError('');
    setEndpoints((prev) =>
      prev.map((endpoint) => ({
        ...endpoint,
        is_default_chat: endpoint.key === key && isChatEndpointType(endpoint.type),
      })),
    );
  }

  function removeEndpoint(key: string) {
    setError('');
    setEndpoints((prev) => ensureDefaultChatDraft(prev.filter((endpoint) => endpoint.key !== key)));
  }

  function addEndpoint() {
    setError('');
    const used = new Set(endpoints.map((endpoint) => endpoint.type));
    const nextType = MODEL_ENDPOINT_TYPES.find((type) => !used.has(type));
    if (!nextType) {
      setError('端点类型已全部配置');
      return;
    }
    newEndpointSeq.current += 1;
    setEndpoints((prev) =>
      ensureDefaultChatDraft([
        ...prev,
        {
          key: `new-${newEndpointSeq.current}`,
          type: nextType,
          base_url: defaultHost,
          is_default_chat: false,
        },
      ]),
    );
  }

  function switchHeaderMode(next: 'kv' | 'json') {
    if (next === headerMode) return;
    setError('');
    if (next === 'json') {
      const headers: Record<string, string> = {};
      for (const row of headerRows) {
        const key = row.key.trim();
        if (key) headers[key] = row.value;
      }
      setHeadersText(Object.keys(headers).length > 0 ? JSON.stringify(headers, null, 2) : '');
      setHeaderMode('json');
      return;
    }
    const parsed = parseCustomHeadersInput(headersText);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setHeaderRows(Object.entries(parsed.headers).map(([key, value]) => ({ key, value })));
    setHeaderMode('kv');
  }

  async function save() {
    if (saving) return;
    setError('');
    if (endpoints.length === 0) {
      setError('至少配置一个端点');
      return;
    }
    const normalizedEndpoints: EndpointDraft[] = [];
    for (const [index, endpoint] of endpoints.entries()) {
      const rawUrl = endpoint.base_url.trim();
      if (!rawUrl) {
        setError(`请填写第 ${index + 1} 个端点的地址`);
        return;
      }
      const urlError = validateBaseUrlInput(rawUrl);
      if (urlError) {
        setError(urlError);
        return;
      }
      normalizedEndpoints.push({ ...endpoint, base_url: normalizeBaseUrlInput(rawUrl) });
    }
    const endpointIssues = findEndpointInputIssues(
      normalizedEndpoints.map((endpoint) => ({
        ...(endpoint.id ? { id: endpoint.id } : {}),
        type: endpoint.type,
        is_default_chat: endpoint.is_default_chat,
      })),
    );
    if (endpointIssues.length > 0) {
      setError(endpointIssues[0]?.message ?? '端点配置有误');
      return;
    }
    const finalEndpoints = normalizeEndpointDefaults(
      normalizedEndpoints.map((endpoint) => ({
        ...(endpoint.id ? { id: endpoint.id } : {}),
        type: endpoint.type,
        base_url: endpoint.base_url,
        is_default_chat: endpoint.is_default_chat,
      })),
      { keepIds: true },
    );
    let headers: Record<string, string>;
    if (headerMode === 'json') {
      const parsedHeaders = parseCustomHeadersInput(headersText);
      if (!parsedHeaders.ok) {
        setError(parsedHeaders.message);
        return;
      }
      headers = parsedHeaders.headers;
    } else {
      const kvHeaders: Record<string, string> = {};
      for (const row of headerRows) {
        const key = row.key.trim();
        if (key) kvHeaders[key] = row.value;
      }
      const parsedHeaders = parseCustomHeadersInput(JSON.stringify(kvHeaders));
      if (!parsedHeaders.ok) {
        setError(parsedHeaders.message);
        return;
      }
      headers = parsedHeaders.headers;
    }
    const rawTimeout = timeout.trim();
    let timeoutValue: number | null = null;
    if (rawTimeout) {
      if (!/^\d+$/.test(rawTimeout)) {
        setError('请求超时需为 1 到 600 之间的整数或留空');
        return;
      }
      const parsed = Number(rawTimeout);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 600) {
        setError('请求超时需为 1 到 600 之间的整数或留空');
        return;
      }
      timeoutValue = parsed;
    }
    const payloadEndpoints: ModelServiceEndpointInput[] = finalEndpoints.map((endpoint) => ({
      ...(endpoint.id ? { id: endpoint.id } : {}),
      type: endpoint.type,
      base_url: endpoint.base_url,
      is_default_chat: endpoint.is_default_chat,
    }));
    setSaving(true);
    try {
      await apiRequest<ModelServiceDto>(`/api/v1/model-services/${service.id}`, {
        method: 'PATCH',
        body: {
          endpoints: payloadEndpoints,
          request_timeout_seconds: timeoutValue,
          stream_enabled: stream,
          custom_headers: headers,
        },
      });
      showToast('已保存请求配置', 'success');
      await onSaved();
    } catch (err) {
      setError(modelServiceErrorText(err, '保存请求配置失败'));
      setSaving(false);
    }
  }

  const defaultChatEndpoint = selectDefaultChatEndpoint(
    endpoints.map((endpoint) => ({
      type: endpoint.type,
      base_url: endpoint.base_url,
      is_default_chat: endpoint.is_default_chat,
    })),
  );

  return (
    <DrawerShell
      name="apiopt"
      title="高级请求配置"
      titleText="高级请求配置"
      onClose={() => {
        if (!saving) onClose();
      }}
      foot={
        <>
          <button type="button" className="msc-btn" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="msc-btn msc-btn--primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <section className="msc-section">
        <div className="msc-field-title is-strong">端点</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {endpoints.map((endpoint) => {
            const isDefaultChat = endpoint.is_default_chat && isChatEndpointType(endpoint.type);
            const previewPath = endpointPath(endpoint.type, endpoint.base_url);
            return (
              <div
                className={`msc-endpoint-card${isDefaultChat ? ' is-default' : ''}`}
                key={endpoint.key}
              >
                <div className="msc-endpoint-head">
                  <select
                    className="msc-select"
                    aria-label="端点类型"
                    value={endpoint.type}
                    disabled={saving}
                    onChange={(event) =>
                      changeEndpointType(endpoint.key, event.target.value as ModelEndpointType)
                    }
                  >
                    {MODEL_ENDPOINT_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {MODEL_ENDPOINT_TYPE_LABELS[type]}
                      </option>
                    ))}
                  </select>
                  {isDefaultChat ? (
                    <span className="msc-badge msc-badge--local">默认对话</span>
                  ) : isChatEndpointType(endpoint.type) ? (
                    <button
                      type="button"
                      className="msc-btn msc-btn--sm"
                      disabled={saving}
                      onClick={() => setDefaultChatEndpoint(endpoint.key)}
                    >
                      设为默认对话
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="msc-ib msc-ib--h24"
                    aria-label="删除端点"
                    disabled={saving || endpoints.length <= 1}
                    onClick={() => removeEndpoint(endpoint.key)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
                <input
                  className="msc-inp"
                  value={endpoint.base_url}
                  placeholder={defaultHost || 'https://api.example.com/v1'}
                  aria-label="端点地址"
                  disabled={saving}
                  onChange={(event) => changeEndpointUrl(endpoint.key, event.target.value)}
                />
                <div className="msc-endpoint-path">请求预览：{previewPath || '先填写端点地址'}</div>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="msc-btn msc-btn--sm"
          style={{ alignSelf: 'flex-start' }}
          disabled={saving}
          onClick={addEndpoint}
        >
          <Icon name="plus" size={12} />
          添加端点
        </button>
        <div className="msc-help-inline">
          默认对话端点：
          {defaultChatEndpoint
            ? `${MODEL_ENDPOINT_TYPE_LABELS[defaultChatEndpoint.type]} · ${defaultChatEndpoint.base_url || '未填写地址'}`
            : '未设置（无对话类端点）'}
        </div>
      </section>
      <section className="msc-section">
        <div className="msc-field-row" style={{ justifyContent: 'space-between' }}>
          <span className="msc-field-title is-strong" style={{ margin: 0 }}>
            自定义请求头
          </span>
          <div className="msc-segment">
            <button
              type="button"
              aria-pressed={headerMode === 'kv'}
              disabled={saving}
              onClick={() => switchHeaderMode('kv')}
            >
              键值对
            </button>
            <button
              type="button"
              aria-pressed={headerMode === 'json'}
              disabled={saving}
              onClick={() => switchHeaderMode('json')}
            >
              JSON
            </button>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {headerMode === 'json' ? (
            <textarea
              className="msc-textarea"
              value={headersText}
              disabled={saving}
              onChange={(event) => {
                setHeadersText(event.target.value);
                setError('');
              }}
              placeholder={'{\n  "X-Trace-Id": "ragbase"\n}'}
              aria-label="自定义请求头 JSON"
            />
          ) : (
            <>
              {headerRows.length > 0 ? (
                headerRows.map((row, index) => (
                  <div className="msc-param-row" key={index}>
                    <input
                      className="msc-inp"
                      value={row.key}
                      placeholder="请求头名称"
                      aria-label="请求头名称"
                      disabled={saving}
                      onChange={(event) => {
                        const next = event.target.value;
                        setError('');
                        setHeaderRows((prev) =>
                          prev.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, key: next } : item,
                          ),
                        );
                      }}
                    />
                    <span className="msc-help-inline">:</span>
                    <input
                      className="msc-inp"
                      value={row.value}
                      placeholder="值"
                      aria-label="请求头值"
                      disabled={saving}
                      onChange={(event) => {
                        const next = event.target.value;
                        setError('');
                        setHeaderRows((prev) =>
                          prev.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, value: next } : item,
                          ),
                        );
                      }}
                    />
                    <button
                      type="button"
                      className="msc-ib msc-ib--h24"
                      aria-label="删除请求头"
                      disabled={saving}
                      onClick={() => {
                        setError('');
                        setHeaderRows((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
                      }}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))
              ) : (
                <div className="msc-help-inline">未设置自定义请求头。</div>
              )}
              <button
                type="button"
                className="msc-btn msc-btn--sm"
                style={{ alignSelf: 'flex-start' }}
                disabled={saving}
                onClick={() => setHeaderRows((prev) => [...prev, { key: '', value: '' }])}
              >
                <Icon name="plus" size={12} />
                添加请求头
              </button>
            </>
          )}
        </div>
        <div className="msc-help-inline">
          受保护的请求头（如
          Authorization、Content-Type）不可覆盖，非法请求头名称会在保存时阻止提交。
        </div>
      </section>
      <section className="msc-section">
        <div className="msc-field-title is-strong">连接与流式</div>
        <div className="msc-editor-row">
          <div>
            <b style={{ fontSize: 13, fontWeight: 500 }}>请求超时（秒）</b>
            <div className="msc-help-inline">留空使用全局默认值</div>
          </div>
          <input
            className="msc-inp msc-api-num"
            type="number"
            min={1}
            max={600}
            value={timeout}
            disabled={saving}
            onChange={(event) => {
              setTimeoutValue(event.target.value);
              setError('');
            }}
            placeholder="120"
            aria-label="请求超时（秒）"
          />
        </div>
        <div className="msc-switch-row">
          <div className="msc-switch-row__txt">
            <b>流式响应</b>
            <small>关闭后所有请求使用非流式返回</small>
          </div>
          <button
            type="button"
            className="msc-switch msc-switch--sm"
            role="switch"
            aria-checked={stream}
            aria-label="流式响应"
            disabled={saving}
            onClick={() => setStream((prev) => !prev)}
          />
        </div>
      </section>
      {error ? (
        <p className="msc-form-error" role="alert">
          {error}
        </p>
      ) : null}
    </DrawerShell>
  );
}

/* ------------------------------------------------------------------ */
/* 模型检测弹窗（基础：单模型检测，真实调用 POST /model-services/:id/test） */
/* ------------------------------------------------------------------ */

export interface CheckModalProps {
  serviceName: string;
  models: readonly ModelDto[];
  initialModelId: string;
  onClose: () => void;
  onStart: (modelId: string) => void;
}

export function CheckModal({
  serviceName,
  models,
  initialModelId,
  onClose,
  onStart,
}: CheckModalProps) {
  const [modelId, setModelId] = useState(initialModelId || models[0]?.id || '');
  return (
    <ModalShell
      className="msc-modal--md"
      title="模型检测"
      onClose={onClose}
      foot={
        <div className="msc-modal__foot-right">
          <button type="button" className="msc-btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="msc-btn msc-btn--primary"
            disabled={!modelId}
            onClick={() => onStart(modelId)}
          >
            <Icon name="play" size={13} />
            开始检测
          </button>
        </div>
      }
    >
      <div className="msc-field">
        <label className="msc-field-title" htmlFor="mscCheckModel">
          选择模型
        </label>
        <select
          className="msc-select"
          id="mscCheckModel"
          value={modelId}
          onChange={(event) => setModelId(event.target.value)}
        >
          {models.map((item) => (
            <option key={item.id} value={item.id}>
              {item.display_name || item.name}
            </option>
          ))}
        </select>
      </div>
      <div className="msc-alert msc-alert--info">
        <Icon name="info" size={15} />
        <span>将向「{serviceName}」的所选模型发送一条最小请求，可能产生少量 Token 消耗。</span>
      </div>
    </ModalShell>
  );
}
