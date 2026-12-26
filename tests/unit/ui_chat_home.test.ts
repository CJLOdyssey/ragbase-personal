import { describe, expect, it } from 'vitest';
import {
  buildChatHandoffPath,
  isAttachableDocument,
  MAX_HOME_ATTACHMENTS,
  normalizeHomeDraft,
  resolveKbLabel,
  toggleKnowledgeBase,
  resolveSelectedKbIds,
  shouldSendOnComposerKey,
  toggleAttachmentSelection,
  type HomeDocumentOption,
} from '@/lib/ui/chat_home';

function doc(overrides: Partial<HomeDocumentOption> = {}): HomeDocumentOption {
  return {
    id: 'doc-1',
    name: '产品手册.pdf',
    kb_id: 'kb-1',
    doc_type: 'document',
    status: 'indexed',
    is_disabled: false,
    ...overrides,
  };
}

describe('home composer helpers', () => {
  it('keeps the multi-select scope in catalogue order and labels it', () => {
    expect(resolveSelectedKbIds(['kb-2', 'kb-1'], ['kb-1', 'kb-2', 'kb-1'])).toEqual([
      'kb-1',
      'kb-2',
    ]);
    expect(resolveSelectedKbIds(['kb-2'], ['kb-1', 'kb-2'])).toEqual(['kb-2']);
    expect(resolveSelectedKbIds(['missing'], ['kb-1'])).toEqual([]);
    expect(resolveSelectedKbIds([], ['kb-1'])).toEqual([]);
    expect(resolveKbLabel(['kb-1'], [{ id: 'kb-1', name: '产品手册' }])).toBe('产品手册');
    expect(
      resolveKbLabel(
        ['kb-1', 'kb-2'],
        [
          { id: 'kb-1', name: '产品手册' },
          { id: 'kb-2', name: '合同' },
        ],
      ),
    ).toBe('全部知识库');
    expect(resolveKbLabel([], [{ id: 'kb-1', name: '产品手册' }])).toBe('未选择');
    expect(resolveKbLabel([], [])).toBe('无知识库');
  });

  it('toggles one knowledge base without dropping the others', () => {
    expect(toggleKnowledgeBase(['kb-1'], 'kb-2', ['kb-1', 'kb-2'])).toEqual(['kb-1', 'kb-2']);
    expect(toggleKnowledgeBase(['kb-1', 'kb-2'], 'kb-1', ['kb-1', 'kb-2'])).toEqual(['kb-2']);
  });

  it('accepts only indexed enabled non-image documents', () => {
    expect(isAttachableDocument(doc())).toBe(true);
    expect(isAttachableDocument(doc({ status: 'processing' }))).toBe(false);
    expect(isAttachableDocument(doc({ is_disabled: true }))).toBe(false);
    expect(isAttachableDocument(doc({ doc_type: 'image' }))).toBe(false);
  });

  it('toggles attachments without duplicates and reports the five-item limit', () => {
    expect(toggleAttachmentSelection([], 'a')).toEqual({ ids: ['a'], reason: 'added' });
    expect(toggleAttachmentSelection(['a', 'b'], 'a')).toEqual({ ids: ['b'], reason: 'removed' });
    const full = ['1', '2', '3', '4', '5'];
    expect(full).toHaveLength(MAX_HOME_ATTACHMENTS);
    expect(toggleAttachmentSelection(full, '6')).toEqual({ ids: full, reason: 'limit' });
    expect(toggleAttachmentSelection(full, '3')).toEqual({
      ids: ['1', '2', '4', '5'],
      reason: 'removed',
    });
  });

  it('honors enter and ctrl+enter send modes across composition and modifiers', () => {
    const base = {
      key: 'Enter',
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
    };
    expect(shouldSendOnComposerKey({ ...base, sendMode: 'enter' })).toBe(true);
    expect(shouldSendOnComposerKey({ ...base, shiftKey: true, sendMode: 'enter' })).toBe(false);
    expect(shouldSendOnComposerKey({ ...base, ctrlKey: true, sendMode: 'enter' })).toBe(false);
    expect(shouldSendOnComposerKey({ ...base, isComposing: true, sendMode: 'enter' })).toBe(false);
    expect(shouldSendOnComposerKey({ ...base, sendMode: 'ctrl_enter' })).toBe(false);
    expect(shouldSendOnComposerKey({ ...base, ctrlKey: true, sendMode: 'ctrl_enter' })).toBe(true);
    expect(shouldSendOnComposerKey({ ...base, metaKey: true, sendMode: 'ctrl_enter' })).toBe(true);
    expect(shouldSendOnComposerKey({ ...base, key: 'a', sendMode: 'enter' })).toBe(false);
  });

  it('trims drafts and rejects questions over the backend limit', () => {
    expect(normalizeHomeDraft('  你好  ')).toEqual({ text: '你好', error: null });
    expect(normalizeHomeDraft('   ')).toEqual({ text: '', error: null });
    const tooLong = normalizeHomeDraft('字'.repeat(4001));
    expect(tooLong.error).toBe('问题不能超过 4000 个字符');
    expect(normalizeHomeDraft('字'.repeat(4000)).error).toBeNull();
  });

  it('builds a round-trippable handoff URL with encoded question and attachments', () => {
    const path = buildChatHandoffPath('session-1', ' 如何配置模型？ ', ['d1', 'd2', 'd1']);
    expect(path.startsWith('/chat/session-1?')).toBe(true);
    const url = new URL(path, 'http://local.test');
    expect(url.searchParams.get('ask')).toBe('如何配置模型？');
    expect(url.searchParams.get('attachments')).toBe('d1,d2');
    expect(buildChatHandoffPath('s 1', 'q', [])).toBe('/chat/s%201?ask=q');
  });
});
