import { describe, expect, it } from 'vitest';
import {
  buildFolderTree,
  buildKnowledgeBaseModelPatch,
  buildSearchRequestBody,
  childCollections,
  documentChunkCount,
  documentProcessingModeLabel,
  documentRawTextLength,
  itemDetailMetaFields,
  kbHasTrainingDocuments,
  resolveEmbeddingChunkLimit,
  resolveKbEmbeddingModelItem,
  collectionChain,
  DEFAULT_SEARCH_CONFIG,
  documentStatusMeta,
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
  searchConfigFromRetrievalSettings,
  sortDocuments,
  toggleId,
  tokensEstimate,
  uniqueTags,
  validateSearchConfig,
  documentServerSort,
  parseRetrievalLogPage,
  retrievalLogToHistoryEntry,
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
    parse_config: { training_type: 'chunk' },
    raw_text_length: 0,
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
    training_document_count: 0,
    settings: {},
    created_at: '2026-12-17T00:00:00.000Z',
    updated_at: '2026-12-22T00:00:00.000Z',
    ...overrides,
  };
}

describe('search configuration', () => {
  const base = { ...DEFAULT_SEARCH_CONFIG };

  it('uses app-level retrieval defaults when no retrieval settings payload is available', () => {
    expect(searchConfigFromRetrievalSettings(null)).toEqual(base);
    expect(searchConfigFromRetrievalSettings({})).toEqual(base);
    expect(searchConfigFromRetrievalSettings({ searchMode: 'bogus', similarity: null })).toEqual(
      base,
    );
    expect(base).toMatchObject({
      search_mode: 'mixed',
      limit: 5,
      similarity: 0.35,
      quote_max: 5000,
      using_rerank: false,
      embedding_weight: 0.65,
      using_query_optimize: true,
      rerank_candidate_num: 20,
      rerank_weight: 1,
    });
  });

  it('maps application retrieval settings DTO fields into the in-memory test form', () => {
    expect(
      searchConfigFromRetrievalSettings({
        searchMode: 'local',
        embeddingWeight: 0.7,
        usingReRank: true,
        rerankModelId: '11111111-1111-4111-8111-111111111111',
        rerankWeight: 0.8,
        rerankCandidateNum: 30,
        similarity: 0.4,
        limit: 3000,
        usingExtensionQuery: false,
        extensionModelId: '22222222-2222-4222-8222-222222222222',
        extensionBg: 'Python 问答',
      }),
    ).toEqual({
      search_mode: 'local',
      limit: 5,
      similarity: 0.4,
      quote_max: 3000,
      using_rerank: true,
      embedding_weight: 0.7,
      using_query_optimize: false,
      rerank_model: '11111111-1111-4111-8111-111111111111',
      rerank_candidate_num: 30,
      rerank_weight: 0.8,
      query_optimize_model: '22222222-2222-4222-8222-222222222222',
      query_optimize_bg: 'Python 问答',
    });
    expect(
      searchConfigFromRetrievalSettings({
        searchMode: 'embedding',
        embeddingWeight: 0.95,
        limit: 50,
        rerankCandidateNum: 500,
        rerankWeight: 0,
      }),
    ).toMatchObject({
      search_mode: 'embedding',
      quote_max: 100,
      embedding_weight: 0.9,
      rerank_candidate_num: 100,
      rerank_weight: 0.1,
      rerank_model: '',
      query_optimize_model: '',
    });
  });

  it('validates editable configuration at inclusive bounds without requiring explicit models', () => {
    const full = {
      ...base,
      search_mode: 'mixed' as const,
      limit: 20,
      similarity: 1,
      quote_max: 20000,
      embedding_weight: 0.9,
      rerank_candidate_num: 100,
      rerank_weight: 1,
    };
    expect(validateSearchConfig(full)).toEqual({ valid: true, error: null, value: full });
    const normalized = validateSearchConfig({
      ...base,
      similarity: 0.4567,
      embedding_weight: 0.555,
    });
    expect(normalized.valid).toBe(true);
    expect(normalized.value.similarity).toBe(0.46);
    expect(normalized.value.embedding_weight).toBe(0.56);
    expect(validateSearchConfig({ ...base, limit: 0 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, limit: 21 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, limit: 2.5 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, similarity: 1.01 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, quote_max: 50 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, embedding_weight: 0.05 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, rerank_candidate_num: 5 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, rerank_weight: 0 }).valid).toBe(false);
    expect(validateSearchConfig({ ...base, using_rerank: true }).valid).toBe(true);
    expect(validateSearchConfig({ ...base, using_query_optimize: true }).valid).toBe(true);
    expect(
      validateSearchConfig({ ...base, using_rerank: true, rerank_model: 'bge-reranker' }).valid,
    ).toBe(true);
  });

  it('trims query, rejects empty and over-4000 inputs, and sends 11 form fields with the request', () => {
    expect(normalizeSearchQuery('   ')).toMatchObject({ ok: false });
    expect(normalizeSearchQuery(' 支持哪些格式 ')).toEqual({
      ok: true,
      query: '支持哪些格式',
      error: null,
    });
    expect(normalizeSearchQuery('字'.repeat(4001)).ok).toBe(false);
    expect(normalizeSearchQuery('字'.repeat(4000)).ok).toBe(true);
    const config = {
      ...base,
      search_mode: 'local' as const,
      quote_max: 3200,
      using_rerank: true,
      rerank_model: '11111111-1111-4111-8111-111111111111',
      using_query_optimize: true,
      query_optimize_model: '22222222-2222-4222-8222-222222222222',
      query_optimize_bg: '  Python 问答  ',
    };
    expect(buildSearchRequestBody(' 支持哪些格式 ', config)).toEqual({
      query: '支持哪些格式',
      searchMode: 'local',
      embeddingWeight: 0.65,
      usingReRank: true,
      rerankModelId: '11111111-1111-4111-8111-111111111111',
      rerankWeight: 1,
      rerankCandidateNum: 20,
      similarity: 0.35,
      limit: 3200,
      usingExtensionQuery: true,
      extensionModelId: '22222222-2222-4222-8222-222222222222',
      extensionBg: '  Python 问答  ',
    });
    expect(
      buildSearchRequestBody('q', { ...base, rerank_model: '', query_optimize_model: '' }),
    ).toMatchObject({ rerankModelId: null, extensionModelId: null });
    expect(Object.keys(buildSearchRequestBody('q', base))).toHaveLength(12);
  });

  it('maps document sort keys onto server sort values', () => {
    expect(documentServerSort('time', 'desc')).toBe('updated_desc');
    expect(documentServerSort('time', 'asc')).toBe('updated_asc');
    expect(documentServerSort('name', 'asc')).toBe('name_asc');
    expect(documentServerSort('name', 'desc')).toBe('name_desc');
  });

  it('parses retrieval log pages into persisted search history entries', () => {
    const page = parseRetrievalLogPage({
      items: [
        {
          id: 'log-1',
          query: '支持哪些格式',
          rewritten_query: '知识库支持哪些文档格式',
          kb_ids: ['kb-1'],
          search_mode: 'hybrid',
          top_k: 5,
          threshold: 0.35,
          hit_count: 1,
          min_score: 0.8,
          max_score: 0.9,
          latency_ms: 120,
          rerank_enabled: true,
          sources: [
            {
              kb_id: 'kb-1',
              document_id: 'doc-1',
              chunk_id: 'chunk-1',
              document_name: '产品使用手册.pdf',
              chunk_index: 0,
              similarity: 0.8,
              metadata: {},
              document_deleted: false,
            },
          ],
          created_at: '2026-12-29T02:00:00.000Z',
        },
      ],
      pagination: { page: 2, page_size: 8, total: 9, has_more: false },
    });
    expect(page.pagination).toEqual({ page: 2, page_size: 8, total: 9, has_more: false });
    const entry = retrievalLogToHistoryEntry(page.items[0]!);
    expect(entry.id).toBe('log-1');
    expect(entry.query).toBe('支持哪些格式');
    expect(entry.duration).toBe('0.120s');
    expect(entry.response.search_mode).toBe('hybrid');
    expect(entry.response.rerank_applied).toBe(true);
    expect(entry.response.query_optimized).toBe(true);
    expect(entry.response.citations[0]).toMatchObject({
      chunk_id: 'chunk-1',
      document_id: 'doc-1',
      text: '',
    });
  });

  it('maps API retrieval modes to display labels', () => {
    expect(searchModeLabel('hybrid')).toBe('混合检索');
    expect(searchModeLabel('keyword')).toBe('全文检索');
    expect(searchModeLabel('vector')).toBe('语义检索');
  });
});

describe('knowledge-base model and folder helpers', () => {
  it('builds folder tree in preorder and excludes the moved folder subtree', () => {
    const cols: CollectionItem[] = [
      { id: 'a', kb_id: 'kb', parent_id: null, name: 'A', created_at: '', updated_at: '' },
      { id: 'a1', kb_id: 'kb', parent_id: 'a', name: 'A1', created_at: '', updated_at: '' },
      { id: 'a1x', kb_id: 'kb', parent_id: 'a1', name: 'A1X', created_at: '', updated_at: '' },
      { id: 'b', kb_id: 'kb', parent_id: null, name: 'B', created_at: '', updated_at: '' },
    ];
    expect(buildFolderTree(cols)).toEqual([
      { id: 'a', name: 'A', depth: 0 },
      { id: 'a1', name: 'A1', depth: 1 },
      { id: 'a1x', name: 'A1X', depth: 2 },
      { id: 'b', name: 'B', depth: 0 },
    ]);
    expect(buildFolderTree(cols, 'a').map((item) => item.id)).toEqual(['b']);
    expect(buildFolderTree(cols, 'a1x').map((item) => item.id)).toEqual(['a', 'a1', 'b']);
  });

  it('builds KB model patches: embedding is required, text/image keys are removed when empty', () => {
    expect(buildKnowledgeBaseModelPatch('embedding', 'm-1', {})).toEqual({
      embedding_model_id: 'm-1',
    });
    expect(() => buildKnowledgeBaseModelPatch('embedding', '', {})).toThrow('请选择索引模型');
    expect(
      buildKnowledgeBaseModelPatch('text', 'chat-1', {
        dataset_image_model_id: 'img-1',
        search: { searchMode: 'local' },
      }),
    ).toEqual({
      settings: { dataset_image_model_id: 'img-1', dataset_text_model_id: 'chat-1' },
    });
    expect(
      buildKnowledgeBaseModelPatch('image', '', {
        dataset_text_model_id: 'chat-1',
        dataset_image_model_id: 'img-1',
      }),
    ).toEqual({ settings: { dataset_text_model_id: 'chat-1' } });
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
      rerank_applied: false,
      query_optimized: false,
      rewritten_query: null,
    });
    const withFlags = parseSearchResponse({
      answer_type: 'rag',
      search_mode: 'hybrid',
      degraded: false,
      top_k: 5,
      threshold: 0.35,
      hit_count: 1,
      latency_ms: 80,
      citations: [],
      rerank_applied: true,
      query_optimized: true,
      rewritten_query: '补全后的问题',
      limit: 3200,
    });
    expect(withFlags.limit).toBe(3200);
    expect(withFlags.rerank_applied).toBe(true);
    expect(withFlags.query_optimized).toBe(true);
    expect(withFlags.rewritten_query).toBe('补全后的问题');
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

  it('derives processing mode from parse_config.training_type rather than legacy processing_mode', () => {
    expect(documentProcessingModeLabel(doc({ parse_config: { training_type: 'chunk' } }))).toBe(
      '分块存储',
    );
    expect(documentProcessingModeLabel(doc({ parse_config: { training_type: 'qa' } }))).toBe(
      '问答对提取',
    );
    expect(
      documentProcessingModeLabel(
        doc({ parse_config: { processing_mode: 'qa', training_type: 'chunk' } }),
      ),
    ).toBe('分块存储');
    expect(documentProcessingModeLabel(doc({ parse_config: { processing_mode: 'qa' } }))).toBe(
      '分块存储',
    );
    expect(documentProcessingModeLabel(doc({ parse_config: null }))).toBe('分块存储');
  });

  it('uses raw_text_length and chunk_count for item detail metadata instead of loaded chunks', () => {
    const qa = doc({
      id: 'doc-qa',
      name: '客服问答资料.md',
      chunk_count: 3,
      raw_text_length: 1280,
      raw_text: '只有少量预览正文',
      parse_config: { training_type: 'qa' },
    });
    expect(documentRawTextLength(qa)).toBe(1280);
    expect(documentChunkCount(qa)).toBe(3);
    expect(itemDetailMetaFields(qa)).toEqual(
      expect.arrayContaining([
        ['原文长度', '1280'],
        ['分块数', '3'],
        ['处理模式', '问答对提取'],
      ]),
    );
    const noRaw = doc({ raw_text_length: 0, raw_text: 'legacy', chunk_count: 2 });
    const fields = itemDetailMetaFields(noRaw);
    expect(fields.some(([label]) => label === '原文长度')).toBe(false);
    expect(fields).toEqual(
      expect.arrayContaining([
        ['分块数', '2'],
        ['处理模式', '分块存储'],
      ]),
    );
  });

  it('guards KB training state with server count even when the current page has no pending docs', () => {
    const pageDocs = [doc({ status: 'indexed' })];
    expect(kbHasTrainingDocuments(kb({ training_document_count: 1 }), pageDocs)).toBe(true);
    expect(kbHasTrainingDocuments(kb({ training_document_count: 0 }), pageDocs)).toBe(false);
    expect(
      kbHasTrainingDocuments(kb({ training_document_count: 0 }), [doc({ status: 'processing' })]),
    ).toBe(true);
    expect(kbHasTrainingDocuments(null, pageDocs)).toBe(false);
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
  it('resolves model names strictly from KB fields and shows 自动选择 for empty text model', () => {
    const models = [
      model({ id: 'embed-kb', name: 'KB-Embed' }),
      model({ id: 'chat', name: 'Qwen', model_type: 'chat' }),
      model({ id: 'img', name: 'Vision', model_type: 'image' }),
    ];
    expect(
      resolveModelNames(
        kb({
          embedding_model_id: 'embed-kb',
          settings: {
            dataset_text_model_id: 'chat',
            dataset_image_model_id: 'img',
          },
        }),
        models,
      ),
    ).toEqual({ embedding: 'KB-Embed', text: 'Qwen', image: 'Vision' });
    expect(resolveModelNames(kb({ embedding_model_id: 'missing' }), models)).toEqual({
      embedding: '',
      text: '自动选择',
      image: '',
    });
    expect(resolveModelNames(kb({}), models)).toEqual({
      embedding: '',
      text: '自动选择',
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
    expect(resolveEmbeddingChunkLimit(model({ capabilities: { context_window: 2048 } }))).toBe(
      2048,
    );
  });

  it('resolves the KB embedding model item strictly from embedding_model_id without global fallback', () => {
    const models = [
      model({ id: 'embed-kb', name: 'KB-Embed' }),
      model({ id: 'embed-global', name: 'Global-Embed' }),
    ];
    expect(resolveKbEmbeddingModelItem(kb({ embedding_model_id: 'embed-kb' }), models)?.id).toBe(
      'embed-kb',
    );
    expect(resolveKbEmbeddingModelItem(kb({ embedding_model_id: null }), models)).toBeNull();
    expect(resolveKbEmbeddingModelItem(kb({ embedding_model_id: 'missing' }), models)).toBeNull();
  });
});
