import { describe, expect, it } from 'vitest';
import { chunkListMaxPage, parseChunkListPage } from '@/lib/ui/chunk_paging';
import { MAX_CHUNK_LIST_SIZE } from '@/lib/shared/chunk_limits';

function chunk(id: string, chunkIndex: number, text: string) {
  return {
    id,
    document_id: '00000000-0000-4000-8000-000000000501',
    chunk_index: chunkIndex,
    text,
    enabled: true,
    tags: [],
    metadata: {},
    index_status: 'indexed',
  };
}

describe('chunk list paging helpers', () => {
  it('parses top-level total and truncated flags alongside the page payload', () => {
    const parsed = parseChunkListPage({
      items: [chunk('c1', 0, '第一组')],
      indexes: [],
      index_total: 3,
      total: 2005,
      truncated: true,
      pagination: { page: 1, page_size: 20, total: 2005, has_more: true },
    });
    expect(parsed.total).toBe(2005);
    expect(parsed.truncated).toBe(true);
    expect(parsed.items).toHaveLength(1);
    expect(parsed.indexTotal).toBe(3);
    expect(parsed.pagination).toEqual({ page: 1, page_size: 20, total: 2005, has_more: true });
  });

  it('falls back to pagination total and false when truncation fields are absent', () => {
    const parsed = parseChunkListPage({
      items: [chunk('c1', 0, '第一组')],
      indexes: [],
      pagination: { page: 2, page_size: 20, total: 42, has_more: true },
    });
    expect(parsed.total).toBe(42);
    expect(parsed.truncated).toBe(false);
    expect(parsed.indexTotal).toBeNull();
  });

  it('computes max page within the 2000-chunk visible window', () => {
    expect(MAX_CHUNK_LIST_SIZE).toBe(2000);
    expect(chunkListMaxPage(0, 20)).toBe(1);
    expect(chunkListMaxPage(1, 20)).toBe(1);
    expect(chunkListMaxPage(20, 20)).toBe(1);
    expect(chunkListMaxPage(21, 20)).toBe(2);
    expect(chunkListMaxPage(2000, 20)).toBe(100);
    expect(chunkListMaxPage(2005, 20)).toBe(100);
    expect(chunkListMaxPage(2005, 100)).toBe(20);
    expect(chunkListMaxPage(25, 0)).toBe(1);
    expect(chunkListMaxPage(25, Number.NaN)).toBe(1);
    expect(chunkListMaxPage(-5, 20)).toBe(1);
  });
});
