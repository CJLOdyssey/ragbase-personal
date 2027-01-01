import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  KB_FORM_VISIBLE_LIMITS,
  MAX_KB_DESCRIPTION_LENGTH,
  MAX_KB_NAME_LENGTH,
} from '@/lib/shared/kb_limits';
import {
  MAX_KB_DESCRIPTION_LENGTH as BACKEND_MAX_KB_DESCRIPTION_LENGTH,
  MAX_KB_NAME_LENGTH as BACKEND_MAX_KB_NAME_LENGTH,
} from '@/lib/knowledge/validation';
import { validateKnowledgeBaseForm } from '@/lib/ui/kb_list';
import {
  buildImportPayload,
  importUiParamsFromParseConfig,
  validateRetrainParams,
} from '@/lib/ui/kb_import';
import {
  buildChunkIndexDrafts,
  buildNewChunkIndexPayload,
  chunkIndexTypeOf,
  diffChunkIndexDrafts,
  validateChunkIndexDrafts,
} from '@/lib/ui/kb_detail';
import type { ChunkItem } from '@/lib/ui/kb_detail';
import {
  isSupplementalIndexMetadata,
  supplementalIndexKindLabel,
} from '@/lib/ingestion/chunk_layers';
import {
  parseCreateChunkIndexInput,
  parseCreateChunkInput,
  parseReindexDocumentInput,
  parseUpdateChunkIndexInput,
} from '@/lib/ingestion/validation';
import { MAX_CHUNK_INDEXES_PER_CHUNK } from '@/lib/shared/chunk_limits';

function makeChunk(overrides: Partial<ChunkItem>): ChunkItem {
  return {
    id: 'chunk-1',
    document_id: 'doc-1',
    chunk_index: 0,
    text: 'text',
    enabled: true,
    tags: [],
    metadata: {},
    index_status: 'indexed',
    ...overrides,
  };
}

describe('T83 知识库名称/介绍长度口径统一', () => {
  it('前端共享常量与后端常量同一口径（名称 80、介绍 500）', () => {
    expect(MAX_KB_NAME_LENGTH).toBe(80);
    expect(MAX_KB_DESCRIPTION_LENGTH).toBe(500);
    expect(MAX_KB_NAME_LENGTH).toBe(BACKEND_MAX_KB_NAME_LENGTH);
    expect(MAX_KB_DESCRIPTION_LENGTH).toBe(BACKEND_MAX_KB_DESCRIPTION_LENGTH);
  });

  it('前端表单校验按共享常量放行 80/500、拒绝 81/501', () => {
    const maxName = '名'.repeat(MAX_KB_NAME_LENGTH);
    const maxDesc = '述'.repeat(MAX_KB_DESCRIPTION_LENGTH);
    expect(validateKnowledgeBaseForm({ name: maxName, description: maxDesc }).valid).toBe(true);
    const overName = validateKnowledgeBaseForm({
      name: `${maxName}名`,
      description: '',
    });
    expect(overName.valid).toBe(false);
    expect(overName.errors.name).toContain(String(MAX_KB_NAME_LENGTH));
    const overDesc = validateKnowledgeBaseForm({
      name: 'ok',
      description: `${maxDesc}述`,
    });
    expect(overDesc.valid).toBe(false);
    expect(overDesc.errors.description).toContain(String(MAX_KB_DESCRIPTION_LENGTH));
  });

  it('锁定原型当前可见约束登记为 30/100/200 且原型文件保持只读未改', () => {
    const html = readFileSync(join(process.cwd(), 'docs/prototype/ragbase_personal.html'), 'utf8');
    expect(KB_FORM_VISIBLE_LIMITS).toEqual({ createName: 30, editName: 100, description: 200 });
    expect(html).toMatch(/id="fgKbNameInput"[^>]*maxlength="30"/);
    expect(html).toMatch(/id="fgKbEditName"[^>]*maxlength="100"/);
    expect(html).toMatch(/id="fgKbEditName"[^>]*maxlength="100"[\s\S]*?maxlength="200"/);
  });

  it('模型选择器不可用提示走选择器状态与 tooltip，不向模型行塞入行内错误文本', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/app/(app)/knowledge-bases/knowledge_bases_client.tsx'),
      'utf8',
    );
    expect(source).not.toMatch(
      /<span className="kb-field-error" role="alert">\s*\{embeddingFormError\}/,
    );
    expect(source).toMatch(/config\.options\.length === 0\s*\?\s*'未配置相关模型'/);
    expect(source).toMatch(/title=\{\s*config\.field === 'embedding' && embeddingFormError/);
    expect(source).toMatch(/title=\{embeddingFormError \?\? undefined\}/);
  });
});

describe('T78 重训参数回填与提交', () => {
  it('parse_config 回填全部字段并可生成完整 reindex 请求体', () => {
    const stored = {
      training_type: 'chunk',
      chunk_setting_mode: 'custom',
      chunk_size: 600,
      chunk_overlap: 60,
      chunk_trigger_type: 'forceChunk',
      chunk_trigger_min_size: 500,
      index_prefix_title: true,
      auto_indexes: false,
      image_index: true,
      chunk_split_mode: 'char',
      chunk_splitter: '###',
      pre_clean_space: false,
      pre_remove_url: true,
      pre_trim_empty: false,
      custom_pdf_parse: true,
    };
    const ui = importUiParamsFromParseConfig(stored);
    expect(ui).toMatchObject({
      trainingType: 'chunk',
      chunkSettingMode: 'custom',
      chunkSize: 600,
      chunkOverlap: 60,
      triggerType: 'forceChunk',
      conditionLength: 500,
      includeTitle: true,
      autoIndexes: false,
      imageIndex: true,
      chunkSplitMode: 'char',
      chunkSplitter: '###',
      preCleanSpace: false,
      preRemoveUrl: true,
      preTrimEmpty: false,
      customPdfParse: true,
    });
    const payload = buildImportPayload(ui);
    expect(payload).toMatchObject({
      training_type: 'chunk',
      chunk_setting_mode: 'custom',
      chunk_size: 600,
      chunk_overlap: 60,
      chunk_trigger_type: 'forceChunk',
      chunk_trigger_min_size: 500,
      index_prefix_title: true,
      auto_indexes: false,
      image_index: true,
      chunk_split_mode: 'char',
      chunk_splitter: '###',
      pre_clean_space: false,
      pre_remove_url: true,
      pre_trim_empty: false,
      custom_pdf_parse: true,
    });
    const parsed = parseReindexDocumentInput(payload);
    expect(parsed.params).toMatchObject(payload);
    expect(validateRetrainParams(ui)).toBeNull();
  });

  it('default/auto mode 归一化为 1000/200 且校验非法组合', () => {
    const parsed = parseReindexDocumentInput({ chunk_setting_mode: 'auto', chunk_size: 900 });
    expect(parsed.chunk_size).toBe(1000);
    expect(parsed.chunk_overlap).toBe(200);

    const normalized = importUiParamsFromParseConfig({
      chunk_setting_mode: 'custom',
      chunk_size: 300,
      chunk_overlap: 300,
    });
    expect(normalized.chunkOverlap).toBe(60);
    const ui = { ...normalized, chunkSize: 300, chunkOverlap: 300 };
    expect(validateRetrainParams(ui)).toContain('分块重叠必须小于分块大小');
    expect(
      validateRetrainParams({
        ...ui,
        chunkOverlap: 20,
        chunkSplitMode: 'char',
        chunkSplitter: ' ',
      }),
    ).toContain('分隔符');
    expect(validateRetrainParams({ ...ui, chunkOverlap: 20, conditionLength: 50 })).toContain(
      '分块条件阈值',
    );
  });
});

describe('T81/T79 分块与索引编辑辅助', () => {
  const original: ChunkItem[] = [
    makeChunk({
      id: 'idx-custom',
      chunk_index: 100001,
      text: '自定义旧文本',
      metadata: { auto_index_kind: 'custom', auto_index_source_chunk: 0 },
    }),
    makeChunk({
      id: 'idx-question',
      chunk_index: 100002,
      text: '推测问题旧文本',
      metadata: { auto_index_kind: 'question', auto_index_source_chunk: 0 },
    }),
  ];

  it('custom 索引纳入补充索引分层与标签', () => {
    expect(
      isSupplementalIndexMetadata({ auto_index_kind: 'custom', auto_index_source_chunk: 0 }),
    ).toBe(true);
    expect(
      supplementalIndexKindLabel({ auto_index_kind: 'custom', auto_index_source_chunk: 0 }),
    ).toBe('自定义索引');
    expect(chunkIndexTypeOf(original[0]!.metadata)).toBe('custom');
    expect(chunkIndexTypeOf(original[1]!.metadata)).toBe('question');
  });

  it('草稿转换与差异计算覆盖删/改/增，空白新建索引被忽略', () => {
    const drafts = buildChunkIndexDrafts(original);
    expect(drafts.map((item) => [item.id, item.type, item.text])).toEqual([
      ['idx-custom', 'custom', '自定义旧文本'],
      ['idx-question', 'question', '推测问题旧文本'],
    ]);
    const nextDrafts = [
      { ...drafts[0]!, text: '自定义新文本' },
      {
        key: 'draft-1',
        id: null,
        type: 'custom' as const,
        text: '新增索引文本',
      },
      {
        key: 'draft-2',
        id: null,
        type: 'custom' as const,
        text: '   ',
      },
    ];
    expect(validateChunkIndexDrafts(original, nextDrafts)).toBeNull();
    expect(buildNewChunkIndexPayload(nextDrafts)).toEqual([
      { type: 'custom', text: '自定义新文本' },
      { type: 'custom', text: '新增索引文本' },
    ]);
    const diff = diffChunkIndexDrafts(original, nextDrafts);
    expect(diff.updates).toEqual([{ id: 'idx-custom', text: '自定义新文本' }]);
    expect(diff.deletes).toEqual(['idx-question']);
    expect(diff.creates).toEqual([{ type: 'custom', text: '新增索引文本' }]);
  });

  it('索引草稿校验拒绝清空已有索引与超过数量上限', () => {
    const drafts = buildChunkIndexDrafts(original);
    expect(validateChunkIndexDrafts(original, [{ ...drafts[0]!, text: '   ' }, drafts[1]!])).toBe(
      '索引内容不能为空',
    );
    const tooMany = Array.from({ length: MAX_CHUNK_INDEXES_PER_CHUNK + 1 }, (_, index) => ({
      key: `k-${index}`,
      id: null,
      type: 'custom' as const,
      text: `index-${index}`,
    }));
    expect(validateChunkIndexDrafts([], tooMany)).toContain(String(MAX_CHUNK_INDEXES_PER_CHUNK));
  });

  it('新增数据/索引请求体校验严格且过滤空白', () => {
    expect(parseCreateChunkInput({ text: ' 新数据 ', indexes: [{ text: ' 索引A ' }] })).toEqual({
      text: '新数据',
      indexes: [{ type: 'custom', text: '索引A' }],
    });
    expect(
      parseCreateChunkInput({ text: '新数据', indexes: [{ type: 'summary', text: '摘要' }] }),
    ).toEqual({ text: '新数据', indexes: [{ type: 'summary', text: '摘要' }] });
    expect(() => parseCreateChunkInput({ text: '   ' })).toThrow();
    expect(() => parseCreateChunkInput({ text: 'ok', extra: 1 })).toThrow();
    expect(() =>
      parseCreateChunkInput({
        text: 'ok',
        indexes: Array.from({ length: MAX_CHUNK_INDEXES_PER_CHUNK + 1 }, () => ({ text: 'x' })),
      }),
    ).toThrow();
    expect(parseCreateChunkIndexInput({ text: '索引' })).toEqual({ type: 'custom', text: '索引' });
    expect(parseUpdateChunkIndexInput({ text: ' 新索引 ' })).toEqual({ text: '新索引' });
    expect(() => parseUpdateChunkIndexInput({ text: '', extra: true })).toThrow();
  });
});
