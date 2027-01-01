import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildChunkExportRows,
  countMainChunks,
  isSupplementalIndexMetadata,
  partitionChunkRows,
  supplementalIndexKindLabel,
  supplementalIndexSourceChunk,
} from '@/lib/ingestion/chunk_layers';
import {
  documentLayerCounts,
  groupSupplementalIndexes,
  parseChunkPage,
  type ChunkItem,
} from '@/lib/ui/kb_detail';
import { IMAGE_INDEX_HINT, importIdempotencyKey, importSubmitMode } from '@/lib/ui/kb_import';

function chunk(overrides: Partial<ChunkItem> & { id: string }): ChunkItem {
  return {
    document_id: 'doc-1',
    chunk_index: 0,
    text: '正文',
    enabled: true,
    tags: [],
    metadata: {},
    index_status: 'indexed',
    ...overrides,
  };
}

const QUESTION_META = { auto_index_kind: 'question', auto_index_source_chunk: 0 };
const SUMMARY_META = { auto_index_kind: 'summary', auto_index_source_chunk: '1' };

describe('B24A T72 导入失败重试不复用幂等键', () => {
  it('失败项有 jobId 时走任务重试接口，无 jobId 时才重新提交', () => {
    expect(importSubmitMode({ status: 'error', jobId: 'job-1' })).toBe('retry-job');
    expect(importSubmitMode({ status: 'error', jobId: null })).toBe('resubmit');
    expect(importSubmitMode({ status: 'waiting', jobId: null })).toBe('submit');
    expect(importSubmitMode({ status: 'processing', jobId: 'job-1' })).toBe('skip');
    expect(importSubmitMode({ status: 'creating', jobId: null })).toBe('skip');
    expect(importSubmitMode({ status: 'finish', jobId: 'job-1' })).toBe('skip');
  });

  it('无 jobId 重提时幂等键随 attempt 递增，不再复用旧失败请求的键', () => {
    const first = importIdempotencyKey('upload', 'src-1', 'reject', 0);
    const second = importIdempotencyKey('upload', 'src-1', 'reject', 1);
    const third = importIdempotencyKey('upload', 'src-1', 'reject', 2);
    expect(first).toBe('import-src-1-reject');
    expect(second).not.toBe(first);
    expect(third).not.toBe(second);
    expect(second).toContain('-retry-1');
    expect(importIdempotencyKey('custom', 'src-2', 'overwrite', 1)).toBe(
      'import-custom-src-2-overwrite-retry-1',
    );
  });

  it('导入页重试走 /import-jobs/{id}/retry，不再以内联旧幂等键重提上传', () => {
    const source = readFileSync(
      path.resolve(
        process.cwd(),
        'src/app/(app)/knowledge-bases/[id]/import/knowledge_base_import_client.tsx',
      ),
      'utf8',
    );
    expect(source).toContain('/api/v1/import-jobs/${encodeURIComponent(item.jobId)}/retry');
    expect(source).toContain("importIdempotencyKey('upload', item.id, policy, attempt)");
    expect(source).toContain("importIdempotencyKey('custom', item.id, policy, attempt)");
    expect(source).not.toContain("'Idempotency-Key': `import-${item.id}-${policy}`");
    expect(source).not.toContain("'Idempotency-Key': `import-custom-${item.id}-${policy}`");
    // 失败项先分流再决定是否重新提交，不能无条件进入上传分支。
    expect(source).toContain("if (mode === 'retry-job')");
    expect(source).toContain('await retrySourceJob(item)');
  });
});

describe('B24A T74 图片索引与检索文案统一', () => {
  it('统一文案精确匹配需求，且导入页/预览区/搜索测试均引用新文案', () => {
    expect(IMAGE_INDEX_HINT).toBe(
      '未开启图片自动索引仅存档；开启且配置图片理解模型后生成描述并参与检索',
    );
    const importSource = readFileSync(
      path.resolve(
        process.cwd(),
        'src/app/(app)/knowledge-bases/[id]/import/knowledge_base_import_client.tsx',
      ),
      'utf8',
    );
    const detailSource = readFileSync(
      path.resolve(
        process.cwd(),
        'src/app/(app)/knowledge-bases/[id]/knowledge_base_detail_client.tsx',
      ),
      'utf8',
    );
    expect(importSource.match(/IMAGE_INDEX_HINT/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(importSource).not.toContain('图片仅存储，不参与检索');
    expect(importSource).not.toContain('未配置时仅存储、不参与检索');
    expect(importSource).not.toContain('未配置图片理解模型时请勿开启');
    expect(detailSource).toContain('title={IMAGE_INDEX_HINT}');
    expect(detailSource).toContain('aria-label={IMAGE_INDEX_HINT}');
    expect(detailSource).not.toContain('图片资料仅存档，不参与检索');
  });
});

describe('B24A T73 资料详情数据与索引分层', () => {
  it('识别补充索引 metadata，而非普通 metadata 或残缺索引', () => {
    expect(isSupplementalIndexMetadata(QUESTION_META)).toBe(true);
    expect(
      isSupplementalIndexMetadata({ auto_index_kind: 'summary', auto_index_source_chunk: 0 }),
    ).toBe(true);
    expect(isSupplementalIndexMetadata(SUMMARY_META)).toBe(true);
    expect(isSupplementalIndexMetadata(JSON.stringify(QUESTION_META))).toBe(true);
    expect(isSupplementalIndexMetadata({ auto_index_kind: 'question' })).toBe(false);
    expect(
      isSupplementalIndexMetadata({ auto_index_kind: 'other', auto_index_source_chunk: 0 }),
    ).toBe(false);
    expect(
      isSupplementalIndexMetadata({ auto_index_kind: 'question', auto_index_source_chunk: 'x' }),
    ).toBe(false);
    expect(isSupplementalIndexMetadata({ image_caption: true })).toBe(false);
    expect(isSupplementalIndexMetadata(null)).toBe(false);
    expect(supplementalIndexSourceChunk(SUMMARY_META)).toBe(1);
    expect(supplementalIndexKindLabel(QUESTION_META)).toBe('潜在问题');
    expect(supplementalIndexKindLabel(SUMMARY_META)).toBe('摘要');
  });

  it('分块行过滤/计数：补充索引不计入主数据', () => {
    const rows = [
      chunk({ id: 'main-1', chunk_index: 0 }),
      chunk({ id: 'alias-1', chunk_index: 100001, metadata: QUESTION_META }),
      chunk({ id: 'main-2', chunk_index: 1, metadata: { auto_indexes: true } }),
      chunk({ id: 'alias-2', chunk_index: 100002, metadata: SUMMARY_META }),
    ];
    const partitioned = partitionChunkRows(rows);
    expect(partitioned.data.map((row) => row.id)).toEqual(['main-1', 'main-2']);
    expect(partitioned.indexes.map((row) => row.id)).toEqual(['alias-1', 'alias-2']);
    expect(countMainChunks(rows)).toBe(2);
  });

  it('分块接口响应解析：主数据与补充索引分离、去重并给出真实计数', () => {
    const payload = {
      items: [
        chunk({ id: 'main-1', chunk_index: 0 }),
        chunk({ id: 'alias-1', chunk_index: 100001, metadata: QUESTION_META }),
      ],
      indexes: [
        chunk({ id: 'alias-1', chunk_index: 100001, metadata: QUESTION_META }),
        chunk({ id: 'alias-2', chunk_index: 100002, metadata: SUMMARY_META }),
      ],
      index_total: 3,
      pagination: { page: 1, page_size: 100, total: 1, has_more: false },
    };
    const parsed = parseChunkPage(payload);
    expect(parsed.items.map((item) => item.id)).toEqual(['main-1']);
    expect(parsed.indexes.map((item) => item.id)).toEqual(['alias-1', 'alias-2']);
    expect(parsed.indexTotal).toBe(3);
    expect(parsed.pagination.total).toBe(1);
    expect(documentLayerCounts(parsed.pagination.total, parsed.indexTotal ?? 0)).toEqual({
      data: 1,
      indexes: 4,
    });

    const legacy = parseChunkPage({
      items: [
        chunk({ id: 'main-1', chunk_index: 0 }),
        chunk({ id: 'alias-1', chunk_index: 100001, metadata: QUESTION_META }),
      ],
      pagination: { page: 1, page_size: 100, total: 2, has_more: false },
    });
    expect(legacy.items.map((item) => item.id)).toEqual(['main-1']);
    expect(legacy.indexes.map((item) => item.id)).toEqual(['alias-1']);
    expect(legacy.indexTotal).toBeNull();
  });

  it('数据/索引计数：索引数 = 主数据默认索引 + 补充索引行', () => {
    expect(documentLayerCounts(2, 3)).toEqual({ data: 2, indexes: 5 });
    expect(documentLayerCounts(2, 0)).toEqual({ data: 2, indexes: 2 });
    expect(documentLayerCounts(0, 0)).toEqual({ data: 0, indexes: 0 });
    expect(documentLayerCounts(-1, -2)).toEqual({ data: 0, indexes: 0 });
    const main = [chunk({ id: 'main-1', chunk_index: 0 }), chunk({ id: 'main-2', chunk_index: 1 })];
    const indexes = [
      chunk({ id: 'alias-0', chunk_index: 100001, metadata: QUESTION_META }),
      chunk({ id: 'alias-1', chunk_index: 100002, metadata: SUMMARY_META }),
      chunk({
        id: 'orphan',
        chunk_index: 100003,
        metadata: { auto_index_kind: 'summary', auto_index_source_chunk: 9 },
      }),
      chunk({ id: 'normal', chunk_index: 100004, metadata: {} }),
    ];
    const grouped = groupSupplementalIndexes(main, indexes);
    expect(grouped['main-1']?.map((item) => item.id)).toEqual(['alias-0']);
    expect(grouped['main-2']?.map((item) => item.id)).toEqual(['alias-1']);
    expect(Object.keys(grouped)).toEqual(['main-1', 'main-2']);
  });

  it('导出只包含已启用的主数据分块，补充索引与禁用分块不参与', () => {
    const rows = buildChunkExportRows([
      { text: '主数据 1', enabled: true, metadata: {} },
      { text: '补充问题', enabled: true, metadata: QUESTION_META },
      { text: '补充摘要', enabled: true, metadata: SUMMARY_META },
      { text: '禁用主数据', enabled: false, metadata: {} },
      { text: '主数据 2', enabled: true, metadata: { source: 'manual' } },
    ]);
    expect(rows).toEqual([
      ['', '主数据 1'],
      ['', '主数据 2'],
    ]);
    expect(
      buildChunkExportRows(
        [
          { text: '主数据 1', enabled: true, metadata: {} },
          { text: '主数据 2', enabled: true, metadata: {} },
        ],
        1,
      ),
    ).toEqual([['', '主数据 1']]);
  });

  it('导出路由与列表查询复用分层过滤，资料详情渲染只读折叠层', () => {
    const exportSource = readFileSync(
      path.resolve(process.cwd(), 'src/app/api/v1/documents/[id]/chunks/export/route.ts'),
      'utf8',
    );
    expect(exportSource).toContain('buildChunkExportRows(result.items, EXPORT_LIMIT - exported)');
    const chunksSource = readFileSync(
      path.resolve(process.cwd(), 'src/lib/ingestion/chunks.ts'),
      'utf8',
    );
    expect(chunksSource).toContain('autoIndexAliasCondition');
    expect(chunksSource).toContain('index_total: indexTotal');
    expect(chunksSource).toContain("code: 'CHUNK_READONLY'");
    const detailSource = readFileSync(
      path.resolve(
        process.cwd(),
        'src/app/(app)/knowledge-bases/[id]/items/[itemId]/item_detail_client.tsx',
      ),
      'utf8',
    );
    expect(detailSource).toContain('数据 {layerCounts.data} 组 / 索引 {layerCounts.indexes} 组');
    expect(detailSource).toContain('fgd-card-indexes');
    expect(detailSource).toContain('supplementalIndexKindLabel(item.metadata)');
  });
});
