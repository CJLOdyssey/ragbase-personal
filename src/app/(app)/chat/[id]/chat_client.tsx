'use client';

import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import {
  ComposerAttachmentTrack,
  ComposerModelMenu,
  ComposerPlusMenu,
} from '@/components/composer/composer_parts';
import { DEFAULT_REASONING_EFFORT, storeReasoningEffort } from '@/lib/ui/reasoning';
import type { ReasoningEffort } from '@/lib/model/validation';
import { Icon } from '@/components/icons';
import { useToast } from '@/components/ui/toast';
import { ChatSourcesDrawer, QuoteChips } from './chat_refs';
import { FileTypeIcon } from '@/components/composer/file_type_icon';
import { fileTypeLabel, formatFileSize } from '@/lib/ui/file_type_icons';
import { ApiError, apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  MAX_HOME_ATTACHMENTS,
  composerPlaceholder,
  fileExtension,
  normalizeHomeDraft,
  readyAttachmentIds,
  resolveKbLabel,
  resolveSelectedKbIds,
  shouldSendOnComposerKey,
  toggleKnowledgeBase,
  type ComposerAttachment,
  type HomeDocumentOption,
  type HomeModelOption,
  type HomePopover,
  type HomeSendMode,
} from '@/lib/ui/chat_home';
import {
  buildRetrievalSummary,
  canRegenerateRun,
  consumeSseBuffer,
  formatChatTime,
  formatRunDuration,
  isActiveRunStatus,
  parseChatHandoff,
  resolveChatErrorText,
  resolveChatRunThinking,
  resolveFeedbackAction,
  resolveQuoteChips,
  resolveThinkingSeconds,
  resolveThinkingState,
  splitAnswerParagraphs,
  thinkingStateLabel,
  tokenizeRichInline,
  type ChatCitationItem,
  type ChatRunAttachmentItem,
  type ChatRunItem,
  type ChatSessionItem,
} from '@/lib/ui/chat_page';

interface ChatClientProps {
  session: ChatSessionItem;
  initialRuns: ChatRunItem[];
  knowledgeBases: Array<{ id: string; name: string }>;
  chatModels: HomeModelOption[];
  chatModelId: string | null;
  chatModelName: string | null;
  sendMode: HomeSendMode;
  memoryContents: string[];
  initialAsk: string | null;
  initialAttachments: string | null;
}

const PARSE_POLL_INTERVAL_MS = 2000;
const PARSE_POLL_ATTEMPTS = 20;

interface FeedbackResponse {
  run_id: string | null;
  rating: 'up' | 'down';
}

interface SourcesModalState {
  runId: string;
  focusIndex: number | null;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function readFetchErrorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as {
      error?: { message?: unknown };
    };
    if (typeof payload.error?.message === 'string' && payload.error.message.trim()) {
      return payload.error.message;
    }
  } catch {
    // Fall back to a status-based message when the body is not JSON.
  }
  return response.status >= 500 ? '服务暂时不可用，请稍后重试' : '请求失败，请检查后重试';
}

function newLocalRunId(): string {
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 记住用户上次选的模型；只作用于输入区，不写账户绑定。 */
const PICKED_MODEL_STORAGE_KEY = 'ragbase.picked-model-id';

export function ChatClient({
  session,
  initialRuns,
  knowledgeBases,
  chatModels,
  chatModelId,
  chatModelName,
  sendMode,
  memoryContents,
  initialAsk,
  initialAttachments,
}: ChatClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [runs, setRuns] = useState<ChatRunItem[]>(initialRuns);
  const [title, setTitle] = useState(session.title);
  const [draft, setDraft] = useState('');
  const [composerError, setComposerError] = useState<string | null>(null);
  const [streamingRunId, setStreamingRunId] = useState<string | null>(null);
  const [popover, setPopover] = useState<HomePopover>(null);
  // 推理强度只在本机记住：选完立即写 localStorage，发问时随请求下发。
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(DEFAULT_REASONING_EFFORT);
  // 会话没绑库就是没绑：不再回退成「全部知识库」，否则用户点没点库效果一样。
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>(() =>
    session.kb_ids.filter((id) => knowledgeBases.some((kb) => kb.id === id)),
  );
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [activeModelId, setActiveModelId] = useState<string | null>(chatModelId);
  const [activeModelName, setActiveModelName] = useState<string | null>(chatModelName);
  const [pendingModelId, setPendingModelId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, 'good' | 'bad'>>({});
  const [feedbackError, setFeedbackError] = useState<Record<string, string>>({});
  const [collapsedThinking, setCollapsedThinking] = useState<Record<string, boolean>>({});
  const [collapsedRefs, setCollapsedRefs] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(0);
  const [sourcesModal, setSourcesModal] = useState<SourcesModalState | null>(null);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  const activeStreamRef = useRef<{ runId: string; controller: AbortController } | null>(null);
  const mountedRef = useRef(true);
  const handoffConsumedRef = useRef(false);
  const modalTriggerRef = useRef<HTMLElement | null>(null);
  const feedbackBusyRef = useRef(new Set<string>());
  const refreshSequenceRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const plusTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const liveUploadsRef = useRef(new Set<string>());
  const initialScrollSkippedRef = useRef(false);

  const activeRuns = runs.filter((run) => isActiveRunStatus(run.status));
  useEffect(() => {
    if (activeRuns.length === 0 && streamingRunId === null) {
      return;
    }
    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [activeRuns.length, streamingRunId]);
  // 慢响应提示：模型首包超过阈值的 run，用于把"空白 + 三个点"变成有解释的等待态。
  const [slowStreaming, setSlowStreaming] = useState(false);
  // 慢响应阈值：默认 12s 首包无内容即提示；验收环境可通过 NEXT_PUBLIC_CHAT_SLOW_HINT_MS 收紧。
  const slowHintMs = Number(process.env.NEXT_PUBLIC_CHAT_SLOW_HINT_MS ?? 12000) || 12000;
  const hasActiveRun = activeRuns.length > 0 || streamingRunId !== null;

  const allKbIds = useMemo(() => knowledgeBases.map((kb) => kb.id), [knowledgeBases]);
  const effectiveKbIds = useMemo(
    () => resolveSelectedKbIds(selectedKbIds, allKbIds),
    [selectedKbIds, allKbIds],
  );
  const kbLabel = useMemo(
    () => resolveKbLabel(selectedKbIds, knowledgeBases),
    [selectedKbIds, knowledgeBases],
  );
  const busyAttachments = attachments.filter(
    (item) => item.status === 'uploading' || item.status === 'parsing',
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeStreamRef.current?.controller.abort();
    };
  }, []);

  useEffect(() => {
    if (!initialScrollSkippedRef.current) {
      initialScrollSkippedRef.current = true;
      return;
    }
    if (!scrollRef.current) {
      return;
    }
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [runs]);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!popover) {
        return;
      }
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setPopover(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [popover]);

  useEffect(() => {
    if (!sourcesModal && !memoryModalOpen) {
      return;
    }
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSourcesModal(null);
        setMemoryModalOpen(false);
        modalTriggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [sourcesModal, memoryModalOpen]);

  useEffect(() => {
    let cancelled = false;
    void apiRequest<{ items: FeedbackResponse[] }>(
      `/api/v1/feedbacks${buildQuery({ page: 1, page_size: 100 })}`,
    )
      .then((payload) => {
        if (cancelled) {
          return;
        }
        const next: Record<string, 'good' | 'bad'> = {};
        for (const item of payload.items) {
          if (item.run_id && !next[item.run_id]) {
            next[item.run_id] = item.rating === 'up' ? 'good' : 'bad';
          }
        }
        setFeedback((current) => ({ ...next, ...current }));
      })
      .catch(() => {
        // Historical feedback is optional; submitting still works without it.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshSession = useCallback(async () => {
    const sequence = refreshSequenceRef.current + 1;
    refreshSequenceRef.current = sequence;
    try {
      const detail = await apiRequest<{ session: ChatSessionItem; runs: ChatRunItem[] }>(
        `/api/v1/chat/sessions/${session.id}`,
      );
      if (!mountedRef.current || sequence !== refreshSequenceRef.current || sendingRef.current) {
        return;
      }
      setTitle(detail.session.title);
      setRuns(detail.runs);
    } catch {
      // Keep the locally rendered run when a background refresh fails.
    }
  }, [session.id]);

  // Poll runs that were already active when the page loaded (for example a restored tab).
  useEffect(() => {
    if (!hasActiveRun || streamingRunId !== null) {
      return;
    }
    let cancelled = false;
    const timer = setInterval(() => {
      void apiRequest<{ session: ChatSessionItem; runs: ChatRunItem[] }>(
        `/api/v1/chat/sessions/${session.id}`,
      )
        .then((detail) => {
          if (cancelled || !mountedRef.current) {
            return;
          }
          setTitle(detail.session.title);
          setRuns(detail.runs);
        })
        .catch(() => {
          // Keep polling; transient network failures should not drop the active indicator.
        });
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hasActiveRun, session.id, streamingRunId]);

  const patchAttachment = useCallback((key: string, patch: Partial<ComposerAttachment>) => {
    if (!mountedRef.current) {
      return;
    }
    setAttachments((items) =>
      items.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
  }, []);

  /** Resolves names/status of attachments handed over from the home composer. */
  const hydrateHandoffAttachments = useCallback(
    async (ids: string[]): Promise<ComposerAttachment[]> => {
      if (ids.length === 0) {
        return [];
      }
      let lookup = new Map<string, HomeDocumentOption>();
      try {
        const payload = await apiRequest<{ items: HomeDocumentOption[] }>(
          `/api/v1/documents${buildQuery({ page: 1, page_size: 100 })}`,
        );
        lookup = new Map(payload.items.map((item) => [item.id, item]));
      } catch {
        // 名称解析失败不影响提问，卡片退化为「附件 N」。
      }
      if (!mountedRef.current) {
        return [];
      }
      const kbNames = new Map(knowledgeBases.map((kb) => [kb.id, kb.name]));
      const hydrated: ComposerAttachment[] = ids.map((id, index) => {
        const doc = lookup.get(id);
        return {
          key: id,
          name: doc?.name ?? `附件 ${index + 1}`,
          status: doc && doc.status === 'indexed' ? 'ready' : 'parsing',
          documentId: id,
          kbId: doc?.kb_id ?? null,
          kbName: doc ? (kbNames.get(doc.kb_id) ?? null) : null,
          ext: fileExtension(doc?.name ?? ''),
          progress: 100,
          message: null,
        };
      });
      setAttachments(hydrated);
      return hydrated;
    },
    [knowledgeBases],
  );

  const watchDocument = useCallback(
    async (documentId: string, key: string) => {
      for (let attempt = 0; attempt < PARSE_POLL_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, PARSE_POLL_INTERVAL_MS));
        if (!mountedRef.current || !liveUploadsRef.current.has(key)) {
          return;
        }
        try {
          const detail = await apiRequest<{ id: string; status: string }>(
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
    },
    [patchAttachment],
  );

  const uploadOne = useCallback(
    async (file: File, key: string, kbId: string) => {
      const form = new FormData();
      form.append('files', file, file.name);
      try {
        const result = await apiRequest<{
          jobs: { document_id: string | null }[];
          skipped: { existing_document_ids: string[] }[];
        }>(`/api/v1/knowledge-bases/${kbId}/documents/upload`, {
          method: 'POST',
          body: form,
          headers: { 'Idempotency-Key': `chat-${key}` },
        });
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
        knowledgeBases.find((kb) => selectedKbIds.includes(kb.id)) ?? knowledgeBases[0];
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
      setComposerError(
        accepted.length < files.length ? `最多同时关联 ${MAX_HOME_ATTACHMENTS} 个文件` : null,
      );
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
      if (!item?.documentId) {
        setComposerError('请重新选择该文件上传');
        return;
      }
      liveUploadsRef.current.add(key);
      patchAttachment(key, { status: 'parsing', progress: 100, message: null });
      void watchDocument(item.documentId, key);
    },
    [attachments, patchAttachment, watchDocument],
  );

  const closePopover = useCallback(
    (restoreFocus = false) => {
      setPopover(null);
      if (restoreFocus) {
        const trigger = popover === 'model' ? modelTriggerRef.current : plusTriggerRef.current;
        trigger?.focus();
      }
    },
    [popover],
  );

  const togglePopover = useCallback((next: Exclude<HomePopover, null>) => {
    setPopover((current) => (current === next ? null : next));
  }, []);

  const toggleKb = (kbId: string) => {
    setSelectedKbIds((current) => toggleKnowledgeBase(current, kbId, allKbIds));
  };

  const pickModel = async (modelId: string) => {
    if (modelId === activeModelId) {
      closePopover();
      return;
    }
    // 选模型只影响本次提问，不改账户级模型配置：整体覆盖会连带清空
    // embedding，进而让整个知识库检索降级。主流产品同样是按会话/按次选择。
    const picked = chatModels.find((model) => model.id === modelId);
    setPendingModelId(modelId);
    try {
      if (mountedRef.current) {
        setActiveModelId(modelId);
        setActiveModelName(picked?.name ?? activeModelName);
        closePopover();
        showToast('已切换模型', 'success');
      }
      try {
        window.localStorage.setItem(PICKED_MODEL_STORAGE_KEY, modelId);
      } catch {
        // 隐私模式下不可写，忽略
      }
      // 会话级偏好落库：换设备打开同一会话仍沿用所选模型。
      await apiRequest(`/api/v1/chat/sessions/${session.id}`, {
        method: 'PATCH',
        body: { model_id: modelId },
      });
      router.refresh();
    } finally {
      if (mountedRef.current) {
        setPendingModelId(null);
      }
    }
  };

  const streamRun = useCallback(
    async (input: {
      question: string;
      endpoint: string;
      body?: unknown;
      attachments?: ChatRunAttachmentItem[];
    }) => {
      if (sendingRef.current) {
        return;
      }
      if (runs.some((run) => isActiveRunStatus(run.status))) {
        setComposerError('当前回答生成中，请先停止或等待完成');
        composerRef.current?.focus();
        return;
      }
      sendingRef.current = true;
      setComposerError(null);
      const localId = newLocalRunId();
      const controller = new AbortController();
      activeStreamRef.current = { runId: localId, controller };
      setStreamingRunId(localId);
      const provisional: ChatRunItem = {
        id: localId,
        session_id: session.id,
        question: input.question,
        answer: '',
        thinking: null,
        memory_refs: [],
        answer_type: 'rag',
        status: 'pending',
        citations: [],
        model_id: null,
        provider_fallback: false,
        error_code: null,
        latency_ms: null,
        created_at: new Date().toISOString(),
        attachments: input.attachments ?? [],
      };
      setRuns((current) => [...current, provisional]);
      let targetId = localId;
      let sawTerminal = false;
      // 空闲守卫：模型首包 12s 未到给出可见提示，60s 无任何帧则终止并允许重试。
      let slowTimer: ReturnType<typeof setTimeout> | null = null;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      const clearStreamTimers = () => {
        if (slowTimer) clearTimeout(slowTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
        slowTimer = null;
        timeoutTimer = null;
      };
      const bumpStreamIdle = () => {
        clearStreamTimers();
        slowTimer = setTimeout(() => setSlowStreaming(true), slowHintMs);
        timeoutTimer = setTimeout(() => {
          updateRun((run) => ({ ...run, status: 'failed', error_code: 'STREAM_TIMEOUT' }));
          controller.abort();
        }, 60000);
      };
      bumpStreamIdle();
      const updateRun = (updater: (run: ChatRunItem) => ChatRunItem) => {
        setRuns((current) => current.map((run) => (run.id === targetId ? updater(run) : run)));
      };
      try {
        const response = await fetch(input.endpoint, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            Accept: 'text/event-stream',
            'Content-Type': 'application/json',
          },
          body: input.body === undefined ? undefined : JSON.stringify(input.body),
          signal: controller.signal,
        });
        if (!response.ok) {
          const message = await readFetchErrorMessage(response);
          throw new ApiError({
            code: response.status >= 500 ? 'SERVICE_UNAVAILABLE' : 'REQUEST_FAILED',
            message,
            status: response.status,
          });
        }
        if (!response.body) {
          throw new ApiError({
            code: 'EMPTY_STREAM',
            message: '服务未返回回答流，请稍后重试',
            status: 0,
          });
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let streamDone = false;
        while (!streamDone) {
          const chunk = await reader.read();
          if (chunk.done) {
            break;
          }
          const consumed = consumeSseBuffer(buffer, decoder.decode(chunk.value, { stream: true }));
          buffer = consumed.rest;
          for (const frame of consumed.frames) {
            if (frame.done) {
              streamDone = true;
              continue;
            }

            const data = (frame.data ?? {}) as Record<string, unknown>;
            if (frame.event === 'meta') {
              const runId = typeof data.run_id === 'string' ? data.run_id : null;
              const modelId = typeof data.model_id === 'string' ? data.model_id : null;
              if (runId && runId !== targetId) {
                const previousId = targetId;
                targetId = runId;
                activeStreamRef.current = { runId, controller };
                setStreamingRunId(runId);
                setRuns((current) =>
                  current.map((run) =>
                    run.id === previousId
                      ? {
                          ...run,
                          id: runId,
                          session_id: session.id,
                          model_id: modelId,
                          status: 'retrieving',
                        }
                      : run,
                  ),
                );
              }
            } else if (frame.event === 'retrieval') {
              const rawCitations = Array.isArray(data.citations)
                ? (data.citations as ChatCitationItem[])
                : [];
              const answerType =
                data.answer_type === 'no_hit'
                  ? 'no_hit'
                  : data.answer_type === 'direct'
                    ? 'direct'
                    : 'rag';
              const hitCount = typeof data.hit_count === 'number' ? data.hit_count : 0;
              const summary = buildRetrievalSummary({
                hitCount,
                selectedCount: rawCitations.length,
              });
              updateRun((run) => ({
                ...run,
                status: 'generating',
                answer_type: answerType,
                citations: rawCitations,
                thinking:
                  summary ||
                  (answerType === 'no_hit' ? '未在已选知识库中检索到相关资料。' : run.thinking),
              }));
            } else if (frame.event === 'delta') {
              const content = typeof data.content === 'string' ? data.content : '';
              if (content) {
                // 只有真正产出内容才算"有进展"：心跳/检索/重试类帧都不能推迟慢响应提示，
                // 否则模型首包慢时用户永远看不到解释。
                bumpStreamIdle();
                updateRun((run) => ({
                  ...run,
                  status: 'generating',
                  answer: `${run.answer ?? ''}${content}`,
                }));
              }
            } else if (frame.event === 'done') {
              sawTerminal = true;
              const status =
                data.status === 'cancelled'
                  ? 'cancelled'
                  : data.status === 'partial'
                    ? 'partial'
                    : 'completed';
              const rawCitations = Array.isArray(data.citations)
                ? (data.citations as ChatCitationItem[])
                : null;
              updateRun((run) => ({
                ...run,
                status,
                answer_type:
                  data.answer_type === 'no_hit'
                    ? 'no_hit'
                    : data.answer_type === 'direct'
                      ? 'direct'
                      : run.answer_type,
                citations: rawCitations ?? run.citations,
                model_id: typeof data.model_id === 'string' ? data.model_id : run.model_id,
                provider_fallback: data.provider_fallback === true,
                latency_ms: typeof data.latency_ms === 'number' ? data.latency_ms : run.latency_ms,
              }));
            } else if (frame.event === 'error') {
              sawTerminal = true;
              const status = data.status === 'partial' ? 'partial' : 'failed';
              const code = typeof data.code === 'string' ? data.code : 'INTERNAL_ERROR';
              updateRun((run) => ({
                ...run,
                status,
                error_code: code,
                ...(code === 'OUTPUT_COMPLIANCE_BLOCKED' ? { answer: null, citations: [] } : {}),
              }));
            }
          }
        }
        clearStreamTimers();
        if (controller.signal.aborted) {
          updateRun((run) => ({ ...run, status: 'cancelled', error_code: null }));
        } else if (!sawTerminal) {
          updateRun((run) => ({ ...run, status: 'failed', error_code: 'NETWORK_ERROR' }));
        }
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          updateRun((run) => ({ ...run, status: 'cancelled', error_code: null }));
        } else if (error instanceof ApiError && error.status > 0) {
          setRuns((current) => current.filter((run) => run.id !== targetId));
          if (input.body !== undefined) {
            setDraft(input.question);
          }
          setComposerError(getApiErrorMessage(error, '发送失败，请稍后重试'));
          composerRef.current?.focus();
        } else {
          updateRun((run) => ({ ...run, status: 'failed', error_code: 'NETWORK_ERROR' }));
        }
      } finally {
        clearStreamTimers();
        setSlowStreaming(false);
        if (activeStreamRef.current?.controller === controller) {
          activeStreamRef.current = null;
        }
        sendingRef.current = false;
        if (mountedRef.current) {
          setStreamingRunId(null);
        }
        void refreshSession().then(() => {
          if (mountedRef.current) {
            router.refresh();
          }
        });
      }
    },
    [refreshSession, router, runs, session.id, slowHintMs],
  );

  const submitQuestion = useCallback(
    (
      rawQuestion: string,
      explicitAttachmentIds?: string[],
      explicitAttachments?: ComposerAttachment[],
    ) => {
      if (activeStreamRef.current) {
        return;
      }
      const normalized = normalizeHomeDraft(rawQuestion);
      if (normalized.error) {
        setComposerError(normalized.error);
        composerRef.current?.focus();
        return;
      }
      if (!normalized.text) {
        return;
      }
      const attachmentIds = explicitAttachmentIds ?? readyAttachmentIds(attachments);
      const sourceAttachments = explicitAttachments ?? attachments;
      const sentAttachments: ChatRunAttachmentItem[] = attachmentIds.map((documentId, index) => {
        const local = sourceAttachments.find((item) => item.documentId === documentId);
        return {
          document_id: documentId,
          name: local?.name ?? `附件 ${index + 1}`,
          size_bytes: local?.sizeBytes ?? null,
        };
      });
      setComposerError(null);
      setDraft('');
      void streamRun({
        question: normalized.text,
        endpoint: `/api/v1/chat/sessions/${session.id}/runs`,
        body: {
          question: normalized.text,
          kb_ids: effectiveKbIds,
          attachments: attachmentIds.map((documentId) => ({ document_id: documentId })),
          reasoning_effort: reasoningEffort,
          ...(activeModelId ? { model_id: activeModelId } : {}),
        },
        attachments: sentAttachments,
      });
    },
    [activeModelId, attachments, effectiveKbIds, reasoningEffort, session.id, streamRun],
  );

  // Consume the one-time handoff produced by the home composer and clean the URL.
  useEffect(() => {
    if (handoffConsumedRef.current) {
      return;
    }
    handoffConsumedRef.current = true;
    const parsed = parseChatHandoff({
      ask: initialAsk ?? undefined,
      attachments: initialAttachments ?? undefined,
    });
    if (!parsed.question) {
      return;
    }
    router.replace(`/chat/${session.id}`, { scroll: false });
    const question = parsed.question;
    void (async () => {
      let hydrated: ComposerAttachment[] = [];
      if (parsed.attachmentIds.length > 0) {
        hydrated = await hydrateHandoffAttachments(parsed.attachmentIds);
      }
      void submitQuestion(question, parsed.attachmentIds, hydrated);
    })();
  }, [
    hydrateHandoffAttachments,
    initialAsk,
    initialAttachments,
    router,
    session.id,
    submitQuestion,
  ]);

  const stopGeneration = useCallback(() => {
    const active = activeStreamRef.current;
    if (!active) {
      return;
    }
    active.controller.abort();
    setRuns((current) =>
      current.map((run) =>
        run.id === active.runId ? { ...run, status: 'cancelled', error_code: null } : run,
      ),
    );
  }, []);

  const regenerateRun = useCallback(
    (run: ChatRunItem) => {
      if (run.id.startsWith('local-') || !canRegenerateRun(run)) {
        return;
      }
      void streamRun({
        question: run.question,
        endpoint: `/api/v1/chat/runs/${run.id}/retry`,
      });
    },
    [streamRun],
  );

  const rateRun = useCallback(
    async (run: ChatRunItem, rating: 'good' | 'bad') => {
      if (run.id.startsWith('local-') || feedbackBusyRef.current.has(run.id)) {
        return;
      }
      const currentRating = feedback[run.id] ?? null;
      const { next, action } = resolveFeedbackAction(currentRating, rating);
      feedbackBusyRef.current.add(run.id);
      setFeedbackError((current) => {
        if (!(run.id in current)) return current;
        const copy = { ...current };
        delete copy[run.id];
        return copy;
      });
      try {
        if (action === 'remove') {
          await apiRequest<{ removed: number }>(`/api/v1/chat/runs/${run.id}/feedback`, {
            method: 'DELETE',
          });
        } else {
          await apiRequest<FeedbackResponse>(`/api/v1/chat/runs/${run.id}/feedback`, {
            method: 'POST',
            body: { rating: rating === 'good' ? 'up' : 'down' },
          });
        }
        if (mountedRef.current) {
          setFeedback((current) => {
            const updated = { ...current };
            if (next === null) {
              delete updated[run.id];
            } else {
              updated[run.id] = next;
            }
            return updated;
          });
          showToast(action === 'remove' ? '已取消反馈' : '感谢反馈，已保存', 'success');
        }
      } catch (error) {
        if (mountedRef.current) {
          const message = getApiErrorMessage(
            error,
            action === 'remove' ? '取消反馈失败，请稍后重试' : '提交反馈失败，请稍后重试',
          );
          setFeedbackError((current) => ({ ...current, [run.id]: message }));
        }
      } finally {
        feedbackBusyRef.current.delete(run.id);
      }
    },
    [feedback, showToast],
  );

  const copyText = useCallback(
    async (text: string, successMessage: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(successMessage, 'success');
      } catch {
        showToast('复制失败，请手动复制', 'error');
      }
    },
    [showToast],
  );

  const editQuestion = useCallback((question: string) => {
    setDraft(question);
    requestAnimationFrame(() => {
      composerRef.current?.focus();
      composerRef.current?.setSelectionRange(question.length, question.length);
    });
  }, []);

  const openSourcesModal = useCallback((runId: string, focusIndex: number | null) => {
    modalTriggerRef.current = document.activeElement as HTMLElement | null;
    setSourcesModal({ runId, focusIndex });
  }, []);

  const closeModal = useCallback(() => {
    setSourcesModal(null);
    setMemoryModalOpen(false);
    modalTriggerRef.current?.focus();
  }, []);

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      shouldSendOnComposerKey({
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        isComposing: event.nativeEvent.isComposing,
        sendMode,
      })
    ) {
      event.preventDefault();
      submitQuestion(draft);
    }
  };

  const modalRun = sourcesModal ? runs.find((run) => run.id === sourcesModal.runId) : null;
  const kbNames = useMemo(
    () => new Map(knowledgeBases.map((kb) => [kb.id, kb.name])),
    [knowledgeBases],
  );

  return (
    <div className="chat-page chat-session-page" ref={rootRef}>
      <div className="chat-scroll" ref={scrollRef}>
        <div className="chat-thread">
          {runs.map((run) => {
            const active = isActiveRunStatus(run.status) || run.id === streamingRunId;
            const answer = run.answer ?? '';
            const paragraphs = splitAnswerParagraphs(answer);
            const thinking = active ? run.thinking?.trim() || '' : resolveChatRunThinking(run);
            const thinkingCollapsed = collapsedThinking[run.id] === true;
            const thinkingState = resolveThinkingState({ status: run.status, streaming: active });
            const thinkingSeconds = resolveThinkingSeconds(
              {
                status: run.status,
                created_at: run.created_at,
                latency_ms: run.latency_ms,
                streaming: active,
              },
              nowMs || new Date(run.created_at).getTime(),
            );
            const time = formatChatTime(run.created_at);
            const terminal = !active && canRegenerateRun(run);
            const rated = feedback[run.id];
            const failed = run.status === 'failed' || run.status === 'partial';
            const cancelled = run.status === 'cancelled';
            const runAttachments = (run.attachments ?? []).filter((item) => item.name);
            const chips = resolveQuoteChips(run.citations);
            const refsCollapsed = collapsedRefs[run.id] === true;
            const refDuration = formatRunDuration(run.latency_ms);
            const thinkingStart = new Date(run.created_at).getTime();
            return (
              <Fragment key={run.id}>
                <div className="chat-msg user">
                  <div className="user-msg-col">
                    {runAttachments.length > 0 ? (
                      <div className="user-attach-list">
                        {runAttachments.map((item) => {
                          const meta = [fileTypeLabel(item.name), formatFileSize(item.size_bytes)]
                            .filter(Boolean)
                            .join(' · ');
                          return (
                            <div
                              className="user-attach-card"
                              key={`${item.document_id}-${item.name}`}
                            >
                              <FileTypeIcon
                                name={item.name}
                                size={28}
                                className="user-attach-ico"
                              />
                              <div className="user-attach-main">
                                <span className="user-attach-name" title={item.name}>
                                  {item.name}
                                </span>
                                <span className="user-attach-meta">{meta}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                    <div className="user-bubble">{run.question}</div>
                    <div className="msg-meta">
                      <button
                        type="button"
                        title="复制"
                        aria-label="复制问题"
                        onClick={() => void copyText(run.question, '已复制问题')}
                      >
                        <Icon name="copy" size={13} />
                      </button>
                      <button
                        type="button"
                        title="编辑"
                        aria-label="编辑问题"
                        disabled={hasActiveRun}
                        onClick={() => editQuestion(run.question)}
                      >
                        <Icon name="pencil" size={13} />
                      </button>
                      <span>{time}</span>
                    </div>
                  </div>
                </div>
                <div className="chat-msg assistant">
                  <div className="assistant-body" data-run-id={run.id}>
                    {thinking ? (
                      <div
                        className="thinking-box"
                        data-think-state={thinkingState}
                        data-think-start={
                          Number.isFinite(thinkingStart) ? thinkingStart : undefined
                        }
                      >
                        <div
                          className="thinking-head"
                          role="button"
                          tabIndex={0}
                          aria-expanded={!thinkingCollapsed}
                          onClick={() =>
                            setCollapsedThinking((current) => ({
                              ...current,
                              [run.id]: !thinkingCollapsed,
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setCollapsedThinking((current) => ({
                                ...current,
                                [run.id]: !thinkingCollapsed,
                              }));
                            }
                          }}
                        >
                          <Icon
                            name={thinkingState === 'interrupted' ? 'circle-alert' : 'sparkle'}
                            size={13}
                          />
                          <span className="thinking-label">
                            {thinkingStateLabel(thinkingState)}
                          </span>
                          <span className="thinking-time">用时 {thinkingSeconds} 秒</span>
                          {thinkingState === 'thinking' ? (
                            <span className="spinner thinking-spinner" aria-hidden="true" />
                          ) : null}
                          <span className="think-toggle">
                            {thinkingCollapsed ? '展开' : '收起'}
                          </span>
                          <Icon
                            name={thinkingCollapsed ? 'chevron-down' : 'chevron-up'}
                            size={12}
                          />
                        </div>
                        {!thinkingCollapsed ? (
                          <div className="thinking-text">{thinking}</div>
                        ) : null}
                      </div>
                    ) : null}
                    {paragraphs.length > 0 ? (
                      <div className="ai-text">
                        <div className="chat-md">
                          {paragraphs.map((paragraph, paragraphIndex) => (
                            <Fragment key={`${run.id}-p-${paragraphIndex}`}>
                              {paragraphIndex > 0 ? <div className="fg-md-gap" /> : null}
                              <div className="chat-md-p">
                                {tokenizeRichInline(paragraph, run.citations.length).map(
                                  (token, tokenIndex) => {
                                    if (token.type === 'citation') {
                                      return (
                                        <button
                                          key={`${run.id}-c-${paragraphIndex}-${tokenIndex}`}
                                          type="button"
                                          className="chat-cite"
                                          title={`查看第 ${token.index} 条引用`}
                                          aria-label={`查看第 ${token.index} 条引用`}
                                          onClick={() =>
                                            openSourcesModal(run.id, token.index ?? null)
                                          }
                                        >
                                          {token.value}
                                        </button>
                                      );
                                    }
                                    if (token.type === 'bold') {
                                      return (
                                        <strong key={`${run.id}-b-${paragraphIndex}-${tokenIndex}`}>
                                          {token.value}
                                        </strong>
                                      );
                                    }
                                    if (token.type === 'code') {
                                      return (
                                        <code key={`${run.id}-k-${paragraphIndex}-${tokenIndex}`}>
                                          {token.value}
                                        </code>
                                      );
                                    }
                                    if (token.type === 'link') {
                                      return (
                                        <a
                                          key={`${run.id}-l-${paragraphIndex}-${tokenIndex}`}
                                          className="chat-md-link"
                                          href={token.href}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                        >
                                          {token.value}
                                        </a>
                                      );
                                    }
                                    return (
                                      <Fragment key={`${run.id}-t-${paragraphIndex}-${tokenIndex}`}>
                                        {token.value}
                                      </Fragment>
                                    );
                                  },
                                )}
                              </div>
                            </Fragment>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {active && paragraphs.length === 0 && !thinking ? (
                      <div className="ai-text">
                        <div className="chat-inline-note" role="status">
                          <span className="spinner" aria-hidden="true" />
                          正在查找资料并整理回答…
                        </div>
                      </div>
                    ) : null}
                    {active && slowStreaming && paragraphs.length === 0 ? (
                      <div className="chat-run-slow" role="status">
                        <Icon name="sparkle" size={13} />
                        <span>模型响应较慢，仍在等待回答…</span>
                      </div>
                    ) : null}
                    {run.citations.length > 0 ? (
                      <div
                        className={`sources-card fg-refs-card${refsCollapsed ? ' is-collapsed' : ''}`}
                      >
                        <div
                          className="sources-head"
                          role="button"
                          tabIndex={0}
                          aria-expanded={!refsCollapsed}
                          onClick={() =>
                            setCollapsedRefs((current) => ({
                              ...current,
                              [run.id]: !refsCollapsed,
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setCollapsedRefs((current) => ({
                                ...current,
                                [run.id]: !refsCollapsed,
                              }));
                            }
                          }}
                        >
                          <span className="src-left">
                            <span className="src-label">引用</span>
                          </span>
                          <span className="src-rule" aria-hidden="true" />
                        </div>
                        {!refsCollapsed ? (
                          <>
                            <QuoteChips
                              chips={chips}
                              onOpen={(index) => openSourcesModal(run.id, index)}
                            />
                            <div className="fg-refs-meta">
                              <span className="fg-refs-tag is-ref">
                                {run.citations.length}条引用
                              </span>
                              <span className="fg-refs-tag is-ctx">
                                {run.citations.length}条上下文
                              </span>
                              {refDuration ? (
                                <span className="fg-refs-tag is-time">{refDuration}</span>
                              ) : null}
                              <button
                                type="button"
                                className="fg-refs-tag is-detail"
                                onClick={() => openSourcesModal(run.id, 1)}
                              >
                                查看详情
                              </button>
                            </div>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                    {run.memory_refs.length > 0 ? (
                      <div className="sources-card v30-memref">
                        <div className="sources-head">
                          <span className="src-left">
                            <Icon name="brain" size={13} />
                            长期记忆 ({run.memory_refs.length})
                          </span>
                          <button
                            type="button"
                            className="view-detail"
                            onClick={() => setMemoryModalOpen(true)}
                          >
                            管理记忆
                          </button>
                        </div>
                        <div className="v30-memref-note">
                          已作为背景附加给模型，仅在相关时参考。
                        </div>
                        <div className="v30-memref-list">
                          {run.memory_refs.slice(0, 3).map((memory) => (
                            <span
                              key={memory.id}
                              className="v30-memref-chip"
                              title={memory.content}
                            >
                              {memory.content}
                            </span>
                          ))}
                          {run.memory_refs.length > 3 ? (
                            <span className="v30-memref-more">+{run.memory_refs.length - 3}</span>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    {failed ? (
                      <div className="chat-run-error" role="alert">
                        <Icon name="alert-circle" size={14} />
                        <span>{resolveChatErrorText(run.error_code)}</span>
                        {terminal ? (
                          <button
                            type="button"
                            className="chat-run-retry"
                            onClick={() => regenerateRun(run)}
                          >
                            重新生成
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {cancelled && !active ? (
                      <div className="chat-run-cancelled">已停止生成</div>
                    ) : null}
                    {terminal && run.answer !== null && run.answer.trim().length > 0 ? (
                      <div className="ai-actions">
                        <button
                          type="button"
                          title="复制回答"
                          aria-label="复制回答"
                          onClick={() => void copyText(answer, '已复制回答')}
                        >
                          <Icon name="copy" size={14} />
                        </button>
                        <button
                          type="button"
                          title="重新生成"
                          aria-label="重新生成"
                          disabled={hasActiveRun}
                          onClick={() => regenerateRun(run)}
                        >
                          <Icon name="refresh-cw" size={14} />
                        </button>
                        <button
                          type="button"
                          title="有帮助"
                          aria-label="有帮助"
                          aria-pressed={rated === 'good'}
                          className={`vote${rated === 'good' ? ' rated' : ''}`}
                          onClick={() => void rateRun(run, 'good')}
                        >
                          <Icon name="thumbs-up" size={14} />
                        </button>
                        <button
                          type="button"
                          title="没帮助"
                          aria-label="没帮助"
                          aria-pressed={rated === 'bad'}
                          className={`vote${rated === 'bad' ? ' rated' : ''}`}
                          onClick={() => void rateRun(run, 'bad')}
                        >
                          <Icon name="thumbs-down" size={14} />
                        </button>
                        {feedbackError[run.id] ? (
                          <span className="chat-feedback-error" role="alert">
                            {feedbackError[run.id]}
                          </span>
                        ) : null}
                        <span className="time">{time}</span>
                      </div>
                    ) : null}
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>
      </div>

      <div className="chat-composer-bottom">
        <div className="composer-stack">
          <ComposerAttachmentTrack
            items={attachments}
            onRemove={removeAttachment}
            onRetry={retryAttachment}
          />

          <div className="composer-float">
            <textarea
              ref={composerRef}
              id="chatComposerInput"
              value={draft}
              placeholder={composerPlaceholder(selectedKbIds.length)}
              aria-label="输入问题"
              aria-invalid={Boolean(composerError)}
              aria-describedby={composerError ? 'chatComposerError' : undefined}
              onChange={(event) => {
                setDraft(event.target.value);
                setComposerError(null);
              }}
              onKeyDown={handleComposerKeyDown}
              disabled={streamingRunId !== null}
            />
            {composerError ? (
              <div id="chatComposerError" className="chat-composer-error" role="alert">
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
                aria-label={`添加文件或选择知识库，当前知识库：${kbLabel}`}
                aria-haspopup="menu"
                aria-expanded={popover === 'plus'}
                aria-controls="chatPlusPopover"
                onClick={() => togglePopover('plus')}
              >
                <Icon name="plus" size={16} />
              </button>
              <button
                type="button"
                className={`chat-model-pill${activeModelName ? ' is-active' : ' is-empty'}`}
                ref={modelTriggerRef}
                title={activeModelName ? `当前模型：${activeModelName}` : '还没有可用模型'}
                aria-label={`当前模型：${activeModelName ?? '未配置模型'}`}
                aria-haspopup="menu"
                aria-expanded={popover === 'model'}
                aria-controls="chatModelPopover"
                onClick={() => togglePopover('model')}
              >
                <span className="pill-name">{activeModelName ?? '未配置模型'}</span>
                <Icon name="chevron-down" size={12} />
              </button>
              {streamingRunId ? (
                <button
                  type="button"
                  className="chat-send stop"
                  aria-label="停止生成"
                  onClick={stopGeneration}
                >
                  <Icon name="square" size={13} />
                  <span>停止</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={`chat-send${
                    draft.trim() && !hasActiveRun && busyAttachments.length === 0 ? ' ready' : ''
                  }`}
                  aria-label="发送"
                  aria-disabled={!draft.trim() || hasActiveRun || busyAttachments.length > 0}
                  disabled={!draft.trim() || hasActiveRun || busyAttachments.length > 0}
                  onClick={() => submitQuestion(draft)}
                >
                  <Icon name="send" size={14} />
                  <span>发送</span>
                </button>
              )}
              {popover === 'plus' ? (
                <ComposerPlusMenu
                  id="chatPlusPopover"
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
                  memoryCount={memoryContents.length}
                  onOpenMemory={() => {
                    closePopover();
                    setMemoryModalOpen(true);
                  }}
                />
              ) : null}

              {popover === 'model' ? (
                <ComposerModelMenu
                  id="chatModelPopover"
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

      {sourcesModal && modalRun ? (
        <ChatSourcesDrawer
          run={modalRun}
          focusIndex={sourcesModal.focusIndex}
          kbNames={kbNames}
          onFocusChange={(index) => setSourcesModal({ runId: modalRun.id, focusIndex: index })}
          onClose={closeModal}
        />
      ) : null}

      {memoryModalOpen ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeModal();
            }
          }}
        >
          <div
            className="modal narrow chat-memory-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-memory-modal-title"
          >
            <div className="modal-head">
              <div>
                <h2 className="modal-title" id="chat-memory-modal-title">
                  长期记忆
                </h2>
                <p className="modal-desc">以下记忆会在相关话题中作为背景参考，不改变知识库引用。</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭长期记忆"
                onClick={closeModal}
              >
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body">
              {memoryContents.length === 0 ? (
                <div className="chat-pop-status">暂无启用的长期记忆。</div>
              ) : (
                <ul className="chat-memory-list">
                  {memoryContents.map((content, index) => (
                    <li key={`${index}-${content.slice(0, 16)}`}>{content}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-primary" onClick={closeModal}>
                关闭
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <span className="sr-only" aria-live="polite">
        {title}
      </span>
    </div>
  );
}
