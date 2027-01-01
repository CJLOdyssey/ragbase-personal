import { describe, expect, it } from 'vitest';
import {
  buildPreviewChunks,
  duplicateReasonLabel,
  formatImportSize,
  groupServerDuplicates,
  IMPORT_FORMATS,
  importSourceCancelJobId,
  importSourceFromQuery,
  isImageImportName,
  isSupportedImportName,
  parseImportUrls,
  parseServerDuplicateEntries,
  stepButtonLabel,
  validateCustomText,
  validateImportFile,
} from '@/lib/ui/kb_import';
import { ACCEPTED_UPLOAD_EXTENSIONS } from '@/lib/ingestion/file_validation';
import { parseCustomTextInput } from '@/lib/ingestion/validation';

describe('kb import pure helpers', () => {
  it('only cancels queued or running import jobs when removing a wizard source', () => {
    expect(importSourceCancelJobId({ status: 'processing', jobId: 'job-1' })).toBe('job-1');
    expect(importSourceCancelJobId({ status: 'waiting', jobId: 'job-1' })).toBeNull();
    expect(importSourceCancelJobId({ status: 'creating', jobId: 'job-1' })).toBeNull();
    expect(importSourceCancelJobId({ status: 'finish', jobId: 'job-1' })).toBeNull();
    expect(importSourceCancelJobId({ status: 'error', jobId: 'job-1' })).toBeNull();
    expect(importSourceCancelJobId({ status: 'processing', jobId: null })).toBeNull();
  });

  it('maps source query and keeps a local fallback', () => {
    expect(importSourceFromQuery('local')).toBe('local');
    expect(importSourceFromQuery('url')).toBe('url');
    expect(importSourceFromQuery('link')).toBe('url');
    expect(importSourceFromQuery('custom')).toBe('custom');
    expect(importSourceFromQuery('text')).toBe('custom');
    expect(importSourceFromQuery(null)).toBe('local');
    expect(importSourceFromQuery('unknown')).toBe('local');
  });

  it('validates supported extensions, image type and upload limits', () => {
    expect(isSupportedImportName('产品手册.PDF')).toBe(true);
    expect(isSupportedImportName('notes.md')).toBe(true);
    expect(isSupportedImportName('script.exe')).toBe(false);
    expect(isImageImportName('cover.WEBP')).toBe(true);
    expect(validateImportFile({ name: 'a.txt', size: 1024 })).toBeNull();
    expect(validateImportFile({ name: 'a.exe', size: 10 })).toBe('不支持的文件类型');
    expect(validateImportFile({ name: 'a.txt', size: 20 * 1024 * 1024 + 1 })).toBe(
      '文件大小超过 20 MB',
    );
    expect(validateImportFile({ name: 'a.txt', size: 0 })).toBeNull();
  });

  it('formats sizes using the prototype units and clamps invalid input', () => {
    expect(formatImportSize(0)).toBe('0 B');
    expect(formatImportSize(1280)).toBe('1.3 KB');
    expect(formatImportSize(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(formatImportSize(-1)).toBe('0 B');
    expect(formatImportSize(Number.NaN)).toBe('0 B');
  });

  it('parses http/https URLs line by line, dedupes and reports invalid entries', () => {
    const parsed = parseImportUrls(
      ' https://example.com/a \n\nftp://example.com/b\njavascript:alert(1)\nhttps://example.com/a\nhttps://example.com/b?x=1\n',
    );
    expect(parsed.urls).toEqual(['https://example.com/a', 'https://example.com/b?x=1']);
    expect(parsed.invalid).toEqual(['ftp://example.com/b', 'javascript:alert(1)']);
  });

  it('rejects empty/oversized custom text and duplicate display names', () => {
    expect(validateCustomText('', '正文')).toBe('请输入资料名称');
    expect(validateCustomText('手册', '   ')).toBe('请输入资料内容');
    expect(validateCustomText('a'.repeat(256), '正文')).toBe('资料名称最多 255 个字符');
    expect(validateCustomText('手册', 'x'.repeat(500001))).toBe('资料内容最多 500000 个字符');
    expect(validateCustomText(' 手册 ', '正文')).toBeNull();
  });

  it('keeps server custom-text input strict and trims only the name', () => {
    const parsed = parseCustomTextInput({ name: ' 手册 ', text: ' 正文\n' });
    expect(parsed.name).toBe('手册');
    expect(parsed.text).toBe(' 正文\n');
    expect(parsed.params.chunk_setting_mode).toBe('auto');
    expect(parsed.params.chunk_overlap).toBe(200);
    expect(() => parseCustomTextInput({ name: '手册', text: '   ' })).toThrow('请求参数校验失败');
    expect(() => parseCustomTextInput({ name: '手册', text: '正文', extra: 1 })).toThrow(
      '请求参数校验失败',
    );
    expect(() => parseCustomTextInput({ name: '', text: '正文' })).toThrow('请求参数校验失败');
  });

  it('splits text preview into one chunk per blank-line paragraph', () => {
    const preview = buildPreviewChunks('第一段内容。\n\n第二段内容。\n\n第三段内容。', 1000);
    expect(preview.total).toBe(3);
    expect(preview.chunks.map((chunk) => chunk.q)).toEqual([
      '第一段内容。',
      '第二段内容。',
      '第三段内容。',
    ]);
  });

  it('returns separate preview chunks for blank-line separated blocks when too long', () => {
    const preview = buildPreviewChunks('甲'.repeat(100) + '\n\n' + '乙'.repeat(100), 64);
    expect(preview.total).toBeGreaterThan(1);
    expect(preview.chunks.every((chunk) => chunk.q.length <= 64)).toBe(true);
    expect(preview.chunks[0]?.q[0]).toBe('甲');
    expect(preview.chunks.at(-1)?.q[0]).toBe('乙');
  });

  it('caps preview display at 10 chunks while keeping total', () => {
    const preview = buildPreviewChunks(
      Array.from({ length: 12 }, (_, i) => `第${i}段用于强制独立分块的较长预览内容。\n\n`).join(''),
      12,
    );
    expect(preview.total).toBeGreaterThan(10);
    expect(preview.chunks).toHaveLength(10);
  });

  it('returns an empty preview for whitespace-only input', () => {
    expect(buildPreviewChunks('  \n\n \t ')).toEqual({ total: 0, chunks: [] });
  });

  it('parses server duplicate details and aggregates matches per source row', () => {
    const entries = parseServerDuplicateEntries({
      duplicates: [
        {
          file_index: 0,
          name: '产品使用手册.PDF',
          reasons: ['name'],
          existing_document_id: 'd1',
          existing_name: '产品使用手册.pdf',
        },
        {
          file_index: 0,
          name: '产品使用手册.PDF',
          reasons: ['content', 'name', 'unknown'],
          existing_document_id: 'd2',
          existing_name: '另一份.txt',
        },
        {
          file_index: 1,
          name: 'example.com/dup',
          reasons: ['url'],
          existing_document_id: null,
          existing_name: 'example.com/dup',
        },
        {
          file_index: 2,
          name: 'bad.txt',
          reasons: ['unknown'],
          existing_document_id: 'd3',
          existing_name: 'bad.txt',
        },
      ],
    });
    expect(entries).toEqual([
      {
        fileIndex: 0,
        name: '产品使用手册.PDF',
        reasons: ['name'],
        existingDocumentId: 'd1',
        existingName: '产品使用手册.pdf',
      },
      {
        fileIndex: 0,
        name: '产品使用手册.PDF',
        reasons: ['content', 'name'],
        existingDocumentId: 'd2',
        existingName: '另一份.txt',
      },
      {
        fileIndex: 1,
        name: 'example.com/dup',
        reasons: ['url'],
        existingDocumentId: null,
        existingName: 'example.com/dup',
      },
    ]);
    expect(
      groupServerDuplicates(entries, [
        { id: 'src-1', name: '产品使用手册.PDF' },
        { id: 'src-2', name: 'https://example.com/dup' },
        { id: 'src-3', name: 'unused' },
      ]),
    ).toEqual([
      {
        sourceId: 'src-1',
        sourceName: '产品使用手册.PDF',
        reasons: ['name', 'content'],
        existingNames: ['产品使用手册.pdf', '另一份.txt'],
      },
      {
        sourceId: 'src-2',
        sourceName: 'example.com/dup',
        reasons: ['url'],
        existingNames: ['example.com/dup'],
      },
    ]);
    expect(parseServerDuplicateEntries(null)).toEqual([]);
    expect(parseServerDuplicateEntries({ duplicates: 'oops' })).toEqual([]);
  });

  it('labels server duplicate reasons for local, content and URL conflicts', () => {
    expect(duplicateReasonLabel(['name'])).toBe('同名文件');
    expect(duplicateReasonLabel(['content'])).toBe('相同内容');
    expect(duplicateReasonLabel(['url'])).toBe('相同链接');
    expect(duplicateReasonLabel(['name', 'url'])).toBe('同名文件、相同链接');
    expect(duplicateReasonLabel(['name', 'name'])).toBe('同名文件');
    expect(duplicateReasonLabel([])).toBe('重复资料');
  });

  it('keeps the import whitelist a subset of what the backend accepts (F28 guard)', () => {
    const accepted = new Set(ACCEPTED_UPLOAD_EXTENSIONS);
    const rejected = IMPORT_FORMATS.filter((ext) => !accepted.has(ext.slice(1)));
    expect(rejected).toEqual([]);
    expect(accepted.has('bmp')).toBe(false);
  });

  it('builds step CTA labels for empty, waiting and completed states', () => {
    expect(stepButtonLabel(0, 0, false)).toBe('下一步');
    expect(stepButtonLabel(2, 0, false)).toBe('共 2 个文件 | 下一步');
    expect(stepButtonLabel(3, 3, false)).toBe('共 3 个文件 | 开始上传');
    expect(stepButtonLabel(3, 3, true)).toBe('共 3 个文件 | 完成上传');
  });
});
