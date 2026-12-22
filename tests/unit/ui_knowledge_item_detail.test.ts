import { describe, expect, it } from 'vitest';
import {
  buildDocumentMetaFields,
  chunkStatusInfo,
  countChunkChars,
  documentSourceLabel,
  documentStatusInfo,
  initialReindexParams,
  systemDefaultReindexParams,
  parseChunkPage,
  parseDocumentDetail,
  parseImportJob,
  previewReindexChunks,
  previewSourceText,
  shortChunkId,
  validateReindexParams,
  type ChunkItem,
  type DocumentDetail,
} from '@/lib/ui/knowledge_item_detail';

const baseDoc = {
  id: '11111111-1111-4111-8111-111111111111',
  kb_id: '22222222-2222-4222-8222-222222222222',
  collection_id: null,
  name: '产品使用手册.pdf',
  doc_type: 'document',
  format: 'pdf',
  mime_type: 'application/pdf',
  size_bytes: 2457600,
  source: 'upload',
  source_ref: null,
  tags: ['手册'],
  status: 'indexed',
  error_code: null,
  error_message: null,
  chunk_count: 4,
  is_disabled: false,
  parse_config: {
    chunk_size: 512,
    chunk_overlap: 64,
    processing_mode: 'chunk',
    include_title: false,
    auto_indexes: false,
    index_images: false,
    index_size: 512,
  },
  raw_text_length: 12480,
  raw_text: '第一段。\n\n第二段。',
  created_at: '2026-12-15T02:00:00.000Z',
  updated_at: '2026-12-20T03:30:00.000Z',
  deleted_at: null,
} satisfies DocumentDetail;

describe('knowledge item detail helpers', () => {
  it('parses document detail defaults and defensive fields', () => {
    const parsed = parseDocumentDetail(baseDoc);
    expect(parsed.id).toBe(baseDoc.id);
    expect(parsed.parse_config.chunk_size).toBe(512);
    expect(parsed.raw_text).toBe('第一段。\n\n第二段。');
    const fallback = parseDocumentDetail({ id: 'x', name: 'n' });
    expect(fallback.status).toBe('pending');
    expect(fallback.source).toBe('upload');
    expect(fallback.parse_config).toEqual({});
    expect(fallback.raw_text).toBeNull();
    expect(() => parseDocumentDetail(null)).toThrow();
  });

  it('parses chunk pages and tolerates invalid rows', () => {
    const page = parseChunkPage({
      items: [
        {
          id: 'c1',
          document_id: 'd1',
          chunk_index: 0,
          text: 'hello',
          enabled: true,
          tags: ['a'],
          metadata: { page: 1 },
          index_status: 'stale',
        },
        { id: 'bad' },
      ],
      pagination: { page: 1, page_size: 20, total: 2, has_more: false },
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.index_status).toBe('stale');
    expect(page.pagination.total).toBe(2);
    expect(parseChunkPage({ items: [], pagination: { has_more: true } }).pagination.has_more).toBe(
      true,
    );
  });

  it('parses import jobs with progress defaults', () => {
    const job = parseImportJob({ id: 'j1', status: 'running', stage: 'embed', progress: 42 });
    expect(job.progress).toBe(42);
    expect(job.document_id).toBeNull();
    expect(parseImportJob({ id: 'j2' }).status).toBe('pending');
    expect(() => parseImportJob({})).toThrow();
  });

  it('maps document and chunk statuses including disabled/stale/failed', () => {
    expect(documentStatusInfo('indexed').label).toBe('已就绪');
    expect(documentStatusInfo('pending').label).toBe('排队中');
    expect(documentStatusInfo('processing').label).toBe('索引中');
    expect(documentStatusInfo('failed').label).toBe('训练异常');
    expect(chunkStatusInfo({ enabled: true, index_status: 'indexed' })).toEqual({
      label: '已索引',
      cls: 'indexed',
    });
    expect(chunkStatusInfo({ enabled: true, index_status: 'stale' })).toEqual({
      label: '索引待重建',
      cls: 'indexing',
    });
    expect(chunkStatusInfo({ enabled: true, index_status: 'failed' }).cls).toBe('error');
    expect(chunkStatusInfo({ enabled: false, index_status: 'indexed' }).label).toBe('已禁用');
  });

  it('builds metadata fields with real config and source labels', () => {
    const fields = buildDocumentMetaFields(baseDoc);
    const map = Object.fromEntries(fields.map((field) => [field.label, field.value]));
    expect(map['数据来源']).toBe('文件');
    expect(map['来源大小']).toBe('2.3 MB');
    expect(map['PDF增强解析']).toBe('Yes');
    expect(map['原文长度']).toBe('12480');
    expect(map['处理模式']).toBe('分块存储');
    expect(map['将标题加入索引']).toBe('No');
    expect(map['分块大小']).toBe('512');
    expect(map['索引大小']).toBe('512');
    expect(documentSourceLabel('custom_text')).toBe('空白资料');
    expect(documentSourceLabel('url')).toBe('链接');
    const custom = buildDocumentMetaFields({
      ...baseDoc,
      source: 'custom_text',
      format: 'txt',
      raw_text_length: 0,
      parse_config: { chunk_size: 1000 },
    });
    expect(custom.find((field) => field.label === 'PDF增强解析')).toBeUndefined();
    expect(custom.find((field) => field.label === '原文长度')).toBeUndefined();
  });

  it('counts chunk characters and shortens long ids', () => {
    expect(countChunkChars('a b\n c')).toBe(3);
    expect(shortChunkId('short-id')).toBe('short-id');
    expect(shortChunkId('1234567890abcdef')).toBe('1234567890ab…');
  });

  it('derives reindex params, validates bounds, and prefers raw text', () => {
    expect(initialReindexParams(baseDoc)).toEqual({ chunk_size: 512, chunk_overlap: 64 });
    expect(systemDefaultReindexParams()).toEqual({ chunk_size: 1000, chunk_overlap: 64 });
    expect(initialReindexParams({ parse_config: { chunk_size: 50, chunk_overlap: 999 } })).toEqual({
      chunk_size: 1000,
      chunk_overlap: 64,
    });
    expect(validateReindexParams({ chunk_size: 1000, chunk_overlap: 64 })).toBeNull();
    expect(validateReindexParams({ chunk_size: 100, chunk_overlap: 0 })).not.toBeNull();
    expect(validateReindexParams({ chunk_size: 1000, chunk_overlap: 1000 })).not.toBeNull();
    expect(validateReindexParams({ chunk_size: 1000, chunk_overlap: 401 })).not.toBeNull();
    const chunks: ChunkItem[] = [
      {
        id: 'c1',
        document_id: 'd',
        chunk_index: 0,
        text: '块一',
        enabled: true,
        tags: [],
        metadata: {},
        index_status: 'indexed',
      },
    ];
    expect(previewSourceText({ raw_text: '原文' }, chunks)).toEqual({
      text: '原文',
      source: 'raw_text',
    });
    expect(previewSourceText({ raw_text: null }, chunks)).toEqual({
      text: '块一',
      source: 'chunks',
    });
    expect(previewSourceText({ raw_text: null }, [])).toEqual({ text: '', source: 'none' });
  });

  it('previews paragraph packing and overlap windows like backend chunking', () => {
    const text = `${'A'.repeat(300)}\n\n第二段`;
    expect(previewReindexChunks(text, { chunk_size: 500, chunk_overlap: 64 })).toEqual([
      `${'A'.repeat(300)}\n\n第二段`,
    ]);
    expect(previewReindexChunks(text, { chunk_size: 300, chunk_overlap: 0 })).toHaveLength(2);
    const long = 'B'.repeat(520);
    const windows = previewReindexChunks(long, { chunk_size: 200, chunk_overlap: 20 });
    expect(windows).toHaveLength(3);
    expect(windows[0]).toBe('B'.repeat(200));
    expect(windows[1]).toHaveLength(200);
    expect(previewReindexChunks('   ', { chunk_size: 1000, chunk_overlap: 64 })).toEqual([]);
  });
});
