import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildChunkExportRows,
  isQaPairChunk,
  splitQaPairChunkText,
} from '@/lib/ingestion/chunk_layers';
import { avatarFromSettings } from '@/lib/ui/kb_avatar';
import {
  buildPreviewForImportParams,
  DEFAULT_IMPORT_UI_PARAMS,
  IMPORT_FORMATS,
  IMPORT_FORMATS_HINT,
  IMPORT_LIMITS_HINT,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_IMAGE_BYTES,
  validateImportFile,
} from '@/lib/ui/kb_import';

function readSource(relative: string): string {
  return readFileSync(path.resolve(process.cwd(), relative), 'utf8');
}

const IMPORT_CLIENT = 'src/app/(app)/knowledge-bases/[id]/import/knowledge_base_import_client.tsx';
const KB_LIST_CLIENT = 'src/app/(app)/knowledge-bases/knowledge_bases_client.tsx';
const KB_DETAIL_CLIENT = 'src/app/(app)/knowledge-bases/[id]/knowledge_base_detail_client.tsx';

describe('知识库头像显示', () => {
  it('只接受 data:image 头像，缺失或非图片值回落到空字符串', () => {
    const dataUrl = 'data:image/jpeg;base64,AAAA';
    expect(avatarFromSettings({ avatar: dataUrl })).toBe(dataUrl);
    expect(avatarFromSettings({})).toBe('');
    expect(avatarFromSettings({ avatar: 'https://example.test/a.png' })).toBe('');
    expect(avatarFromSettings({ avatar: 123 })).toBe('');
    expect(avatarFromSettings(null)).toBe('');
  });

  it('列表卡片与详情侧栏渲染 settings.avatar，无头像回落 book-open 图标', () => {
    const list = readSource(KB_LIST_CLIENT);
    expect(list).toContain('avatarFromSettings(kb.settings)');
    expect(list).toContain('<img src={avatar} alt="" />');
    expect(list).toContain('<Icon name="book-open" size={16} />');
    expect(list).toContain("' has-img'");

    const detail = readSource(KB_DETAIL_CLIENT);
    expect(detail).toContain('const kbAvatar = avatarFromSettings(kb.settings)');
    expect(detail).toContain('<img src={kbAvatar} alt="" />');
    expect(detail).toContain('<Icon name="book-open" size={13} />');
    expect(detail).toContain("' has-img'");
  });
});

describe('导入向导文件校验与格式文案', () => {
  it('图片按 10 MB、文档按 20 MB 分别校验，边界值与 .gif 均覆盖', () => {
    expect(IMPORT_MAX_IMAGE_BYTES).toBe(10 * 1024 * 1024);
    expect(IMPORT_MAX_FILE_BYTES).toBe(20 * 1024 * 1024);

    expect(validateImportFile({ name: 'photo.png', size: IMPORT_MAX_IMAGE_BYTES })).toBeNull();
    expect(validateImportFile({ name: 'photo.png', size: IMPORT_MAX_IMAGE_BYTES + 1 })).toBe(
      '图片大小超过 10 MB',
    );
    expect(validateImportFile({ name: 'cover.gif', size: IMPORT_MAX_IMAGE_BYTES + 1 })).toBe(
      '图片大小超过 10 MB',
    );
    expect(validateImportFile({ name: 'cover.gif', size: 1024 })).toBeNull();
    expect(validateImportFile({ name: 'photo.jpeg', size: IMPORT_MAX_IMAGE_BYTES + 1 })).toBe(
      '图片大小超过 10 MB',
    );

    expect(validateImportFile({ name: 'notes.txt', size: IMPORT_MAX_FILE_BYTES })).toBeNull();
    expect(validateImportFile({ name: 'notes.txt', size: IMPORT_MAX_FILE_BYTES + 1 })).toBe(
      '文件大小超过 20 MB',
    );
    expect(validateImportFile({ name: 'notes.md', size: IMPORT_MAX_FILE_BYTES + 1 })).toBe(
      '文件大小超过 20 MB',
    );
    expect(validateImportFile({ name: 'malware.exe', size: 10 })).toBe('不支持的文件类型');
  });

  it('拖拽区格式与上限文案由 IMPORT_FORMATS 推导，覆盖全部真实支持类型含 GIF', () => {
    expect(IMPORT_FORMATS_HINT).toBe(
      '支持文档 PDF / DOCX / PPTX / XLSX / TXT / MD / MARKDOWN / CSV / TSV / JSON / HTML / HTM / XML / YAML / YML / LOG / JS / TS / PY / CSS / SQL / IPYNB，图片 PNG / JPG / JPEG / WEBP / GIF',
    );
    for (const ext of IMPORT_FORMATS) {
      expect(IMPORT_FORMATS_HINT).toContain(ext.slice(1).toUpperCase());
    }
    expect(IMPORT_LIMITS_HINT).toBe('单次最多 5 个文件，文档 ≤ 20 MB，图片 ≤ 10 MB');

    const source = readSource(IMPORT_CLIENT);
    expect(source).toContain('{IMPORT_FORMATS_HINT}');
    expect(source).toContain('{IMPORT_LIMITS_HINT}');
    expect(source).not.toContain(
      '支持 PDF / DOCX / PPTX / XLSX / TXT / MD / CSV / JSON / HTML，图片支持 JPG /',
    );
  });
});

describe('导入预览问答对分栏', () => {
  it('问答对模式返回 q/a 成对分块，预览组件分别渲染 q 与 a 并保留估算提示', () => {
    const preview = buildPreviewForImportParams('问题一\n答案一\n问题二\n答案二\n', {
      ...DEFAULT_IMPORT_UI_PARAMS,
      trainingType: 'qa',
    });
    expect(preview).toEqual({
      total: 2,
      chunks: [
        { q: '问题一', a: '答案一' },
        { q: '问题二', a: '答案二' },
      ],
    });
    const chunkPreview = buildPreviewForImportParams('普通正文分块', DEFAULT_IMPORT_UI_PARAMS);
    expect(chunkPreview).toEqual({ total: 1, chunks: [{ q: '普通正文分块', a: '' }] });

    const source = readSource(IMPORT_CLIENT);
    expect(source).toContain('{previewChunkParagraph(chunk.q)}');
    expect(source).toContain('{previewChunkParagraph(chunk.a)}');
    expect(source).toContain('估算，实际以入库为准');
    expect(source).not.toContain("{chunk.q.split('\\n').map((line, lineIndex) => (");
  });
});

describe('导出分块按 q/a 两列输出', () => {
  it('问答对分块首行进 q 列、其余行进 a 列，普通分块保持 q 空 a 正文', () => {
    const qaText =
      'Q: 混合检索由哪两路召回组成？\nA: 关键词检索与向量检索两路召回，\n再按融合分数排序。';
    const rows = buildChunkExportRows([
      { text: qaText, enabled: true, metadata: { qa: true, source_chunk_index: 0 } },
      { text: '普通分块正文', enabled: true, metadata: { source: 'manual' } },
    ]);
    expect(rows).toEqual([
      ['Q: 混合检索由哪两路召回组成？', 'A: 关键词检索与向量检索两路召回，\n再按融合分数排序。'],
      ['', '普通分块正文'],
    ]);
    expect(splitQaPairChunkText(qaText)).toEqual(rows[0]);
    expect(isQaPairChunk({ text: qaText, metadata: { qa: true } })).toBe(true);
    expect(isQaPairChunk({ text: '普通分块正文', metadata: {} })).toBe(false);
  });

  it('未带 qa metadata 但符合 Q/A 文本格式的分块同样按问答对导出', () => {
    const rows = buildChunkExportRows([
      { text: 'Q: 补充索引有什么作用？\nA: 提升召回率。', enabled: true, metadata: {} },
    ]);
    expect(rows).toEqual([['Q: 补充索引有什么作用？', 'A: 提升召回率。']]);
  });

  it('禁用分块与补充索引不导出，limit 同时限制问答对与普通分块', () => {
    const rows = buildChunkExportRows(
      [
        { text: 'Q: 禁用问答\nA: 不应导出', enabled: false, metadata: { qa: true } },
        {
          text: 'Q: 补充问题\nA: 不应导出',
          enabled: true,
          metadata: { qa: true, auto_index_kind: 'question', auto_index_source_chunk: 0 },
        },
        { text: 'Q: 有效问答\nA: 答案', enabled: true, metadata: { qa: true } },
        { text: '有效正文', enabled: true, metadata: {} },
      ],
      1,
    );
    expect(rows).toEqual([['Q: 有效问答', 'A: 答案']]);
  });
});
