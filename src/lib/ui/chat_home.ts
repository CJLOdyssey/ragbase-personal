/**
 * Pure state helpers for the home/new-chat composer. Kept framework-free so
 * the real session handoff, attachment guard and keyboard behavior are
 * verifiable without a browser.
 */

export const MAX_HOME_ATTACHMENTS = 5;
export const HOME_MAX_QUESTION_LENGTH = 4000;

export type HomePopover = 'plus' | 'model' | null;
export type HomeSendMode = 'enter' | 'ctrl_enter';

export interface HomeKnowledgeBase {
  id: string;
  name: string;
}

export interface HomeDocumentOption {
  id: string;
  name: string;
  kb_id: string;
  doc_type: string;
  status: string;
  is_disabled: boolean;
}

/** One selectable chat model inside the composer's model popover. */
export interface HomeModelOption {
  id: string;
  name: string;
  brandKey?: string;
}

/** Local lifecycle of a file attached to the composer. */
export type ComposerAttachmentStatus = 'uploading' | 'parsing' | 'ready' | 'failed';

/** A file card rendered above the input card. */
export interface ComposerAttachment {
  /** Stable local key; equals the document id once the upload is parsed. */
  key: string;
  name: string;
  status: ComposerAttachmentStatus;
  /** Document id, available after the import job created the document row. */
  documentId: string | null;
  /** Knowledge base the file was uploaded into (null while unknown). */
  kbId: string | null;
  /** Human name of that knowledge base for the card's second line. */
  kbName: string | null;
  /** File extension in upper case, used by the type block. */
  ext: string;
  /** 0-100 while uploading. */
  progress: number;
  message: string | null;
  /** Original file byte size, used by the sent-message attachment card. */
  sizeBytes?: number;
}

/** Returns the real knowledge-base scope for the next session. */
export function resolveSelectedKbIds(
  selectedKbIds: readonly string[],
  allKbIds: readonly string[],
): string[] {
  const unique = Array.from(new Set(allKbIds));
  return unique.filter((id) => selectedKbIds.includes(id));
}

/**
 * Human label of the knowledge-base scope shown in the `＋` menu tail.
 * Empty catalogue wins over the selection so the menu can explain itself.
 */
/**
 * 输入区占位文案。
 *
 * 未选知识库时不要承诺“从你的资料里找答案”——此时根本不会检索，
 * 文案与实际行为不一致会让用户以为回答有依据。
 */
export function composerPlaceholder(selectedKbCount: number): string {
  return selectedKbCount > 0 ? '问点什么吧，我会从你的资料里找答案…' : '问点什么吧…';
}

export function resolveKbLabel(
  selectedKbIds: readonly string[],
  kbs: readonly HomeKnowledgeBase[],
): string {
  if (kbs.length === 0) {
    return '无知识库';
  }
  const picked = kbs.filter((item) => selectedKbIds.includes(item.id));
  if (picked.length === 0) {
    return '未选择';
  }
  // 只有一个库时不写「全部知识库」，否则用户看不出到底选中了哪个库。
  const only = picked.length === 1 ? picked[0] : undefined;
  if (only) {
    return only.name;
  }
  if (picked.length === kbs.length) {
    return '全部知识库';
  }
  return `已选 ${picked.length} 个`;
}

/** Toggles one knowledge base while keeping the catalogue order. */
export function toggleKnowledgeBase(
  selectedKbIds: readonly string[],
  kbId: string,
  allKbIds: readonly string[],
): string[] {
  if (selectedKbIds.includes(kbId)) {
    return selectedKbIds.filter((id) => id !== kbId);
  }
  return allKbIds.filter((id) => id === kbId || selectedKbIds.includes(id));
}

/** Whether every catalogue entry is selected (drives the "全部知识库" row). */
export function isAllKnowledgeBaseSelected(
  selectedKbIds: readonly string[],
  allKbIds: readonly string[],
): boolean {
  return allKbIds.length > 0 && allKbIds.every((id) => selectedKbIds.includes(id));
}

/** Upper-case extension used by the file card's type block. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) {
    return 'FILE';
  }
  return name
    .slice(dot + 1)
    .toUpperCase()
    .slice(0, 4);
}

/** Document ids ready to be sent with the run (parsed + indexed only). */
export function readyAttachmentIds(items: readonly ComposerAttachment[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (item.status === 'ready' && item.documentId && !ids.includes(item.documentId)) {
      ids.push(item.documentId);
    }
  }
  return ids;
}

/** Determines whether a textarea key event should submit the home question. */
export function shouldSendOnComposerKey(input: {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  sendMode: HomeSendMode;
}): boolean {
  if (input.key !== 'Enter' || input.isComposing) {
    return false;
  }
  if (input.sendMode === 'ctrl_enter') {
    return input.ctrlKey || input.metaKey;
  }
  return !input.shiftKey && !input.ctrlKey && !input.metaKey;
}

/** Trims and length-checks a draft against the backend question limit. */
export function normalizeHomeDraft(value: string): { text: string; error: string | null } {
  const text = value.trim();
  if (!text) {
    return { text: '', error: null };
  }
  if (Array.from(text).length > HOME_MAX_QUESTION_LENGTH) {
    return { text, error: `问题不能超过 ${HOME_MAX_QUESTION_LENGTH} 个字符` };
  }
  return { text, error: null };
}

/** Builds the canonical chat-page handoff URL consumed after session creation. */
export function buildChatHandoffPath(
  sessionId: string,
  question: string,
  attachmentIds: readonly string[],
): string {
  const params = new URLSearchParams();
  params.set('ask', question.trim());
  if (attachmentIds.length > 0) {
    params.set('attachments', Array.from(new Set(attachmentIds)).join(','));
  }
  return `/chat/${encodeURIComponent(sessionId)}?${params.toString()}`;
}
