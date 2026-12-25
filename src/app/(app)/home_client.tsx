'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandLogo, Icon } from '@/components/icons';
import { apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  type HomeDocumentOption,
  type HomeKnowledgeBase,
  type HomePopover,
  type HomeSendMode,
  buildChatHandoffPath,
  isAttachableDocument,
  normalizeHomeDraft,
  resolveKbLabel,
  resolveSelectedKbIds,
  shouldSendOnComposerKey,
  toggleAttachmentSelection,
} from '@/lib/ui/chat_home';

const DEFAULT_SITE_LOGO_URL = '/assets/logo/default_logo.svg';
const SEND_PLACEHOLDER = '问点什么吧，我会从你的资料里找答案…';

interface DocumentPageResponse {
  items: HomeDocumentOption[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    has_more: boolean;
  };
}

interface DocPickerState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  items: HomeDocumentOption[];
  message: string | null;
}

interface SelectedAttachment {
  id: string;
  name: string;
}

export interface HomeClientProps {
  knowledgeBases: HomeKnowledgeBase[];
  chatModelName: string | null;
  sendMode: HomeSendMode;
  logoUrl: string;
}

/** Home / new-chat composer wired to real knowledge bases, model bindings and sessions. */
export function HomeClient({ knowledgeBases, chatModelName, sendMode, logoUrl }: HomeClientProps) {
  const router = useRouter();
  const [draft, setDraft] = useState('');
  const [composerError, setComposerError] = useState<string | null>(null);
  const [selectedKbId, setSelectedKbId] = useState('all');
  const [popover, setPopover] = useState<HomePopover>(null);
  const [attachments, setAttachments] = useState<SelectedAttachment[]>([]);
  const [docPicker, setDocPicker] = useState<DocPickerState>({
    status: 'idle',
    items: [],
    message: null,
  });
  const [pending, setPending] = useState(false);

  const composerRef = useRef<HTMLDivElement | null>(null);
  const kbTriggerRef = useRef<HTMLButtonElement | null>(null);
  const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const attachTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const docsAbortRef = useRef<AbortController | null>(null);
  const docsRequestRef = useRef(0);

  const allKbIds = useMemo(() => knowledgeBases.map((item) => item.id), [knowledgeBases]);
  const kbLabel = resolveKbLabel(selectedKbId, knowledgeBases);
  const modelConfigured = Boolean(chatModelName);
  const ready = Boolean(draft.trim()) && !pending;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      docsAbortRef.current?.abort();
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
        const trigger =
          popover === 'kb'
            ? kbTriggerRef.current
            : popover === 'model'
              ? modelTriggerRef.current
              : attachTriggerRef.current;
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

  const loadDocuments = useCallback(async () => {
    docsAbortRef.current?.abort();
    const controller = new AbortController();
    docsAbortRef.current = controller;
    const requestId = docsRequestRef.current + 1;
    docsRequestRef.current = requestId;
    setDocPicker({ status: 'loading', items: [], message: null });
    try {
      const query = buildQuery({ page: 1, page_size: 100, status: 'indexed' });
      const page = await apiRequest<DocumentPageResponse>(`/api/v1/documents${query}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || docsRequestRef.current !== requestId) {
        return;
      }
      setDocPicker({
        status: 'ready',
        items: page.items.filter(isAttachableDocument),
        message: null,
      });
    } catch (error) {
      if (controller.signal.aborted || docsRequestRef.current !== requestId) {
        return;
      }
      setDocPicker({
        status: 'error',
        items: [],
        message: getApiErrorMessage(error, '加载资料失败，请稍后重试'),
      });
    }
  }, []);

  const togglePopover = (next: Exclude<HomePopover, null>) => {
    const opening = popover !== next;
    setPopover(opening ? next : null);
    if (opening && next === 'attach' && docPicker.status === 'idle') {
      void loadDocuments();
    }
  };

  const selectKb = (kbId: string) => {
    setSelectedKbId(kbId);
    setPopover(null);
    kbTriggerRef.current?.focus();
  };

  const toggleAttachment = (doc: HomeDocumentOption) => {
    const result = toggleAttachmentSelection(
      attachments.map((item) => item.id),
      doc.id,
    );
    if (result.reason === 'limit') {
      setComposerError('最多关联 5 个附件');
      return;
    }
    if (result.reason === 'removed') {
      setAttachments((items) => items.filter((item) => item.id !== doc.id));
      return;
    }
    setAttachments((items) => [...items, { id: doc.id, name: doc.name }]);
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
    pendingRef.current = true;
    if (mountedRef.current) {
      setPending(true);
      setComposerError(null);
    }
    try {
      const session = await apiRequest<{ id: string }>('/api/v1/chat/sessions', {
        method: 'POST',
        body: { kb_ids: resolveSelectedKbIds(selectedKbId, allKbIds) },
      });
      const handoff = buildChatHandoffPath(
        session.id,
        normalized.text,
        attachments.map((item) => item.id),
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
          <div className="chat-input-card" ref={composerRef}>
            <textarea
              id="chatInput"
              value={draft}
              rows={2}
              placeholder={SEND_PLACEHOLDER}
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
            {attachments.length > 0 ? (
              <div className="chat-attach-list" aria-label="已关联附件">
                {attachments.map((item) => (
                  <div className="chat-attach-chip" key={item.id}>
                    <Icon name="paperclip" size={13} />
                    <span className="chat-attach-name">{item.name}</span>
                    <button
                      type="button"
                      aria-label={`移除附件 ${item.name}`}
                      onClick={() =>
                        setAttachments((items) => items.filter((entry) => entry.id !== item.id))
                      }
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="chat-toolbar">
              <button
                type="button"
                className={`chat-tool${kbLabel !== '全部知识库' ? ' is-active' : ''}`}
                ref={kbTriggerRef}
                aria-haspopup="menu"
                aria-expanded={popover === 'kb'}
                aria-controls="home-kb-popover"
                aria-label={`选择知识库，当前：${kbLabel}`}
                onClick={() => togglePopover('kb')}
              >
                <Icon name="book-open" size={14} />
                <span>{kbLabel}</span>
                <Icon name="chevron-down" size={12} />
              </button>
              <button
                type="button"
                className={`chat-tool${modelConfigured ? ' is-active' : ''}`}
                ref={modelTriggerRef}
                title={modelConfigured ? '当前回答方式' : '未配置模型服务，点击前往配置'}
                aria-haspopup="menu"
                aria-expanded={popover === 'model'}
                aria-controls="home-model-popover"
                aria-label={`当前回答方式：${modelConfigured ? 'AI 回答' : '未配置模型'}`}
                onClick={() => togglePopover('model')}
              >
                <Icon name="box" size={14} />
                <span>{modelConfigured ? 'AI 回答' : '未配置模型'}</span>
              </button>
              <button
                type="button"
                className="chat-tool chat-attach-btn"
                ref={attachTriggerRef}
                title="选择附件（已索引文本资料，最多 5 个）"
                aria-label="选择附件"
                aria-haspopup="dialog"
                aria-expanded={popover === 'attach'}
                aria-controls="home-attach-popover"
                onClick={() => togglePopover('attach')}
              >
                <Icon name="paperclip" size={14} />
              </button>
              <button
                type="button"
                className={`chat-send${ready ? ' ready' : ''}`}
                aria-disabled={!ready}
                disabled={pending}
                aria-label="发送问题"
                onClick={() => void handleSend()}
              >
                <Icon name="send" size={14} />
                <span>{pending ? '创建中' : '发送'}</span>
              </button>
            </div>
            {popover === 'kb' ? (
              <div
                id="home-kb-popover"
                className="context-menu chat-pop"
                role="menu"
                aria-label="选择知识库"
              >
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={selectedKbId === 'all'}
                  className={`menu-item${selectedKbId === 'all' ? ' sel' : ''}`}
                  onClick={() => selectKb('all')}
                >
                  <Icon name="globe" size={14} />
                  <span>全部知识库</span>
                </button>
                {knowledgeBases.map((item) => (
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={selectedKbId === item.id}
                    className={`menu-item${selectedKbId === item.id ? ' sel' : ''}`}
                    key={item.id}
                    onClick={() => selectKb(item.id)}
                  >
                    <Icon name="book-open" size={14} />
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {popover === 'model' ? (
              <div
                id="home-model-popover"
                className="context-menu chat-pop"
                role="menu"
                aria-label="当前回答方式"
              >
                <div className="chat-pop-caption">当前回答方式</div>
                <div className="menu-item chat-mode-row">
                  <Icon name="sparkle" size={14} />
                  <span>{modelConfigured ? `AI 生成回答（${chatModelName}）` : '智能问答'}</span>
                </div>
                <div className="chat-pop-tip">
                  {modelConfigured
                    ? '回答会基于检索到的资料生成，并标注参考资料编号。'
                    : '基于检索到的资料整理回答，并标注参考资料编号。'}
                </div>
                <div className="menu-divider" />
                <Link href="/ai-services" className="menu-item" role="menuitem">
                  <Icon name="settings" size={14} />
                  <span>前往模型服务</span>
                </Link>
              </div>
            ) : null}
            {popover === 'attach' ? (
              <div
                id="home-attach-popover"
                className="context-menu chat-pop chat-attach-pop"
                role="dialog"
                aria-label="选择附件"
              >
                <div className="chat-pop-caption">关联已索引文本资料（最多 5 个）</div>
                {docPicker.status === 'loading' ? (
                  <div className="chat-pop-status">加载资料中…</div>
                ) : null}
                {docPicker.status === 'error' ? (
                  <div className="chat-pop-status chat-pop-error" role="alert">
                    <span>{docPicker.message ?? '加载资料失败，请稍后重试'}</span>
                    <button
                      type="button"
                      className="chat-pop-retry"
                      onClick={() => void loadDocuments()}
                    >
                      重试
                    </button>
                  </div>
                ) : null}
                {docPicker.status === 'ready' && docPicker.items.length === 0 ? (
                  <div className="chat-pop-status">
                    暂无可关联的已索引文本资料，请先前往知识库导入资料。
                  </div>
                ) : null}
                {docPicker.status === 'ready' && docPicker.items.length > 0 ? (
                  <div className="chat-attach-options">
                    {docPicker.items.map((doc) => {
                      const selected = attachments.some((item) => item.id === doc.id);
                      return (
                        <button
                          type="button"
                          className={`menu-item${selected ? ' sel' : ''}`}
                          key={doc.id}
                          aria-pressed={selected}
                          onClick={() => toggleAttachment(doc)}
                        >
                          <Icon name="file-text" size={14} />
                          <span className="chat-attach-option-name">{doc.name}</span>
                          {selected ? <Icon name="check" size={14} /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                <div className="menu-divider" />
                <Link href="/knowledge-items" className="menu-item" role="menuitem">
                  <Icon name="database" size={14} />
                  <span>前往资料管理</span>
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
