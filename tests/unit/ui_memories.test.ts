import { describe, expect, it } from 'vitest';
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_QUICK_TEMPLATES,
  countMemoryCharacters,
  formatMemoryRelativeTime,
  memoryMasterDescription,
  memoryMasterToast,
  memorySummaryText,
  parseMemoryItem,
  parseMemoryList,
  parseMemoryMasterEnabled,
  removeMemoryItems,
  replaceMemoryItem,
  sortMemories,
  upsertMemoryItem,
  validateMemoryContent,
} from '@/lib/ui/memories';

const NOW_MS = Date.parse('2026-12-22T12:00:00+08:00');

function memory(
  id: string,
  content: string,
  enabled: boolean,
  createdAt: string,
  updatedAt = createdAt,
) {
  return {
    id,
    content,
    enabled,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

describe('memory payload parsing', () => {
  it('parses valid memory rows and drops malformed entries without inventing data', () => {
    const parsed = parseMemoryList([
      memory('mem_old', '较早更新', true, '2026-12-20T02:15:00.000Z'),
      { id: 'bad_missing_time', content: '缺时间', enabled: true },
      {
        id: 'bad_enabled',
        content: '坏布尔值',
        enabled: 'yes',
        created_at: '2026-12-20T02:15:00.000Z',
        updated_at: '2026-12-20T02:15:00.000Z',
      },
      memory('mem_new', '较新更新', false, '2026-12-21T01:30:00.000Z'),
    ]);
    expect(parsed.map((item) => item.id)).toEqual(['mem_new', 'mem_old']);
    expect(parsed[0]?.enabled).toBe(false);
    expect(parseMemoryItem(null)).toBeNull();
    expect(
      parseMemoryItem({
        id: 'x',
        content: 'y',
        enabled: true,
        created_at: 'not-date',
        updated_at: 'not-date',
      }),
    ).toBeNull();
  });

  it('treats missing master-switch payload as enabled and preserves explicit false', () => {
    expect(parseMemoryMasterEnabled(undefined)).toBe(true);
    expect(parseMemoryMasterEnabled({ enabled: true })).toBe(true);
    expect(parseMemoryMasterEnabled({ enabled: false })).toBe(false);
  });
});

describe('memory list transformations', () => {
  it('sorts by updated_at descending and id descending on ties without mutating input', () => {
    const input = [
      memory('mem_b', 'B', true, '2026-12-20T02:15:00.000Z'),
      memory('mem_c', 'C', true, '2026-12-21T01:30:00.000Z'),
      memory('mem_a', 'A', true, '2026-12-20T02:15:00.000Z'),
    ];
    const sorted = sortMemories(input);
    expect(sorted.map((item) => item.id)).toEqual(['mem_c', 'mem_b', 'mem_a']);
    expect(input.map((item) => item.id)).toEqual(['mem_b', 'mem_c', 'mem_a']);
  });

  it('replaces, upserts and removes memories while preserving canonical order', () => {
    const first = memory('mem_1', '第一条', true, '2026-12-20T02:15:00.000Z');
    const second = memory('mem_2', '第二条', true, '2026-12-21T01:30:00.000Z');
    const updatedFirst = memory(
      'mem_1',
      '第一条已编辑',
      false,
      first.created_at,
      '2026-12-22T03:00:00.000Z',
    );
    const replaced = replaceMemoryItem([second, first], updatedFirst);
    expect(replaced.map((item) => item.id)).toEqual(['mem_1', 'mem_2']);
    expect(replaced[0]?.content).toBe('第一条已编辑');

    const created = memory('mem_3', '第三条', true, '2026-12-22T03:05:00.000Z');
    const inserted = upsertMemoryItem(replaced, created);
    expect(inserted.map((item) => item.id)).toEqual(['mem_3', 'mem_1', 'mem_2']);
    expect(upsertMemoryItem(inserted, { ...created, content: '第三条更新' })).toHaveLength(3);

    expect(removeMemoryItems(inserted, new Set(['mem_1', 'mem_3'])).map((item) => item.id)).toEqual(
      ['mem_2'],
    );
  });
});

describe('memory content validation', () => {
  it('trims content and distinguishes empty add and edit messages', () => {
    expect(validateMemoryContent('  回答先给结论  ', 'add')).toEqual({
      ok: true,
      content: '回答先给结论',
    });
    expect(validateMemoryContent('   ', 'add')).toEqual({
      ok: false,
      code: 'empty',
      message: '请输入要记住的内容',
    });
    expect(validateMemoryContent('', 'edit')).toEqual({
      ok: false,
      code: 'empty',
      message: '内容不能为空',
    });
  });

  it('accepts 500 Unicode code points and rejects one more with the API limit message', () => {
    const max = '😀'.repeat(MEMORY_CONTENT_MAX_LENGTH);
    expect(countMemoryCharacters(max)).toBe(500);
    expect(validateMemoryContent(max, 'add')).toEqual({ ok: true, content: max });
    expect(validateMemoryContent(`${max}😀`, 'edit')).toEqual({
      ok: false,
      code: 'too_long',
      message: '单条长期记忆不能超过 500 个字符',
    });
  });

  it('exposes quick-fill recommendations with their prototype wording', () => {
    expect(MEMORY_QUICK_TEMPLATES.map((item) => item.label)).toEqual([
      '背景信息',
      '回答偏好',
      '引用要求',
    ]);
    expect(MEMORY_QUICK_TEMPLATES[0]?.value).toBe('我是产品经理，负责 B 端产品');
    expect(MEMORY_QUICK_TEMPLATES[2]?.value).toBe('引用资料时标注来源');
  });
});

describe('memory relative time and summary copy', () => {
  it('matches prototype relative-time boundaries for the fixed visual clock', () => {
    expect(formatMemoryRelativeTime('2026-12-20T02:15:00.000Z', NOW_MS)).toBe('2 天前');
    expect(formatMemoryRelativeTime('2026-12-21T01:30:00.000Z', NOW_MS)).toBe('昨天');
    expect(formatMemoryRelativeTime('2026-12-22T03:55:00.000Z', NOW_MS)).toBe('5 分钟前');
    expect(formatMemoryRelativeTime('2026-12-22T00:00:00.000Z', NOW_MS)).toBe('4 小时前');
    expect(formatMemoryRelativeTime('2026-12-22T04:01:00.000Z', NOW_MS)).toBe('刚刚');
    expect(formatMemoryRelativeTime('2026-12-01T12:00:00.000Z', NOW_MS)).toBe('2 周前');
    expect(formatMemoryRelativeTime('2026-09-01T12:00:00.000Z', NOW_MS)).toBe('3 个月前');
    expect(formatMemoryRelativeTime('2024-12-01T12:00:00.000Z', NOW_MS)).toBe('2 年前');
    expect(formatMemoryRelativeTime('invalid', NOW_MS)).toBe('—');
  });

  it('computes master-switch pill, description and toast wording', () => {
    const items = [
      memory('mem_1', '已启用', true, '2026-12-20T02:15:00.000Z'),
      memory('mem_2', '已停用', false, '2026-12-21T01:30:00.000Z'),
    ];
    expect(memorySummaryText(items, true)).toBe('已启用 1 / 共 2 条');
    expect(memorySummaryText(items, false)).toBe('已暂停 · 共 2 条');
    expect(memorySummaryText([], false)).toBe('已暂停 · 共 0 条');
    expect(memoryMasterDescription(true)).toContain('已启用的记忆会作为背景附加');
    expect(memoryMasterDescription(false)).toContain('新对话不会附加任何记忆');
    expect(memoryMasterToast(false)).toBe('已在对话中暂停参考记忆');
    expect(memoryMasterToast(true)).toBe('已开启在对话中参考记忆');
  });
});
