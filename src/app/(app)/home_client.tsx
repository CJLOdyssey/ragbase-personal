'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ComposerAttachmentTrack,
  ComposerModelMenu,
  ComposerPlusMenu,
} from '@/components/composer/composer_parts';
import {
  DEFAULT_REASONING_EFFORT,
  readStoredReasoningEffort,
  storeReasoningEffort,
} from '@/lib/ui/reasoning';
import type { ReasoningEffort } from '@/lib/model/validation';
import { BrandLogo, Icon } from '@/components/icons';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  type ComposerAttachment,
  type HomeKnowledgeBase,
  type HomeModelOption,
  type HomePopover,
  type HomeSendMode,
  MAX_HOME_ATTACHMENTS,
  buildChatHandoffPath,
  fileExtension,
  normalizeHomeDraft,
  readyAttachmentIds,
  resolveKbLabel,
  composerPlaceholder,
  resolveSelectedKbIds,
  shouldSendOnComposerKey,
  toggleKnowledgeBase,
} from '@/lib/ui/chat_home';

const DEFAULT_SITE_LOGO_URL = '/assets/logo/default_logo.svg';
const PARSE_POLL_INTERVAL_MS = 2000;
const PARSE_POLL_ATTEMPTS = 20;

interface UploadResponse {
  jobs: { document_id: string | null }[];
  skipped: { existing_document_ids: string[] }[];
}

interface DocumentDetailResponse {
  id: string;
  status: string;
}

export interface HomeClientProps {
  knowledgeBases: HomeKnowledgeBase[];
  chatModels: HomeModelOption[];
  chatModelId: string | null;
  chatModelName: string | null;
  sendMode: HomeSendMode;
  logoUrl: string;
}

/** Home / new-chat composer wired to real knowledge bases, model bindings and sessions. */
const PICKED_MODEL_STORAGE_KEY = 'ragbase.picked-model-id';

export function HomeClient({
  knowledgeBases,
  chatModels,
  chatModelId,
  chatModelName,
  sendMode,
  logoUrl,
}: HomeClientProps) {
  const router = useRouter();
  const [draft, setDraft] = useState('');
  const [composerError, setComposerError] = useState<string | null>(null);
  // 默认不勾选任何知识库：范围必须由用户显式选择，不做「空即全选」。
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>([]);
  const [popover, setPopover] = useState<HomePopover>(null);
  // 推理强度是全局偏好：首页先选好，进入会话后沿用同一档位。
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(() => {
    // 懒初始化会在服务端渲染时执行一次，localStorage 只在浏览器存在。
    if (typeof window === 'undefined') {
      return DEFAULT_REASONING_EFFORT;
    }
    return readStoredReasoningEffort() ?? DEFAULT_REASONING_EFFORT;
  });
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [activeModelId, setActiveModelId] = useState<string | null>(chatModelId);
  const [activeModelName, setActiveModelName] = useState<string | null>(chatModelName);
  const [pendingModelId, setPendingModelId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const composerRef = useRef<HTMLDivElement | null>(null);
  const plusTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const liveUploadsRef = useRef(new Set<string>());

  const allKbIds = useMemo(() => knowledgeBases.map((item) => item.id), [knowledgeBases]);
  const kbLabel = resolveKbLabel(selectedKbIds, knowledgeBases);
  const modelConfigured = Boolean(activeModelName);
  const busyAttachments = attachments.filter(
    (item) => item.status === 'uploading' || item.status === 'parsing',
  );
  const ready = Boolean(draft.trim()) && !pending && busyAttachments.length === 0;

  useEffect(() => {
    mountedRef.current = true;
    const liveUploads = liveUploadsRef.current;
    return () => {
      mountedRef.current = false;
      liveUploads.clear();
    };
  }, []);

  useEffect(() => {
    if (!popover) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (composerRef.current && !composerRef.current.contains(event.target as Node)) {
        setPopover(null);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopover(null);
        const trigger = popover === 'model' ? modelTriggerRef.current : plusTriggerRef.current;
        trigger?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [popover]);

  const patchAttachment = useCallback((key: string, patch: Partial<ComposerAttachment>) => {
    if (!mountedRef.current) {
      return;
    }
    setAttachments((items) =>
      items.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  }, []);

  /** Polls one document until it becomes indexed, so the card can say "已就绪". */
  const watchDocument = useCallback(
    async (documentId: string, key: string) => {
      for (let attempt = 0; attempt < PARSE_POLL_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, PARSE_POLL_INTERVAL_MS));
        if (!mountedRef.current || !liveUploadsRef.current.has(key)) {
          return;
        }
        try {
          const detail = await apiRequest<DocumentDetailResponse>(
            `/api/v1/documents/${documentId}`,
          );
          if (detail.status === 'indexed') {
            patchAttachment(key, { status: 'ready', progress: 100, message: null });
            return;
          }
          if (detail.status === 'failed') {
            patchAttachment(key, { status: 'failed', message: '解析失败，请重新上传' });
            return;
          }
        } catch {
          return;
        }
      }
      patchAttachment(key, { status: 'parsing', message: null });
    },
    [patchAttachment],
  );

  const uploadOne = useCallback(
    async (file: File, key: string, kbId: string) => {
      const form = new FormData();
      form.append('files', file, file.name);
      try {
        const result = await apiRequest<UploadResponse>(
          `/api/v1/knowledge-bases/${kbId}/documents/upload`,
          {
            method: 'POST',
            body: form,
            headers: { 'Idempotency-Key': `composer-${key}` },
          },
        );
        const documentId =
          result.jobs.find((job) => job.document_id)?.document_id ??
          result.skipped[0]?.existing_document_ids[0] ??
          null;
        if (!documentId) {
          patchAttachment(key, { status: 'failed', message: '上传失败 · 点此重试' });
          return;
        }
        patchAttachment(key, { status: 'parsing', documentId, progress: 100 });
        await watchDocument(documentId, key);
      } catch (error) {
        patchAttachment(key, {
          status: 'failed',
          message: getApiErrorMessage(error, '上传失败 · 点此重试'),
        });
      }
    },
    [patchAttachment, watchDocument],
  );

  const handleFiles = useCallback(
    async (fileList: FileList | null) => {
      const files = Array.from(fileList ?? []);
      if (files.length === 0) {
        return;
      }
      const targetKb =
        knowledgeBases.find((item) => selectedKbIds.includes(item.id)) ?? knowledgeBases[0];
      if (!targetKb) {
        setComposerError('还没有知识库，请先创建知识库再上传文件');
        return;
      }
      const room = MAX_HOME_ATTACHMENTS - attachments.length;
      if (room <= 0) {
        setComposerError(`最多同时关联 ${MAX_HOME_ATTACHMENTS} 个文件`);
        return;
      }
      const accepted = files.slice(0, room);
      if (accepted.length < files.length) {
        setComposerError(`最多同时关联 ${MAX_HOME_ATTACHMENTS} 个文件，多余的已忽略`);
      } else {
        setComposerError(null);
      }
      const created = accepted.map((file, index) => {
        const key = `upload-${Date.now().toString(36)}-${index}`;
        liveUploadsRef.current.add(key);
        return {
          key,
          name: file.name,
          status: 'uploading' as const,
          documentId: null,
          kbId: targetKb.id,
          kbName: targetKb.name,
          ext: fileExtension(file.name),
          progress: 0,
          message: null,
          sizeBytes: file.size,
        };
      });
      setAttachments((items) => [...items, ...created]);
      setUploading(true);
      setPopover(null);
      try {
        for (let index = 0; index < created.length; index += 1) {
          const entry = created[index];
          const file = accepted[index];
          if (entry && file) {
            await uploadOne(file, entry.key, targetKb.id);
          }
        }
      } finally {
        if (mountedRef.current) {
          setUploading(false);
        }
      }
    },
    [attachments.length, knowledgeBases, selectedKbIds, uploadOne],
  );

  const removeAttachment = useCallback((key: string) => {
    liveUploadsRef.current.delete(key);
    setAttachments((items) => items.filter((item) => item.key !== key));
  }, []);

  const retryAttachment = useCallback(
    (key: string) => {
      const item = attachments.find((entry) => entry.key === key);
      if (!item || !item.kbId) {
        return;
      }
      liveUploadsRef.current.add(key);
      patchAttachment(key, { status: 'uploading', progress: 0, message: null });
      setUploading(true);
      void (async () => {
        try {
          if (item.documentId) {
            patchAttachment(key, { status: 'parsing', progress: 100 });
            await watchDocument(item.documentId, key);
            return;
          }
          setComposerError('请重新选择该文件上传');
          patchAttachment(key, { status: 'failed', message: '请重新选择该文件上传' });
        } finally {
          if (mountedRef.current) {
            setUploading(false);
          }
        }
      })();
    },
    [attachments, patchAttachment, watchDocument],
  );

  const toggleKb = (kbId: string) => {
    setSelectedKbIds((current) => toggleKnowledgeBase(current, kbId, allKbIds));
  };

  const pickModel = async (modelId: string) => {
    if (modelId === activeModelId) {
      setPopover(null);
      return;
    }
    // 选模型只记在本地，不改账户级模型配置：整体覆盖一旦写错键，
    // 就会把 embedding 一起清空，导致检索整体降级。
    const picked = chatModels.find((model) => model.id === modelId);
    setPendingModelId(modelId);
    try {
      if (mountedRef.current) {
        setActiveModelId(modelId);
        setActiveModelName(picked?.name ?? activeModelName);
        setPopover(null);
      }
      try {
        window.localStorage.setItem(PICKED_MODEL_STORAGE_KEY, modelId);
      } catch {
        // 隐私模式下不可写，忽略
      }
    } finally {
      if (mountedRef.current) {
        setPendingModelId(null);
      }
    }
  };

  const handleSend = async () => {
    if (pendingRef.current) {
      return;
    }
    const normalized = normalizeHomeDraft(draft);
    if (normalized.error) {
      setComposerError(normalized.error);
      return;
    }
    if (!normalized.text) {
      return;
    }
    if (busyAttachments.length > 0) {
      setComposerError('还有文件在上传或解析中，请等待完成后再发送');
      return;
    }
    pendingRef.current = true;
    if (mountedRef.current) {
      setPending(true);
      setComposerError(null);
    }
    try {
      const session = await apiRequest<{ id: string }>('/api/v1/chat/sessions', {
        method: 'POST',
        body: {
          kb_ids: resolveSelectedKbIds(selectedKbIds, allKbIds),
          ...(activeModelId ? { model_id: activeModelId } : {}),
        },
      });
      const handoff = buildChatHandoffPath(
        session.id,
        normalized.text,
        readyAttachmentIds(attachments),
      );
      router.push(handoff);
      router.refresh();
    } catch (error) {
      if (mountedRef.current) {
        setComposerError(getApiErrorMessage(error, '创建对话失败，请稍后重试'));
      }
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) {
        setPending(false);
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      shouldSendOnComposerKey({
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        // React KeyboardEvent exposes isComposing via nativeEvent.
        isComposing: event.nativeEvent.isComposing,
        sendMode,
      })
    ) {
      event.preventDefault();
      void handleSend();
    }
  };

  const logo =
    logoUrl && logoUrl !== DEFAULT_SITE_LOGO_URL ? (
      <Image src={logoUrl} alt="" width={62} height={62} unoptimized />
    ) : (
      <BrandLogo size={62} />
    );

  return (
    <div className="chat-page home-page">
      <div className="chat-scroll home-scroll">
        <div className="home-wrap">
          <div className="home-logo-tile">{logo}</div>
          <h1 className="home-title">你好，有什么可以帮你？</h1>
          <p className="home-sub">问问你的知识库，答案有据可查</p>
          <div className="composer-stack" ref={composerRef}>
            <ComposerAttachmentTrack
              items={attachments}
              onRemove={removeAttachment}
              onRetry={retryAttachment}
            />

            <div className="chat-input-card">
              <textarea
                id="chatInput"
                value={draft}
                rows={2}
                placeholder={composerPlaceholder(selectedKbIds.length)}
                aria-label="输入问题"
                aria-invalid={Boolean(composerError)}
                aria-describedby={composerError ? 'homeComposerError' : undefined}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setComposerError(null);
                }}
                onKeyDown={handleKeyDown}
              />
              {composerError ? (
                <div id="homeComposerError" className="chat-composer-error" role="alert">
                  {composerError}
                </div>
              ) : null}
              <div className="chat-toolbar">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  hidden
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={(event) => {
                    void handleFiles(event.target.files);
                    event.target.value = '';
                  }}
                />
                <button
                  type="button"
                  className="chat-tool chat-plus"
                  ref={plusTriggerRef}
                  title="添加文件或选择知识库"
                  aria-haspopup="menu"
                  aria-expanded={popover === 'plus'}
                  aria-controls="home-plus-popover"
                  aria-label={`添加文件或选择知识库，当前知识库：${kbLabel}`}
                  onClick={() => setPopover((current) => (current === 'plus' ? null : 'plus'))}
                >
                  <Icon name="plus" size={16} />
                </button>
                <button
                  type="button"
                  className={`chat-model-pill${modelConfigured ? '' : ' is-empty'}`}
                  ref={modelTriggerRef}
                  title={modelConfigured ? `当前模型：${activeModelName}` : '还没有可用模型'}
                  aria-haspopup="menu"
                  aria-expanded={popover === 'model'}
                  aria-controls="home-model-popover"
                  aria-label={`当前模型：${modelConfigured ? activeModelName : '未配置模型'}`}
                  onClick={() => setPopover((current) => (current === 'model' ? null : 'model'))}
                >
                  <span className="pill-name">
                    {modelConfigured ? activeModelName : '未配置模型'}
                  </span>
                  <Icon name="chevron-down" size={12} />
                </button>
                <button
                  type="button"
                  className={`chat-send${ready ? ' ready' : ''}`}
                  aria-disabled={!ready}
                  disabled={pending || busyAttachments.length > 0}
                  aria-label="发送问题"
                  onClick={() => void handleSend()}
                >
                  <Icon name="send" size={14} />
                  <span>{pending ? '创建中' : '发送'}</span>
                </button>
                {popover === 'plus' ? (
                  <ComposerPlusMenu
                    id="home-plus-popover"
                    knowledgeBases={knowledgeBases}
                    selectedKbIds={selectedKbIds}
                    kbLabel={kbLabel}
                    uploadBusy={uploading}
                    onToggleKb={toggleKb}
                    onSelectAllKb={() => setSelectedKbIds(allKbIds)}
                    onClearKb={() => setSelectedKbIds([])}
                    onUpload={() => {
                      if (knowledgeBases.length === 0) {
                        setComposerError('还没有知识库，请先创建知识库再上传文件');
                        return;
                      }
                      fileInputRef.current?.click();
                    }}
                  />
                ) : null}

                {popover === 'model' ? (
                  <ComposerModelMenu
                    id="home-model-popover"
                    models={chatModels}
                    activeModelId={activeModelId}
                    pendingModelId={pendingModelId}
                    onPick={(modelId) => void pickModel(modelId)}
                    reasoningEffort={reasoningEffort}
                    onPickReasoningEffort={(value) => {
                      setReasoningEffort(value);
                      storeReasoningEffort(value);
                    }}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
