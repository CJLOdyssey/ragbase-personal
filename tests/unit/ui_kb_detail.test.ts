import { describe, expect, it } from 'vitest';
import {
  buildSearchRequestBody,
  childCollections,
  chunkLimitFromSettings,
  resolveEmbeddingChunkLimit,
  resolveKbEmbeddingModelItem,
  collectionChain,
  documentStatusMeta,
  effectiveSearchConfig,
  fileIconKind,
  formatDetailDate,
  formatSearchDuration,
  hasActiveDocuments,
  normalizeSearchQuery,
  parseCollections,
  parseDocumentPage,
  parseSearchResponse,
  pushSearchHistory,
  resolveModelNames,
  resultExcerpt,
  searchModeLabel,
  sortDocuments,
  toggleId,
  tokensEstimate,
  uniqueTags,
  validateSearchConfig,
} from '@/lib/ui/kb_detail';
import type {
  CollectionItem,
  DocumentItem,
  KnowledgeBaseDetailItem,
  ModelListItem,
  SearchHistoryEntry,
} from '@/lib/ui/kb_detail';

function doc(overrides: Partial<DocumentItem>): DocumentItem {
  return {
    id: 'doc-1',
    kb_id: 'kb-1',
    collection_id: null,
    name: '资料.pdf',
    doc_type: 'document',
    format: 'pdf',
    mime_type: 'application/pdf',
    size_bytes: 1024,
    source: 'upload',
    source_ref: null,
    tags: [],
    status: 'indexed',
    error_code: null,
    error_message: null,
    chunk_count: 1,
    is_disabled: false,
    created_at: '2026-12-15T02:00:00.000Z',
    updated_at: '2026-12-20T03:30:00.000Z',
    deleted_at: null,
    ...overrides,
  };
}

function model(overrides: Partial<ModelListItem>): ModelListItem {
  return {
    id: 'model-1',
    service_id: 'svc-1',
    name: 'BAAI/bge-m3',
    model_type: 'embedding',
    enabled: true,
    capabilities: {},
    created_at: '2026-12-20T00:00:00.000Z',
    updated_at: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function kb(overrides: Partial<KnowledgeBaseDetailItem>): KnowledgeBaseDetailItem {
  return {
    id: 'kb-1',
    name: '产品手册',
    description: '',
    embedding_model_id: null,
    status: 'active',
    deleted_at: null,
    document_count: 0,
    chunk_count: 0,
    settings: {},
    created_at: '2026-12-17T00:00:00.000Z',
    updated_at: '2026-12-22T00:00:00.000Z',
    ...overrides,
  };
}

describe('search configuration', () => {
  it('uses prototype defaults when settings have no search block', () => {
    expect(effectiveSearchConfig(null)).toEqual({ search_mode: 'hybrid', top_k: 5, threshold: 0 });
    expect(effectiveSearchConfig({})).toEqual({ search_mode: 'hybrid', top_k: 5, threshold: 0 });
  });

  it('keeps valid persisted values and rejects out-of-range persisted fields', () => {
    expect(
      effectiveSearchConfig({ search: { search_mode: 'keyword', top_k: 12, threshold: 0.4 } }),
    ).toEqual({ search_mode: 'keyword', top_k: 12, threshold: 0.4 });
    expect(
      effectiveSearchConfig({ search: { search_mode: 'bogus', top_k: 0, threshold: 1.5 } }),
    ).toEqual({ search_mode: 'hybrid', top_k: 5, threshold: 0 });
    expect(effectiveSearchConfig({ search: { top_k: 2.5, threshold: -0.1 } })).toEqual({
      search_mode: 'hybrid',
      top_k: 5,
      threshold: 0,
    });
  });

  it('validates editable configuration at inclusive bounds and normalizes threshold precision', () => {
    expect(validateSearchConfig({ search_mode: 'hybrid', top_k: 20, threshold: 1 })).toEqual({
      valid: true,
      error: null,
      value: { search_mode: 'hybrid', top_k: 20, threshold: 1 },
    });
    const normalized = validateSearchConfig({ search_mode: 'vector', top_k: 8, threshold: 0.4567 });
    expect(normalized.valid).toBe(true);
    expect(normalized.value.threshold).toBe(0.46);
    expect(validateSearchConfig({ search_mode: 'hybrid', top_k: 0, threshold: 0 }).valid).toBe(
      false,
    );
    expect(validateSearchConfig({ search_mode: 'hybrid', top_k: 21, threshold: 0 }).valid).toBe(
      false,
    );
    expect(validateSearchConfig({ search_mode: 'hybrid', top_k: 2.5, threshold: 0 }).valid).toBe(
      false,
    );
    expect(validateSearchConfig({ search_mode: 'hybrid', top_k: 5, threshold: 1.01 }).valid).toBe(
      false,
    );
    expect(
      validateSearchConfig({ search_mode: 'hybrid', top_k: 5, threshold: Number.NaN }).valid,
    ).toBe(false);
  });

  it('trims query, rejects empty and over-4000 inputs, and builds only documented API fields', () => {
    expect(normalizeSearchQuery('   ')).toMatchObject({ ok: false });
    expect(normalizeSearchQuery(' 支持哪些格式 ')).toEqual({
      ok: true,
      query: '支持哪些格式',
      error: null,
    });
    expect(normalizeSearchQuery('字'.repeat(4001)).ok).toBe(false);
    expect(normalizeSearchQuery('字'.repeat(4000)).ok).toBe(true);
    const body = buildSearchRequestBody(' 支持哪些格式 ', {
      search_mode: 'keyword',
      top_k: 5,
      threshold: 0,
    });
    expect(body).toEqual({
      query: '支持哪些格式',
      top_k: 5,
      threshold: 0,
      search_mode: 'keyword',
    });
    expect(Object.keys(body).sort()).toEqual(['query', 'search_mode', 'threshold', 'top_k']);
  });

  it('maps effective search modes to display labels', () => {
    expect(searchModeLabel('hybrid')).toBe('混合检索');
    expect(searchModeLabel('keyword')).toBe('全文检索');
    expect(searchModeLabel('vector')).toBe('语义检索');
  });
});

describe('API response parsing', () => {
  it('parses a document page and rejects malformed payloads', () => {
    const page = parseDocumentPage({
      items: [doc({ id: 'a' })],
      pagination: { page: 1, page_size: 20, total: 1, has_more: false },
    });
    expect(page.items).toHaveLength(1);
    expect(page.pagination).toEqual({ page: 1, page_size: 20, total: 1, has_more: false });
    expect(() => parseDocumentPage(null)).toThrow('资料列表响应格式不正确');
    expect(() => parseDocumentPage({ items: 'oops' })).toThrow('资料列表响应格式不正确');
  });

  it('parses collections and rejects non-arrays', () => {
    expect(parseCollections([])).toEqual([]);
    expect(() => parseCollections({ items: [] })).toThrow('文件夹列表响应格式不正确');
  });

  it('parses search responses including degraded mode and no-hit payloads', () => {
    const parsed = parseSearchResponse({
      answer_type: 'no_hit',
      search_mode: 'keyword',
      degraded: true,
      top_k: 5,
      threshold: 0,
      hit_count: 0,
      latency_ms: 120,
      citations: [],
    });
    expect(parsed).toEqual({
      answer_type: 'no_hit',
      search_mode: 'keyword',
      degraded: true,
      top_k: 5,
      threshold: 0,
      hit_count: 0,
      latency_ms: 120,
      citations: [],
    });
    expect(() => parseSearchResponse({ citations: null })).toThrow('检索响应格式不正确');
    expect(() => parseSearchResponse(undefined)).toThrow('检索响应格式不正确');
  });
});

describe('document presentation helpers', () => {
  it('maps every real document status to its pill metadata', () => {
    expect(documentStatusMeta('indexed')).toEqual({
      cls: 'ready',
      label: '已就绪',
      expandable: false,
    });
    expect(documentStatusMeta('pending')).toEqual({
      cls: 'waiting',
      label: '排队中',
      expandable: true,
    });
    expect(documentStatusMeta('processing')).toEqual({
      cls: 'running',
      label: '索引向量化',
      expandable: true,
    });
    expect(documentStatusMeta('failed')).toEqual({
      cls: 'error',
      label: '训练异常',
      expandable: true,
    });
  });

  it('classifies file icon kinds from format or file extension', () => {
    expect(fileIconKind('pdf', 'manual.pdf')).toBe('pdf');
    expect(fileIconKind('PDF', 'manual')).toBe('pdf');
    expect(fileIconKind('', 'guide.docx')).toBe('doc');
    expect(fileIconKind('md', 'notes')).toBe('md');
    expect(fileIconKind('xlsx', 'sheet.csv')).toBe('sheet');
    expect(fileIconKind('png', 'cover')).toBe('image');
    expect(fileIconKind('html', 'page')).toBe('web');
    expect(fileIconKind('', 'unknown.bin')).toBe('generic');
  });

  it('formats dates, search durations, token estimates and excerpts deterministically', () => {
    const localIso = new Date(2026, 11, 15, 9, 5).toISOString();
    expect(formatDetailDate(localIso)).toBe('2026-12-15 09:05');
    expect(formatDetailDate('not-a-date')).toBe('—');
    expect(formatSearchDuration(1234)).toBe('1.234s');
    expect(formatSearchDuration(Number.NaN)).toBe('0.000s');
    expect(tokensEstimate('a'.repeat(400))).toBe(448);
    expect(tokensEstimate('short')).toBe(16);
    expect(resultExcerpt('x'.repeat(500))).toHaveLength(280);
  });

  it('detects active import jobs without treating indexed/failed as active', () => {
    expect(hasActiveDocuments([doc({ status: 'indexed' }), doc({ status: 'failed' })])).toBe(false);
    expect(hasActiveDocuments([doc({ status: 'pending' })])).toBe(true);
    expect(hasActiveDocuments([doc({ status: 'processing' })])).toBe(true);
  });
});

describe('filter, tree and selection helpers', () => {
  it('toggles ids without mutating the original list', () => {
    const original = ['a', 'b'];
    expect(toggleId(original, 'c')).toEqual(['a', 'b', 'c']);
    expect(toggleId(original, 'a')).toEqual(['b']);
    expect(original).toEqual(['a', 'b']);
  });

  it('collects unique tags in locale order from all documents', () => {
    const tags = uniqueTags([
      doc({ tags: ['模型', '手册'] }),
      doc({ tags: ['手册', 'API'] }),
      doc({ tags: [] }),
    ]);
    expect(tags).toEqual(expect.arrayContaining(['模型', '手册', 'API']));
    expect(tags).toHaveLength(3);
    expect(tags[tags.indexOf('API')]).toBe('API');
  });

  it('derives child folders and a guarded breadcrumb chain', () => {
    const cols: CollectionItem[] = [
      { id: 'root', kb_id: 'kb', parent_id: null, name: '根', created_at: '', updated_at: '' },
      { id: 'child', kb_id: 'kb', parent_id: 'root', name: '子', created_at: '', updated_at: '' },
      { id: 'leaf', kb_id: 'kb', parent_id: 'child', name: '叶', created_at: '', updated_at: '' },
      {
        id: 'orphan',
        kb_id: 'kb',
        parent_id: 'missing',
        name: '孤儿',
        created_at: '',
        updated_at: '',
      },
    ];
    expect(childCollections(cols, null).map((item) => item.id)).toEqual(['root', 'orphan']);
    expect(childCollections(cols, 'root').map((item) => item.id)).toEqual(['child']);
    expect(collectionChain(cols, 'leaf').map((item) => item.id)).toEqual(['root', 'child', 'leaf']);
    expect(collectionChain(cols, 'orphan').map((item) => item.id)).toEqual(['orphan']);
    expect(collectionChain(cols, null)).toEqual([]);
    const cyclic: CollectionItem[] = [
      { id: 'a', kb_id: 'kb', parent_id: 'b', name: 'A', created_at: '', updated_at: '' },
      { id: 'b', kb_id: 'kb', parent_id: 'a', name: 'B', created_at: '', updated_at: '' },
    ];
    expect(collectionChain(cyclic, 'a').map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('sorts by name or updated time in both directions with id tie-break matching server order', () => {
    const items = [
      doc({ id: 'b', name: '乙', updated_at: '2026-12-19T00:00:00.000Z' }),
      doc({ id: 'a', name: '甲', updated_at: '2026-12-20T00:00:00.000Z' }),
      doc({ id: 'c', name: '丙', updated_at: '2026-12-20T00:00:00.000Z' }),
    ];
    expect(sortDocuments(items, 'time', 'desc').map((item) => item.id)).toEqual(['c', 'a', 'b']);
    expect(sortDocuments(items, 'time', 'asc').map((item) => item.id)).toEqual(['b', 'a', 'c']);
    const byName = sortDocuments(items, 'name', 'asc');
    expect(byName.map((item) => item.name)).toEqual(['丙', '甲', '乙']);
    expect(items.map((item) => item.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('model names, history and settings', () => {
  it('resolves embedding, text and image names using KB, global binding, then empty fallback', () => {
    const models = [
      model({ id: 'embed-kb', name: 'KB-Embed' }),
      model({ id: 'embed-global', name: 'Global-Embed' }),
      model({ id: 'chat', name: 'Qwen', model_type: 'chat' }),
    ];
    expect(
      resolveModelNames(kb({ embedding_model_id: 'embed-kb' }), models, {
        chat: 'chat',
        embedding: 'embed-global',
      }),
    ).toEqual({ embedding: 'KB-Embed', text: 'Qwen', image: '' });
    expect(
      resolveModelNames(kb({ embedding_model_id: 'missing' }), models, {
        chat: null,
        embedding: 'embed-global',
      }),
    ).toEqual({ embedding: 'Global-Embed', text: '', image: '' });
    expect(resolveModelNames(kb({}), models, { chat: null, embedding: null })).toEqual({
      embedding: '',
      text: '',
      image: '',
    });
  });

  it('prepends history, deduplicates by id and caps at eight entries', () => {
    const entry = (id: string): SearchHistoryEntry => ({
      id,
      query: `q-${id}`,
      at: '2026-12-23T00:00:00.000Z',
      duration: '0.100s',
      response: {
        answer_type: 'no_hit',
        search_mode: 'keyword',
        degraded: true,
        top_k: 5,
        threshold: 0,
        hit_count: 0,
        latency_ms: 100,
        citations: [],
      },
    });
    let history: SearchHistoryEntry[] = [];
    for (let index = 0; index < 10; index += 1) {
      history = pushSearchHistory(history, entry(String(index)));
    }
    expect(history).toHaveLength(8);
    expect(history[0]?.id).toBe('9');
    expect(history[7]?.id).toBe('2');
    const replaced = pushSearchHistory(history, entry('5'));
    expect(replaced).toHaveLength(8);
    expect(replaced[0]?.id).toBe('5');
    expect(replaced.filter((item) => item.id === '5')).toHaveLength(1);
  });

  it('reads chunk limits from embedding model capabilities (F24) with 8000 fallback', () => {
    expect(resolveEmbeddingChunkLimit(null)).toBe(8000);
    expect(resolveEmbeddingChunkLimit(model({ capabilities: { max_tokens: 4096 } }))).toBe(4096);
    expect(resolveEmbeddingChunkLimit(model({ capabilities: { maxTokens: 16384 } }))).toBe(16384);
    expect(resolveEmbeddingChunkLimit(model({ capabilities: { max_tokens: 0 } }))).toBe(8000);
    expect(resolveEmbeddingChunkLimit(model({ capabilities: { max_tokens: '4096' } }))).toBe(8000);
    // 旧 settings.chunk_limit 不再参与；传入模型时忽略历史 settings 字段。
    expect(
      chunkLimitFromSettings(
        { chunk_limit: 4000 },
        model({ capabilities: { context_window: 2048 } }),
      ),
    ).toBe(2048);
  });

  it('resolves the KB embedding model item: KB pin first, then global binding', () => {
    const models = [
      model({ id: 'embed-kb', name: 'KB-Embed' }),
      model({ id: 'embed-global', name: 'Global-Embed' }),
    ];
    expect(
      resolveKbEmbeddingModelItem(kb({ embedding_model_id: 'embed-kb' }), models, {
        chat: null,
        embedding: 'embed-global',
      })?.id,
    ).toBe('embed-kb');
    expect(
      resolveKbEmbeddingModelItem(kb({ embedding_model_id: null }), models, {
        chat: null,
        embedding: 'embed-global',
      })?.id,
    ).toBe('embed-global');
    expect(
      resolveKbEmbeddingModelItem(kb({ embedding_model_id: null }), models, {
        chat: null,
        embedding: null,
      }),
    ).toBeNull();
  });
});
