import { describe, expect, it } from 'vitest';
import {
  type KnowledgeBaseListItem,
  canConfirmKnowledgeBaseDelete,
  formatKnowledgeBaseRelativeTime,
  parseKnowledgeBasePage,
  pruneKnowledgeBaseSelection,
  sortKnowledgeBases,
  toggleKnowledgeBaseSelection,
  validateKnowledgeBaseForm,
} from '@/lib/ui/kb_list';

function kb(
  overrides: Partial<KnowledgeBaseListItem> & { id: string; name: string },
): KnowledgeBaseListItem {
  return {
    description: '',
    avatar: null,
    embedding_model_id: null,
    status: 'active',
    deleted_at: null,
    document_count: 0,
    chunk_count: 0,
    settings: {},
    created_at: '2026-12-17T00:00:00.000Z',
    updated_at: '2026-12-21T00:00:00.000Z',
    ...overrides,
  };
}

const NOW = new Date('2026-12-22T12:00:00+08:00').getTime();

describe('knowledge base list helpers', () => {
  it('formats relative times across minute/hour/day/week/month/year boundaries', () => {
    expect(formatKnowledgeBaseRelativeTime('invalid', NOW)).toBe('—');
    expect(formatKnowledgeBaseRelativeTime(new Date(NOW - 30_000).toISOString(), NOW)).toBe('刚刚');
    expect(formatKnowledgeBaseRelativeTime(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe(
      '5 分钟前',
    );
    expect(formatKnowledgeBaseRelativeTime('2026-12-22T00:59:59.000Z', NOW)).toBe('3 小时前');
    expect(formatKnowledgeBaseRelativeTime('2026-12-21T05:59:59.000Z', NOW)).toBe('22 小时前');
    expect(formatKnowledgeBaseRelativeTime(new Date(NOW - 36 * 3_600_000).toISOString(), NOW)).toBe(
      '昨天',
    );
    expect(formatKnowledgeBaseRelativeTime('2026-12-17T03:59:59.000Z', NOW)).toBe('5 天前');
    expect(
      formatKnowledgeBaseRelativeTime(new Date(NOW - 15 * 86_400_000).toISOString(), NOW),
    ).toBe('2 周前');
    expect(
      formatKnowledgeBaseRelativeTime(new Date(NOW - 75 * 86_400_000).toISOString(), NOW),
    ).toBe('2 个月前');
    expect(
      formatKnowledgeBaseRelativeTime(new Date(NOW - 400 * 86_400_000).toISOString(), NOW),
    ).toBe('1 年前');
    expect(formatKnowledgeBaseRelativeTime(new Date(NOW + 60_000).toISOString(), NOW)).toBe('刚刚');
  });

  it('sorts copies by update time, create time and Chinese name without mutating input', () => {
    const items = [
      kb({
        id: 'b',
        name: '客服问答库',
        created_at: '2026-12-17T00:00:00.000Z',
        updated_at: '2026-12-21T06:00:00.000Z',
      }),
      kb({
        id: 'a',
        name: '产品手册',
        created_at: '2026-12-18T00:00:00.000Z',
        updated_at: '2026-12-22T01:00:00.000Z',
      }),
      kb({
        id: 'c',
        name: '研发规范库',
        created_at: '2026-12-16T00:00:00.000Z',
        updated_at: '2026-12-17T04:00:00.000Z',
      }),
    ];
    const snapshot = items.map((item) => item.id);
    expect(sortKnowledgeBases(items, 'updated_desc').map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(sortKnowledgeBases(items, 'created_desc').map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(sortKnowledgeBases(items, 'created_asc').map((item) => item.id)).toEqual([
      'c',
      'b',
      'a',
    ]);
    expect(sortKnowledgeBases(items, 'name_asc').map((item) => item.name)).toEqual([
      '产品手册',
      '客服问答库',
      '研发规范库',
    ]);
    expect(sortKnowledgeBases(items, 'name_desc').map((item) => item.name)).toEqual([
      '研发规范库',
      '客服问答库',
      '产品手册',
    ]);
    expect(items.map((item) => item.id)).toEqual(snapshot);
  });

  it('trims form values and validates name/description limits before request', () => {
    expect(validateKnowledgeBaseForm({ name: '  产品手册  ', description: '  简介  ' })).toEqual({
      valid: true,
      name: '产品手册',
      description: '简介',
      errors: {},
    });
    expect(validateKnowledgeBaseForm({ name: '   ', description: '' }).errors.name).toBe(
      '请输入知识库名称',
    );
    expect(validateKnowledgeBaseForm({ name: 'x'.repeat(81), description: '' }).errors.name).toBe(
      '名称不能超过 80 个字符',
    );
    expect(
      validateKnowledgeBaseForm({ name: 'ok', description: 'x'.repeat(501) }).errors.description,
    ).toBe('介绍不能超过 500 个字符');
    expect(
      validateKnowledgeBaseForm({ name: 'x'.repeat(80), description: 'x'.repeat(500) }).valid,
    ).toBe(true);
  });

  it('toggles selection without duplicates and prunes ids hidden by search or delete', () => {
    expect(toggleKnowledgeBaseSelection([], 'a')).toEqual(['a']);
    expect(toggleKnowledgeBaseSelection(['a', 'b'], 'b')).toEqual(['a']);
    expect(pruneKnowledgeBaseSelection(['a', 'b', 'c'], ['b', 'c', 'd'])).toEqual(['b', 'c']);
    expect(pruneKnowledgeBaseSelection([], ['a'])).toEqual([]);
  });

  it('requires the exact trimmed knowledge-base name for delete confirmation', () => {
    expect(canConfirmKnowledgeBaseDelete(' 产品手册 ', '产品手册')).toBe(true);
    expect(canConfirmKnowledgeBaseDelete('产品', '产品手册')).toBe(false);
    expect(canConfirmKnowledgeBaseDelete('产品手册', '产品手册 ')).toBe(true);
    expect(canConfirmKnowledgeBaseDelete('', '')).toBe(false);
  });

  it('parses list responses defensively and rejects malformed payloads', () => {
    const parsed = parseKnowledgeBasePage({
      items: [kb({ id: 'a', name: '产品手册' })],
      pagination: { page: 1, page_size: 100, total: 3, has_more: false },
    });
    expect(parsed.items).toHaveLength(1);
    expect(parsed.pagination.total).toBe(3);
    expect(() => parseKnowledgeBasePage(null)).toThrow('知识库列表响应格式不正确');
    expect(() => parseKnowledgeBasePage({ items: 'not-array' })).toThrow(
      '知识库列表响应格式不正确',
    );
  });
});
