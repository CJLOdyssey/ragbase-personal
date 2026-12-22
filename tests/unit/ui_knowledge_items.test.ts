import { describe, expect, it } from 'vitest';
import {
  apiStatusFilter,
  buildDocumentsQuery,
  formatItemFormat,
  formatItemSize,
  itemDisplayStatus,
  itemFileVisual,
  itemsResultLabel,
  parseItemsPage,
  parseTagInput,
  pickDefaultKnowledgeBase,
  pruneSelection,
  timeFilterSince,
  totalPagesFor,
  validateTagInput,
} from '@/lib/ui/knowledge_items';

describe('global knowledge items helpers', () => {
  it('formats binary sizes and formats like the prototype', () => {
    expect(formatItemSize(6800)).toBe('6.6 KB');
    expect(formatItemSize(18400)).toBe('18.0 KB');
    expect(formatItemSize(48200)).toBe('47.1 KB');
    expect(formatItemSize(2457600)).toBe('2.3 MB');
    expect(formatItemSize(512)).toBe('512 B');
    expect(formatItemSize(-1)).toBe('0 B');
    expect(formatItemFormat('md')).toBe('MD');
    expect(formatItemFormat('jpeg')).toBe('JPG');
    expect(formatItemFormat('docx')).toBe('DOCX');
  });

  it('maps backend status and formats into display status labels', () => {
    expect(
      itemDisplayStatus({ status: 'indexed', chunk_count: 4, format: 'pdf', name: 'a.pdf' }),
    ).toEqual({ label: '已索引', cls: 'indexed' });
    expect(
      itemDisplayStatus({ status: 'pending', chunk_count: 0, format: 'md', name: 'a.md' }),
    ).toEqual({ label: '待索引', cls: 'pending' });
    expect(
      itemDisplayStatus({ status: 'processing', chunk_count: 0, format: 'md', name: 'a.md' }),
    ).toEqual({ label: '处理中', cls: 'pending' });
    expect(
      itemDisplayStatus({ status: 'failed', chunk_count: 0, format: 'md', name: 'a.md' }),
    ).toEqual({ label: '索引失败', cls: 'failed' });
    expect(
      itemDisplayStatus({ status: 'indexed', chunk_count: 0, format: 'png', name: 'a.png' }),
    ).toEqual({ label: '无需索引', cls: 'none' });
  });

  it('maps file icons and badge classes', () => {
    expect(itemFileVisual('md', 'a')).toMatchObject({
      icon: 'file-text',
      iconClass: 'fmt-green',
      fmt: 'MD',
    });
    expect(itemFileVisual('pdf', 'a')).toMatchObject({
      icon: 'file-text',
      iconClass: 'fmt-red',
      fmt: 'PDF',
    });
    expect(itemFileVisual('docx', 'a')).toMatchObject({
      icon: 'file-text',
      iconClass: 'fmt-blue',
      fmt: 'DOCX',
    });
    expect(itemFileVisual('png', 'a')).toMatchObject({
      icon: 'file-image',
      iconClass: 'fmt-purple',
      fmt: 'PNG',
    });
    expect(itemFileVisual('xlsx', 'a')).toMatchObject({ icon: 'file-spreadsheet', fmt: 'XLSX' });
    expect(itemFileVisual('pptx', 'a')).toMatchObject({ icon: 'presentation', fmt: 'PPTX' });
  });

  it('builds time bounds with rolling windows', () => {
    const now = new Date('2026-12-22T04:00:00.000Z');
    expect(timeFilterSince('all', now)).toBeNull();
    expect(timeFilterSince('today', now)?.toISOString()).toBe('2026-12-21T04:00:00.000Z');
    expect(timeFilterSince('7d', now)?.toISOString()).toBe('2026-12-15T04:00:00.000Z');
    expect(timeFilterSince('30d', now)?.toISOString()).toBe('2026-11-22T04:00:00.000Z');
  });

  it('builds server query params and maps status filters', () => {
    const now = new Date('2026-12-22T04:00:00.000Z');
    expect(apiStatusFilter('all')).toBeNull();
    expect(apiStatusFilter('indexed')).toBe('indexed');
    expect(apiStatusFilter('failed')).toBe('failed');
    expect(apiStatusFilter('none')).toBe('none');
    expect(apiStatusFilter('pending')).toBe('pending');
    expect(
      buildDocumentsQuery(
        {
          q: '  手册  ',
          kbId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
          format: 'pdf',
          status: 'none',
          time: '7d',
          page: 2,
        },
        now,
      ),
    ).toEqual({
      page: 2,
      page_size: 20,
      q: '手册',
      kb_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      format: 'pdf',
      status: 'none',
      updated_after: '2026-12-15T04:00:00.000Z',
    });
    expect(
      buildDocumentsQuery(
        { q: '', kbId: 'all', format: 'all', status: 'all', time: 'all', page: 0 },
        now,
      ),
    ).toEqual({
      page: 1,
      page_size: 20,
    });
  });

  it('parses list payloads with summary, pagination and defensive fallbacks', () => {
    const page = parseItemsPage({
      items: [{ id: 'doc-1', name: 'A.md' }, { bad: true }],
      pagination: { page: 2, page_size: 20, total: 21, has_more: true },
      summary: { total: 25, indexed: 20, processing: 3, failed: 2 },
    });
    expect(page.items).toHaveLength(1);
    expect(page.pagination).toEqual({ page: 2, page_size: 20, total: 21, has_more: true });
    expect(page.summary).toEqual({ total: 25, indexed: 20, processing: 3, failed: 2 });
    const fallback = parseItemsPage({});
    expect(fallback.items).toEqual([]);
    expect(fallback.summary).toEqual({ total: 0, indexed: 0, processing: 0, failed: 0 });
    expect(() => parseItemsPage(null)).toThrow();
  });

  it('computes pagination, result labels and default knowledge base safely', () => {
    expect(totalPagesFor(20, 0)).toBe(1);
    expect(totalPagesFor(20, 20)).toBe(1);
    expect(totalPagesFor(20, 21)).toBe(2);
    expect(itemsResultLabel(5, 5)).toBe('共 5 份资料');
    expect(itemsResultLabel(0, 5)).toBe('共 5 份资料');
    expect(pickDefaultKnowledgeBase([])).toBeNull();
    expect(pickDefaultKnowledgeBase([{ id: 'kb-1', name: 'A' }])?.id).toBe('kb-1');
  });

  it('validates tag inputs and prunes cross-page selection', () => {
    expect(parseTagInput('a, b，a\nc')).toEqual(['a', 'b', 'c']);
    expect(validateTagInput('a, b')).toEqual({ ok: true, tags: ['a', 'b'] });
    expect(validateTagInput(Array.from({ length: 21 }, (_, i) => `t${i}`).join(',')).ok).toBe(
      false,
    );
    expect(validateTagInput('x'.repeat(51)).ok).toBe(false);
    expect(pruneSelection(new Set(['a', 'b']), ['b', 'c'])).toEqual(['b']);
  });
});
