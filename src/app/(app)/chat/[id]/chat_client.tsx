'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Icon } from '@/components/icons';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  isAttachableDocument,
  normalizeHomeDraft,
  resolveSelectedKbIds,
  shouldSendOnComposerKey,
  toggleAttachmentSelection,
  type HomeDocumentOption,
  type HomePopover,
  type HomeSendMode,
} from '@/lib/ui/chat_home';
import {
  buildRetrievalSummary,
  canRegenerateRun,
  consumeSseBuffer,
  formatChatTime,
  formatCitationPercent,
  formatCitationPercentPrecise,
  isActiveRunStatus,
  parseChatHandoff,
  resolveChatErrorText,
  resolveChatKbLabel,
  resolveChatRunThinking,
  splitAnswerParagraphs,
  tokenizeCitations,
  type ChatCitationItem,
  type ChatRunItem,
  type ChatSessionItem,
} from '@/lib/ui/chat_page';

interface ChatClientProps {
  session: ChatSessionItem;
  initialRuns: ChatRunItem[];
  knowledgeBases: Array<{ id: string; name: string }>;
  chatModelName: string | null;
  sendMode: HomeSendMode;
  memoryContents: string[];
  initialAsk: string | null;
  initialAttachments: string | null;
}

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

export function ChatClient({
  session,
  initialRuns,
  knowledgeBases,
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
  const [selectedKbId, setSelectedKbId] = useState<string>(() => {
    const initial = session.kb_ids;
    const only = initial[0];
    if (initial.length === 1 && only && knowledgeBases.some((kb) => kb.id === only)) {
      return only;
    }
    return 'all';
  });
  const [attachmentOptions, setAttachmentOptions] = useState<HomeDocumentOption[]>([]);
  const [attachmentStatus, setAttachmentStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>(
    'idle',
  );
  const [attachmentError, setAttachmentError] = useState('');
  const [selectedAttachments, setSelectedAttachments] = useState<string[]>(
    () =>
      parseChatHandoff({
        ask: initialAsk ?? undefined,
        attachments: initialAttachments ?? undefined,
      }).attachmentIds,
  );
  const [feedback, setFeedback] = useState<Record<string, 'good' | 'bad'>>({});
  const [feedbackError, setFeedbackError] = useState<Record<string, string>>({});
  const [collapsedThinking, setCollapsedThinking] = useState<Record<string, boolean>>({});
  const [sourcesModal, setSourcesModal] = useState<SourcesModalState | null>(null);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  const activeStreamRef = useRef<{ runId: string; controller: AbortController } | null>(null);
  const mountedRef = useRef(true);
  const handoffConsumedRef = useRef(false);
  const popoverTriggerRef = useRef<HTMLElement | null>(null);
  const modalTriggerRef = useRef<HTMLElement | null>(null);
  const feedbackBusyRef = useRef(new Set<string>());
  const refreshSequenceRef = useRef(0);
  const documentsLoadedRef = useRef(false);
  const initialScrollSkippedRef = useRef(false);

  const activeRuns = runs.filter((run) => isActiveRunStatus(run.status));
  // 慢响应提示：模型首包超过阈值的 run，用于把"空白 + 三个点"变成有解释的等待态。
  const [slowStreaming, setSlowStreaming] = useState(false);
  // 慢响应阈值：默认 12s 首包无内容即提示；验收环境可通过 NEXT_PUBLIC_CHAT_SLOW_HINT_MS 收紧。
  const slowHintMs = Number(process.env.NEXT_PUBLIC_CHAT_SLOW_HINT_MS ?? 12000) || 12000;
  const hasActiveRun = activeRuns.length > 0 || streamingRunId !== null;

  const selectedKbIds = useMemo(
    () =>
      resolveSelectedKbIds(
        selectedKbId,
        knowledgeBases.map((kb) => kb.id),
      ),
    [knowledgeBases, selectedKbId],
  );
  const kbLabel = useMemo(
    () => resolveChatKbLabel(selectedKbIds, knowledgeBases),
    [knowledgeBases, selectedKbIds],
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

  const loadDocuments = useCallback(async () => {
    setAttachmentStatus('loading');
    try {
      const payload = await apiRequest<{ items: HomeDocumentOption[] }>(
        `/api/v1/documents${buildQuery({ page: 1, page_size: 100, status: 'indexed' })}`,
      );
      if (!mountedRef.current) {
        return;
      }
      setAttachmentOptions(payload.items.filter(isAttachableDocument));
      setAttachmentStatus('ready');
      setAttachmentError('');
      documentsLoadedRef.current = true;
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      setAttachmentStatus('error');
      setAttachmentError(getApiErrorMessage(error, '加载资料失败，请稍后重试'));
    }
  }, []);

  const closePopover = useCallback((restoreFocus = false) => {
    setPopover(null);
    if (restoreFocus) {
      popoverTriggerRef.current?.focus();
    }
  }, []);

  const togglePopover = useCallback(
    (next: Exclude<HomePopover, null>, trigger: HTMLElement) => {
      popoverTriggerRef.current = trigger;
      setPopover((current) => {
        if (current === next) {
          return null;
        }
        if (next === 'attach' && !documentsLoadedRef.current && attachmentStatus !== 'loading') {
          void loadDocuments();
        }
        return next;
      });
    },
    [attachmentStatus, loadDocuments],
  );

  const streamRun = useCallback(
    async (input: { question: string; endpoint: string; body?: unknown }) => {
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
        thinking: '正在查找相关资料…',
        memory_refs: [],
        answer_type: 'rag',
        status: 'pending',
        citations: [],
        model_id: null,
        provider_fallback: false,
        error_code: null,
        latency_ms: null,
        created_at: new Date().toISOString(),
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
              const answerType = data.answer_type === 'no_hit' ? 'no_hit' : 'rag';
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
                answer_type: data.answer_type === 'no_hit' ? 'no_hit' : run.answer_type,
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
    (rawQuestion: string, explicitAttachmentIds?: string[]) => {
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
      const attachmentIds = explicitAttachmentIds ?? selectedAttachments;
      setComposerError(null);
      setDraft('');
      void streamRun({
        question: normalized.text,
        endpoint: `/api/v1/chat/sessions/${session.id}/runs`,
        body: {
          question: normalized.text,
          kb_ids: selectedKbIds,
          attachments: attachmentIds.map((documentId) => ({ document_id: documentId })),
        },
      });
    },
    [selectedAttachments, selectedKbIds, session.id, streamRun],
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
    if (parsed.attachmentIds.length > 0 && !documentsLoadedRef.current) {
      queueMicrotask(() => {
        void loadDocuments();
      });
    }
    const question = parsed.question;
    queueMicrotask(() => {
      void submitQuestion(question, parsed.attachmentIds);
    });
  }, [initialAsk, initialAttachments, loadDocuments, router, session.id, submitQuestion]);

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
      feedbackBusyRef.current.add(run.id);
      setFeedbackError((current) => {
        if (!(run.id in current)) return current;
        const next = { ...current };
        delete next[run.id];
        return next;
      });
      try {
        await apiRequest<FeedbackResponse>(`/api/v1/chat/runs/${run.id}/feedback`, {
          method: 'POST',
          body: { rating: rating === 'good' ? 'up' : 'down' },
        });
        if (mountedRef.current) {
          setFeedback((current) => ({ ...current, [run.id]: rating }));
          showToast('感谢反馈', 'success');
        }
      } catch (error) {
        if (mountedRef.current) {
          const message = getApiErrorMessage(error, '提交反馈失败，请稍后重试');
          setFeedbackError((current) => ({ ...current, [run.id]: message }));
        }
      } finally {
        feedbackBusyRef.current.delete(run.id);
      }
    },
    [showToast],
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

  return (
    <div className="chat-page chat-session-page" ref={rootRef}>
      <div className="chat-scroll" ref={scrollRef}>
        <div className="chat-thread">
          {runs.map((run) => {
            const active = isActiveRunStatus(run.status) || run.id === streamingRunId;
            const answer = run.answer ?? '';
            const paragraphs = splitAnswerParagraphs(answer);
            const thinking = active
              ? run.thinking?.trim() || '正在查找相关资料…'
              : resolveChatRunThinking(run);
            const thinkingCollapsed = collapsedThinking[run.id] === true;
            const time = formatChatTime(run.created_at);
            const terminal = !active && canRegenerateRun(run);
            const rated = feedback[run.id];
            const failed = run.status === 'failed' || run.status === 'partial';
            const cancelled = run.status === 'cancelled';
            return (
              <Fragment key={run.id}>
                <div className="chat-msg user">
                  <div className="user-msg-col">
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
                      <div className="thinking-box">
                        <button
                          type="button"
                          className="thinking-head"
                          aria-expanded={!thinkingCollapsed}
                          onClick={() =>
                            setCollapsedThinking((current) => ({
                              ...current,
                              [run.id]: !thinkingCollapsed,
                            }))
                          }
                        >
                          <Icon name="sparkle" size={13} />
                          <span>回答依据</span>
                          <span className="think-toggle">
                            {thinkingCollapsed ? '展开' : '收起'}
                          </span>
                          <Icon
                            name={thinkingCollapsed ? 'chevron-down' : 'chevron-up'}
                            size={12}
                          />
                        </button>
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
                                {tokenizeCitations(paragraph, run.citations.length).map(
                                  (token, tokenIndex) =>
                                    token.type === 'citation' ? (
                                      <button
                                        key={`${run.id}-c-${paragraphIndex}-${tokenIndex}`}
                                        type="button"
                                        className="chat-cite"
                                        title={`查看第 ${token.index} 条参考资料`}
                                        aria-label={`查看第 ${token.index} 条参考资料`}
                                        onClick={() =>
                                          openSourcesModal(run.id, token.index ?? null)
                                        }
                                      >
                                        {token.value}
                                      </button>
                                    ) : (
                                      <Fragment key={`${run.id}-t-${paragraphIndex}-${tokenIndex}`}>
                                        {token.value}
                                      </Fragment>
                                    ),
                                )}
                              </div>
                            </Fragment>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {active && slowStreaming && paragraphs.length === 0 ? (
                      <div className="chat-run-slow" role="status">
                        <Icon name="sparkle" size={13} />
                        <span>模型响应较慢，仍在等待回答…</span>
                      </div>
                    ) : null}
                    {active && paragraphs.length === 0 ? (
                      <div className="ai-text chat-pending" aria-label="回答生成中">
                        <span className="chat-typing-dot" />
                        <span className="chat-typing-dot" />
                        <span className="chat-typing-dot" />
                      </div>
                    ) : null}
                    {run.citations.length > 0 ? (
                      <div className="sources-card">
                        <div className="sources-head">
                          <span className="src-left">
                            参考资料 ({run.citations.length})
                            <Icon name="chevron-down" size={12} />
                          </span>
                          {run.citations.length > 2 ? (
                            <button
                              type="button"
                              className="view-detail"
                              onClick={() => openSourcesModal(run.id, 1)}
                            >
                              <Icon name="eye" size={12} />
                              查看全部
                            </button>
                          ) : null}
                        </div>
                        {run.citations.slice(0, 2).map((citation, index) => (
                          <button
                            key={`${run.id}-src-${citation.chunk_id}`}
                            type="button"
                            className="source-item"
                            onClick={() => openSourcesModal(run.id, index + 1)}
                          >
                            <div className="si-title">
                              <span>
                                [{index + 1}] {citation.document_name}
                                {citation.document_deleted ? '（已删除）' : ''}{' '}
                                <span>匹配度 {formatCitationPercent(citation.similarity)}%</span>
                              </span>
                              <Icon name="chevron-right" size={12} />
                            </div>
                            <p>{citation.text}</p>
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {run.memory_refs.length > 0 ? (
                      <div className="sources-card v30-memref">
                        <div className="sources-head">
                          <span className="src-left">
                            <Icon name="brain" size={13} />
                            长期记忆 ({run.memory_refs.length})
                          </span>
                          <Link className="view-detail" href="/settings/memory">
                            管理记忆
                          </Link>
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
        <div className="composer-float">
          <textarea
            ref={composerRef}
            id="chatComposerInput"
            value={draft}
            placeholder="问点什么吧，我会从你的资料里找答案…"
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
          {selectedAttachments.length > 0 ? (
            <div className="chat-attach-list chat-composer-attachments">
              {selectedAttachments.map((id, index) => {
                const doc = attachmentOptions.find((item) => item.id === id);
                return (
                  <span className="chat-attach-chip" key={id}>
                    <Icon name="file-text" size={12} />
                    <span>{doc?.name ?? `附件 ${index + 1}`}</span>
                    <button
                      type="button"
                      aria-label={`移除附件 ${doc?.name ?? index + 1}`}
                      onClick={() =>
                        setSelectedAttachments((current) => current.filter((item) => item !== id))
                      }
                    >
                      <Icon name="x" size={11} />
                    </button>
                  </span>
                );
              })}
            </div>
          ) : null}
          <div className="chat-toolbar">
            <button
              type="button"
              className={`chat-tool${memoryContents.length > 0 ? ' is-active' : ''}`}
              title="查看长期记忆"
              aria-label={`查看长期记忆，共 ${memoryContents.length} 条`}
              data-pop-trigger="memory"
              onClick={(event) => {
                modalTriggerRef.current = event.currentTarget;
                setMemoryModalOpen(true);
              }}
            >
              <Icon name="brain" size={14} />
              <span>记忆{memoryContents.length > 0 ? ` ${memoryContents.length}` : ''}</span>
            </button>
            <button
              type="button"
              className={`chat-tool${selectedKbId !== 'all' ? ' is-active' : ''}`}
              title="选择知识库范围"
              aria-label={`知识库范围：${kbLabel}`}
              aria-haspopup="menu"
              aria-expanded={popover === 'kb'}
              data-pop-trigger="kb"
              onClick={(event) => togglePopover('kb', event.currentTarget)}
            >
              <Icon name="book-open" size={14} />
              <span className="trunc">{kbLabel}</span>
              <Icon name="chevron-down" size={12} />
            </button>
            <button
              type="button"
              className={`chat-tool${Boolean(chatModelName) ? ' is-active' : ''}`}
              title="当前回答方式"
              aria-label={`当前回答方式：${chatModelName ? `AI 回答，${chatModelName}` : '未配置模型'}`}
              aria-haspopup="menu"
              aria-expanded={popover === 'model'}
              data-pop-trigger="model"
              onClick={(event) => togglePopover('model', event.currentTarget)}
            >
              <Icon name="box" size={14} />
              <span>{chatModelName ? 'AI 回答' : '未配置模型'}</span>
            </button>
            <button
              type="button"
              className="chat-tool chat-attach-btn"
              title="选择附件"
              aria-label="选择附件"
              aria-haspopup="menu"
              aria-expanded={popover === 'attach'}
              data-pop-trigger="attach"
              onClick={(event) => togglePopover('attach', event.currentTarget)}
            >
              <Icon name="paperclip" size={14} />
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
                className={`chat-send${draft.trim() && !hasActiveRun ? ' ready' : ''}`}
                aria-label="发送"
                aria-disabled={!draft.trim() || hasActiveRun}
                disabled={!draft.trim() || hasActiveRun}
                onClick={() => submitQuestion(draft)}
              >
                <Icon name="send" size={14} />
                <span>发送</span>
              </button>
            )}
          </div>
          {popover === 'kb' ? (
            <div className="context-menu chat-pop" role="menu" aria-label="知识库范围">
              <div className="chat-pop-caption">回答时检索的知识库</div>
              <button
                type="button"
                className="menu-item"
                role="menuitemradio"
                aria-checked={selectedKbId === 'all'}
                onClick={() => {
                  setSelectedKbId('all');
                  closePopover(true);
                }}
              >
                <Icon name="book-open" size={14} />
                <span>全部知识库</span>
                {selectedKbId === 'all' ? <Icon name="check" size={13} /> : null}
              </button>
              {knowledgeBases.length === 0 ? (
                <div className="chat-pop-status">暂无知识库，请先创建并导入资料。</div>
              ) : (
                knowledgeBases.map((kb) => (
                  <button
                    key={kb.id}
                    type="button"
                    className="menu-item"
                    role="menuitemradio"
                    aria-checked={selectedKbId === kb.id}
                    onClick={() => {
                      setSelectedKbId(kb.id);
                      closePopover(true);
                    }}
                  >
                    <Icon name="book-open" size={14} />
                    <span className="trunc">{kb.name}</span>
                    {selectedKbId === kb.id ? <Icon name="check" size={13} /> : null}
                  </button>
                ))
              )}
            </div>
          ) : null}
          {popover === 'model' ? (
            <div className="context-menu chat-pop" role="menu" aria-label="当前回答方式">
              <div className="chat-pop-caption">当前回答方式</div>
              <div className="menu-item chat-mode-row" role="menuitem" aria-disabled="true">
                <Icon name="box" size={14} />
                <span className="trunc">
                  {chatModelName ? `AI 回答 · ${chatModelName}` : '未配置模型'}
                </span>
              </div>
              <div className="chat-pop-tip">
                {chatModelName
                  ? '使用「模型服务」中绑定的默认对话模型生成回答。'
                  : '请先在「模型服务」中配置并绑定默认对话模型。'}
              </div>
              <div className="menu-divider" />
              <Link className="menu-item" href="/ai-services" onClick={() => closePopover(false)}>
                <Icon name="key" size={14} />
                <span>前往模型服务</span>
              </Link>
            </div>
          ) : null}
          {popover === 'attach' ? (
            <div
              className="context-menu chat-pop chat-attach-pop"
              role="menu"
              aria-label="选择已索引资料作为附件"
            >
              <div className="chat-pop-caption">选择已索引资料（最多 5 个）</div>
              {attachmentStatus === 'loading' ? (
                <div className="chat-pop-status">正在加载资料…</div>
              ) : null}
              {attachmentStatus === 'error' ? (
                <div className="chat-pop-status chat-pop-error" role="alert">
                  <span>{attachmentError || '资料加载失败'}</span>
                  <button
                    type="button"
                    className="chat-pop-retry"
                    onClick={() => void loadDocuments()}
                  >
                    重试
                  </button>
                </div>
              ) : null}
              {attachmentStatus === 'ready' && attachmentOptions.length === 0 ? (
                <div className="chat-pop-status">暂无已索引的文本资料。</div>
              ) : null}
              {attachmentStatus === 'ready' && attachmentOptions.length > 0 ? (
                <div className="chat-attach-options">
                  {attachmentOptions.map((doc) => {
                    const pressed = selectedAttachments.includes(doc.id);
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        className="menu-item"
                        role="menuitemcheckbox"
                        aria-checked={pressed}
                        onClick={() => {
                          const result = toggleAttachmentSelection(selectedAttachments, doc.id);
                          if (result.reason === 'limit') {
                            setComposerError('最多选择 5 个附件');
                            return;
                          }
                          setSelectedAttachments(result.ids);
                        }}
                      >
                        <Icon name="file-text" size={14} />
                        <span className="chat-attach-option-name">{doc.name}</span>
                        {pressed ? <Icon name="check" size={13} /> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {sourcesModal && modalRun ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeModal();
            }
          }}
        >
          <div
            className="modal chat-sources-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-sources-modal-title"
          >
            <div className="modal-head">
              <h2 className="modal-title" id="chat-sources-modal-title">
                参考资料
              </h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭参考资料"
                onClick={closeModal}
              >
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p className="chat-sources-question">问题：{modalRun.question}</p>
              <div className="chat-sources-list">
                {modalRun.citations.map((citation, index) => (
                  <div
                    key={`${citation.chunk_id}-modal`}
                    className={`chat-source-modal-item${sourcesModal.focusIndex === index + 1 ? ' focus' : ''}`}
                  >
                    <div className="chat-source-modal-head">
                      <span>
                        #{index + 1} {citation.document_name}
                        {citation.document_deleted ? '（已删除）' : ''}
                      </span>
                      <span>匹配度 {formatCitationPercentPrecise(citation.similarity)}%</span>
                    </div>
                    <p>{citation.text}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-secondary" onClick={closeModal}>
                关闭
              </button>
            </div>
          </div>
        </div>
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
              <Link className="btn btn-secondary" href="/settings/memory" onClick={closeModal}>
                管理记忆
              </Link>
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
