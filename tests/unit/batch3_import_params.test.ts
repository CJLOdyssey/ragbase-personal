import { describe, expect, it } from 'vitest';
import {
  buildImportPayload,
  buildPreviewForImportParams,
  DEFAULT_IMPORT_UI_PARAMS,
  importUiToImportParams,
} from '@/lib/ui/kb_import';
import {
  defaultChunkOverlap,
  resolveEffectiveChunkParams,
  type ImportParams,
} from '@/lib/shared/import_params';
import {
  buildChunkIndexText,
  chunkWithImportParams,
  preprocessImportText,
} from '@/lib/ingestion/chunk_pipeline';
import {
  autoIndexesToSpecs,
  parseAutoIndexResponse,
  parseQaResponse,
  qaPairsToChunks,
} from '@/lib/ingestion/enrichment';
import { enhancePdfLines } from '@/lib/ingestion/document_parser';
import { parseImportUrlInput } from '@/lib/ingestion/validation';
import { buildKnowledgeBaseModelPatch } from '@/lib/ui/kb_detail';
import { parseCreateKnowledgeBase } from '@/lib/knowledge/validation';

const baseParams: ImportParams = {
  training_type: 'chunk',
  chunk_setting_mode: 'custom',
  chunk_size: 1000,
  chunk_overlap: 0,
  chunk_trigger_type: 'minSize',
  chunk_trigger_min_size: 1000,
  index_prefix_title: false,
  auto_indexes: false,
  image_index: false,
  chunk_split_mode: 'paragraph',
  chunk_splitter: '',
  pre_clean_space: true,
  pre_remove_url: false,
  pre_trim_empty: true,
  custom_pdf_parse: false,
};

describe('batch 3 FastGPT import parameters (R01/F02/F05)', () => {
  it('auto mode settles to 1000/200 and ignores stale custom values (F05)', () => {
    const effective = resolveEffectiveChunkParams({
      ...baseParams,
      chunk_setting_mode: 'auto',
      chunk_size: 3000,
      chunk_overlap: 300,
    });
    expect(effective).toEqual({ chunkSize: 1000, chunkOverlap: 200, chunkSplitMode: 'paragraph' });
    expect(defaultChunkOverlap(500)).toBe(100);
    expect(defaultChunkOverlap(4000)).toBe(400);
  });

  it('custom mode keeps valid values and aligns missing overlap to 20% (R01)', () => {
    const { chunk_overlap: _ignored, ...withoutOverlap } = baseParams;
    void _ignored;
    expect(resolveEffectiveChunkParams({ ...withoutOverlap, chunk_size: 500 })).toEqual({
      chunkSize: 500,
      chunkOverlap: 100,
      chunkSplitMode: 'paragraph',
    });
    expect(
      resolveEffectiveChunkParams({
        ...baseParams,
        chunk_size: 500,
        chunk_overlap: 50,
        chunk_split_mode: 'char',
      }),
    ).toEqual({ chunkSize: 500, chunkOverlap: 50, chunkSplitMode: 'char' });
  });

  it('UI auto payload never submits stale custom chunk size or overlap', () => {
    const payload = buildImportPayload({
      ...DEFAULT_IMPORT_UI_PARAMS,
      chunkSettingMode: 'auto',
      chunkSize: 3000,
      chunkOverlap: 300,
    });
    expect(payload.chunk_setting_mode).toBe('auto');
    expect(payload.chunk_size).toBe(1000);
    expect(payload.chunk_overlap).toBe(200);
    expect(payload.chunk_split_mode).toBe('paragraph');
  });

  it('UI custom payload includes overlap, splitter and preprocessing switches', () => {
    const payload = buildImportPayload({
      ...DEFAULT_IMPORT_UI_PARAMS,
      chunkSettingMode: 'custom',
      chunkSize: 600,
      chunkOverlap: 80,
      chunkSplitMode: 'char',
      chunkSplitter: '###',
      preRemoveUrl: true,
      customPdfParse: true,
    });
    expect(payload.chunk_size).toBe(600);
    expect(payload.chunk_overlap).toBe(80);
    expect(payload.chunk_split_mode).toBe('char');
    expect(payload.chunk_splitter).toBe('###');
    expect(payload.pre_remove_url).toBe(true);
    expect(payload.custom_pdf_parse).toBe(true);
  });

  it('URL input validates trigger threshold and preserves FastGPT switches', () => {
    const parsed = parseImportUrlInput({
      urls: ['https://example.com/a'],
      chunk_setting_mode: 'custom',
      training_type: 'qa',
      chunk_trigger_type: 'forceChunk',
      chunk_trigger_min_size: 200,
      image_index: true,
      custom_pdf_parse: true,
    });
    expect(parsed.params.training_type).toBe('qa');
    expect(parsed.params.chunk_trigger_type).toBe('forceChunk');
    expect(parsed.params.chunk_trigger_min_size).toBe(200);
    expect(parsed.params.image_index).toBe(true);
    expect(parsed.params.custom_pdf_parse).toBe(true);
    expect(() =>
      parseImportUrlInput({ urls: ['https://example.com/a'], chunk_trigger_min_size: 50 }),
    ).toThrow();
    expect(() =>
      parseImportUrlInput({ urls: ['https://example.com/a'], image_index: 'yes' }),
    ).toThrow();
  });

  it('preview follows minSize threshold and pre-clean toggles', () => {
    const short = buildPreviewForImportParams('短文本 https://a.test', {
      ...DEFAULT_IMPORT_UI_PARAMS,
      conditionLength: 1000,
      preRemoveUrl: true,
    });
    expect(short.total).toBe(1);
    expect(short.chunks[0]?.q).toBe('短文本');
    const forced = buildPreviewForImportParams('a\n\nb', {
      ...DEFAULT_IMPORT_UI_PARAMS,
      triggerType: 'forceChunk',
      chunkSettingMode: 'custom',
      chunkSize: 200,
      chunkOverlap: 0,
      preTrimEmpty: false,
    });
    expect(forced.total).toBe(2);
    const qa = buildPreviewForImportParams('问题一\n答案一\n问题二\n答案二', {
      ...DEFAULT_IMPORT_UI_PARAMS,
      trainingType: 'qa',
    });
    expect(qa.chunks[0]).toEqual({ q: '问题一', a: '答案一' });
  });
});

describe('batch 3 chunk pipeline (F02/F03/R01)', () => {
  it('keeps whole document as one chunk below minSize and splits with forceChunk', () => {
    const blocks = [{ text: '第一段内容\n\n第二段内容', metadata: {} }];
    const kept = chunkWithImportParams(blocks, {
      ...baseParams,
      chunk_trigger_min_size: 1000,
      chunk_size: 200,
      chunk_overlap: 0,
    });
    expect(kept).toHaveLength(1);
    expect(kept[0]?.text).toBe('第一段内容\n第二段内容');
    const forced = chunkWithImportParams(
      [{ text: `${'A'.repeat(150)}\n\n${'B'.repeat(150)}`, metadata: {} }],
      {
        ...baseParams,
        chunk_trigger_type: 'forceChunk',
        chunk_size: 200,
        chunk_overlap: 0,
        chunk_split_mode: 'char',
        chunk_splitter: '\n\n',
        pre_trim_empty: false,
      },
    );
    expect(forced.map((chunk) => chunk.text)).toEqual(['A'.repeat(150), 'B'.repeat(150)]);
  });

  it('splits by custom separator and strips URLs when configured', () => {
    const segment = 'A'.repeat(150);
    const chunks = chunkWithImportParams(
      [{ text: `${segment}**${'B'.repeat(150)}**${'C'.repeat(150)}`, metadata: {} }],
      {
        ...baseParams,
        chunk_trigger_type: 'forceChunk',
        chunk_size: 200,
        chunk_overlap: 0,
        chunk_split_mode: 'char',
        chunk_splitter: '**',
      },
    );
    expect(chunks).toHaveLength(3);
    expect(chunks[0]?.text).toBe(segment);
    expect(chunks[1]?.text).toBe('B'.repeat(150));
    expect(
      preprocessImportText('邮箱 a@b.com 链接 https://x.test\n\n\n保留', {
        ...baseParams,
        pre_remove_url: true,
      }),
    ).toBe('邮箱 链接\n保留');
  });

  it('prefixes index text with # document name only when enabled (F03)', () => {
    expect(buildChunkIndexText('正文', '产品手册', true)).toBe('# 产品手册\n正文');
    expect(buildChunkIndexText('正文', '产品手册', false)).toBe('正文');
  });
});

describe('batch 3 enrichment (F01/F04/pdf enhance)', () => {
  it('parses fenced JSON QA pairs and drops malformed entries', () => {
    expect(
      parseQaResponse('```json\n[{"q":"Q1","a":"A1"},{"q":"","a":"x"},{"q":"Q2","a":"A2"}]\n```'),
    ).toEqual([
      { q: 'Q1', a: 'A1' },
      { q: 'Q2', a: 'A2' },
    ]);
    expect(parseQaResponse('not json')).toEqual([]);
  });

  it('replaces raw chunks with Q/A chunks and reindexes sequentially', () => {
    const chunks = qaPairsToChunks(
      [
        { q: 'Q1', a: 'A1' },
        { q: 'Q2', a: 'A2' },
      ],
      { chunk_index: 1, text: 'raw', content_hash: 'h', metadata: { page: 2 } },
    );
    expect(chunks.map((chunk) => chunk.text)).toEqual(['Q: Q1\nA: A1', 'Q: Q2\nA: A2']);
    expect(chunks[0]?.metadata).toMatchObject({ page: 2, qa: true, source_chunk_index: 1 });
  });

  it('parses summary/questions auto indexes and caps questions at 3', () => {
    const payload = parseAutoIndexResponse(
      '{"summary":"摘要","questions":["q1","q2","q3","q4",""]}',
    );
    expect(payload).toEqual({ summary: '摘要', questions: ['q1', 'q2', 'q3'] });
    expect(autoIndexesToSpecs(payload!)).toEqual([
      { kind: 'summary', indexText: '摘要' },
      { kind: 'question', indexText: 'q1' },
      { kind: 'question', indexText: 'q2' },
      { kind: 'question', indexText: 'q3' },
    ]);
    expect(parseAutoIndexResponse('oops')).toBeNull();
  });

  it('enhances PDF lines by de-hyphenation and paragraph reflow', () => {
    expect(enhancePdfLines(['This is informa-', 'tion broken', 'next sentence.'])).toEqual([
      'This is information broken next sentence.',
    ]);
    expect(enhancePdfLines(['第一段没有句号', '继续第一段', '结尾句。'])).toEqual([
      '第一段没有句号继续第一段结尾句。',
    ]);
  });

  it('importUiToImportParams maps all switches to backend schema', () => {
    expect(
      importUiToImportParams({
        ...DEFAULT_IMPORT_UI_PARAMS,
        trainingType: 'qa',
        includeTitle: true,
        autoIndexes: true,
      }),
    ).toMatchObject({
      training_type: 'qa',
      index_prefix_title: true,
      auto_indexes: true,
    });
  });
});

describe('batch 3 model bindings and contract cleanup (F06/F07/F25/F31)', () => {
  it('builds PATCH payloads for embedding/text/image model pickers', () => {
    expect(buildKnowledgeBaseModelPatch('embedding', 'embed-2', { search: { top_k: 5 } })).toEqual({
      embedding_model_id: 'embed-2',
    });
    expect(
      buildKnowledgeBaseModelPatch('text', 'chat-2', {
        search: { top_k: 5 },
        dataset_text_model_id: 'chat-1',
      }),
    ).toEqual({
      settings: { search: { top_k: 5 }, dataset_text_model_id: 'chat-2' },
    });
    expect(
      buildKnowledgeBaseModelPatch('text', '', {
        search: { top_k: 5 },
        dataset_text_model_id: 'chat-1',
        dataset_image_model_id: 'img-1',
      }),
    ).toEqual({
      settings: { search: { top_k: 5 }, dataset_image_model_id: 'img-1' },
    });
    expect(
      buildKnowledgeBaseModelPatch('image', 'img-2', { dataset_image_model_id: 'img-1' }),
    ).toEqual({
      settings: { dataset_image_model_id: 'img-2' },
    });
    expect(buildKnowledgeBaseModelPatch('image', '', { dataset_image_model_id: 'img-1' })).toEqual({
      settings: {},
    });
  });

  it('rejects the removed avatar field and accepts KB model binding settings', () => {
    expect(() => parseCreateKnowledgeBase({ name: '知识库', avatar: 'x' })).toThrow();
    const parsed = parseCreateKnowledgeBase({
      name: '知识库',
      embedding_model_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      settings: {
        dataset_text_model_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        dataset_image_model_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      },
    });
    expect(parsed.settings).toMatchObject({
      dataset_text_model_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      dataset_image_model_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    });
  });
});
