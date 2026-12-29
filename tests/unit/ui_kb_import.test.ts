import { describe, expect, it } from 'vitest';
import {
  buildPreviewChunks,
  detectImportDuplicates,
  duplicatePolicyForItem,
  formatImportSize,
  IMPORT_FORMATS,
  importSourceFromQuery,
  isImageImportName,
  isSupportedImportName,
  parseImportUrls,
  stepButtonLabel,
  validateCustomText,
  validateImportFile,
} from '@/lib/ui/kb_import';
import { ACCEPTED_UPLOAD_EXTENSIONS } from '@/lib/ingestion/file_validation';
import { parseCustomTextInput } from '@/lib/ingestion/validation';

describe('kb import pure helpers', () => {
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

  it('detects duplicate names case-insensitively and skips repeated hits', () => {
    const duplicates = detectImportDuplicates(
      ['产品使用手册.PDF', '其他.txt', '产品使用手册.pdf'],
      [
        { id: 'd1', name: '产品使用手册.pdf' },
        { id: 'd2', name: '另一份.txt' },
      ],
    );
    expect(duplicates).toEqual([
      {
        sourceName: '产品使用手册.PDF',
        existingId: 'd1',
        existingName: '产品使用手册.pdf',
        reason: 'name',
      },
    ]);
  });

  it('maps a per-file duplicate choice to an upload policy value', () => {
    expect(duplicatePolicyForItem(null, false)).toBe('reject');
    expect(duplicatePolicyForItem(null, true)).toBe('keep');
    expect(duplicatePolicyForItem('skip', true)).toBe('skip');
    expect(duplicatePolicyForItem('overwrite', true)).toBe('overwrite');
    expect(duplicatePolicyForItem('keep', false)).toBe('keep');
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
