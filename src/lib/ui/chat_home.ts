/**
 * Pure state helpers for the home/new-chat composer. Kept framework-free so
 * the real session handoff, attachment guard and keyboard behavior are
 * verifiable without a browser.
 */

export const MAX_HOME_ATTACHMENTS = 5;
export const HOME_MAX_QUESTION_LENGTH = 4000;

export type HomePopover = 'kb' | 'model' | 'attach' | null;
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

/** Returns the real knowledge-base scope for the next session. */
export function resolveSelectedKbIds(selectedKbId: string, allKbIds: readonly string[]): string[] {
  const unique = Array.from(new Set(allKbIds));
  if (selectedKbId === 'all') {
    return unique;
  }
  return unique.includes(selectedKbId) ? [selectedKbId] : [];
}

/** Returns the human label of the selected knowledge-base scope. */
export function resolveKbLabel(selectedKbId: string, kbs: readonly HomeKnowledgeBase[]): string {
  if (selectedKbId === 'all') {
    return '全部知识库';
  }
  return kbs.find((item) => item.id === selectedKbId)?.name ?? '全部知识库';
}

/** Only indexed, enabled, non-image documents can be attached to a run. */
export function isAttachableDocument(doc: HomeDocumentOption): boolean {
  return doc.status === 'indexed' && !doc.is_disabled && doc.doc_type !== 'image';
}

export interface AttachmentToggleResult {
  ids: string[];
  reason: 'added' | 'removed' | 'limit' | 'noop';
}

/** Toggles one attachment ID while enforcing the backend's five-item limit. */
export function toggleAttachmentSelection(
  selectedIds: readonly string[],
  documentId: string,
  max = MAX_HOME_ATTACHMENTS,
): AttachmentToggleResult {
  if (selectedIds.includes(documentId)) {
    return { ids: selectedIds.filter((id) => id !== documentId), reason: 'removed' };
  }
  if (selectedIds.length >= max) {
    return { ids: [...selectedIds], reason: 'limit' };
  }
  return { ids: [...selectedIds, documentId], reason: 'added' };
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
