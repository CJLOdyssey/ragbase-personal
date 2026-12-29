import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  chunkDocument,
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  normalizeChunkMetadata,
  resolveChunkOptions,
} from '@/lib/ingestion/chunking';
import { cleanExtractedText, stripRepeatedPageMargins } from '@/lib/ingestion/text_cleaning';
import { AppError } from '@/lib/errors/app_error';

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

describe('cleanExtractedText', () => {
  it('normalizes line endings, whitespace, control chars and page markers', () => {
    const raw =
      '\ufeff第一行\r\n\r\n\r\n第 1 页\r\nPage 2 of 5\r\n- 12 -\r\n3 / 8\r\n' +
      '第二行\u0000\u200b  with\u00a0spaces\t\tand  gaps  \r\n\r\n\r\n第三行';
    const cleaned = cleanExtractedText(raw);
    expect(cleaned).toBe('第一行\n\n第二行 with spaces and gaps\n\n第三行');
  });

  it('keeps legitimate numeric content that is not a standalone page marker', () => {
    const cleaned = cleanExtractedText('Chapter 1\n2026\n3 / 8 items\n- 12 - points');
    expect(cleaned).toBe('Chapter 1\n2026\n3 / 8 items\n- 12 - points');
  });

  it('strips repeated running headers and footers from three or more pages', () => {
    const pages = [
      'Annual Report\nPage body one\nConfidential Footer',
      'Annual Report\nPage body two\nConfidential Footer',
      'Annual Report\nPage body three\nConfidential Footer',
    ];
    const stripped = stripRepeatedPageMargins(pages);
    expect(stripped).toEqual(['Page body one', 'Page body two', 'Page body three']);

    const twoPages = ['Header\nOnly one', 'Header\nOnly two'];
    expect(stripRepeatedPageMargins(twoPages)).toEqual(twoPages);
  });
});

describe('resolveChunkOptions', () => {
  it('applies default 1000/64 options and accepts boundaries', () => {
    expect(resolveChunkOptions()).toEqual({
      chunkSize: DEFAULT_CHUNK_SIZE,
      chunkOverlap: DEFAULT_CHUNK_OVERLAP,
    });
    expect(resolveChunkOptions({ chunk_size: 200, chunk_overlap: 0 })).toEqual({
      chunkSize: 200,
      chunkOverlap: 0,
    });
    expect(resolveChunkOptions({ chunk_size: 4000, chunk_overlap: 400 })).toEqual({
      chunkSize: 4000,
      chunkOverlap: 400,
    });
  });

  it.each([
    [{ chunk_size: 199 }, 'chunk_size'],
    [{ chunk_size: 4001 }, 'chunk_size'],
    [{ chunk_size: 200.5 }, 'chunk_size'],
    [{ chunk_overlap: -1 }, 'chunk_overlap'],
    [{ chunk_overlap: 401 }, 'chunk_overlap'],
    [{ chunk_size: 200, chunk_overlap: 200 }, 'chunk_overlap'],
  ])('rejects invalid options %j', (options, field) => {
    try {
      resolveChunkOptions(options);
      throw new Error('expected resolveChunkOptions to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe('VALIDATION_FAILED');
      expect(appError.details).toMatchObject({
        issues: [expect.objectContaining({ field })],
      });
    }
  });
});

describe('chunkDocument', () => {
  it('slices an overlong paragraph with exact 64-char overlap and stable indexes', () => {
    const paragraph = Array.from({ length: 2500 }, (_, index) =>
      String.fromCharCode(97 + (index % 26)),
    ).join('');
    const document = { blocks: [{ text: paragraph, metadata: { page: 2 } }] };
    const chunks = chunkDocument(document);
    expect(chunks.map((chunk) => chunk.chunk_index)).toEqual([0, 1, 2]);
    expect(chunks.map((chunk) => chunk.text.length)).toEqual([1000, 1000, 628]);
    expect(chunks[0]?.text.slice(-64)).toBe(chunks[1]?.text.slice(0, 64));
    expect(chunks[1]?.text.slice(-64)).toBe(chunks[2]?.text.slice(0, 64));
    expect(chunks.every((chunk) => chunk.metadata.page === 2)).toBe(true);
    expect(chunks[0]?.content_hash).toBe(sha256(chunks[0]?.text ?? ''));
    expect(chunkDocument(document)).toEqual(chunks);
  });

  it('packs short paragraphs first and keeps overlap between packed chunks', () => {
    const paragraphs = Array.from(
      { length: 8 },
      (_, index) => `Paragraph ${index} ${'x'.repeat(140)}`,
    );
    const chunks = chunkDocument(
      { blocks: [{ text: paragraphs.join('\n\n'), metadata: { heading: 'Packed' } }] },
      { chunk_size: 500, chunk_overlap: 50 },
    );
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= 500)).toBe(true);
    expect(chunks.every((chunk) => chunk.metadata.heading === 'Packed')).toBe(true);
    for (let index = 1; index < chunks.length; index += 1) {
      const previous = chunks[index - 1];
      const current = chunks[index];
      expect(previous?.text.slice(-50)).toBe(current?.text.slice(0, 50));
    }
    expect(chunks.some((chunk) => chunk.text.includes('Paragraph 0'))).toBe(true);
    expect(chunks[chunks.length - 1]?.text).toContain('Paragraph 7');
  });

  it('does not merge blocks across source metadata boundaries', () => {
    const chunks = chunkDocument({
      blocks: [
        { text: 'First page text', metadata: { page: 1 } },
        { text: 'Second page text', metadata: { page: 2 } },
        { text: 'A slide', metadata: { slide: 4 } },
        { text: 'A sheet row', metadata: { sheet: 'Data' } },
      ],
    });
    expect(chunks.map((chunk) => chunk.metadata)).toEqual([
      { page: 1 },
      { page: 2 },
      { slide: 4 },
      { sheet: 'Data' },
    ]);
    expect(chunks.map((chunk) => chunk.text)).toEqual([
      'First page text',
      'Second page text',
      'A slide',
      'A sheet row',
    ]);
  });

  it('skips empty blocks and supports zero overlap', () => {
    const input = Array.from({ length: 450 }, (_, index) =>
      String.fromCharCode(65 + (index % 26)),
    ).join('');
    const chunks = chunkDocument(
      {
        blocks: [
          { text: '   \n\n\t ', metadata: { page: 1 } },
          { text: input, metadata: { page: 3 } },
        ],
      },
      { chunk_size: 200, chunk_overlap: 0 },
    );
    expect(chunks.map((chunk) => chunk.text.length)).toEqual([200, 200, 50]);
    expect(chunks.map((chunk) => chunk.chunk_index)).toEqual([0, 1, 2]);
    expect(chunks.map((chunk) => chunk.text).join('')).toBe(input);
  });

  it('never splits UTF-16 surrogate pairs', () => {
    const emojiParagraph = '😀'.repeat(400);
    const chunks = chunkDocument(
      { blocks: [{ text: emojiParagraph, metadata: {} }] },
      { chunk_size: 201, chunk_overlap: 64 },
    );
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
      expect(chunk.text).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
      expect(chunk.text.length).toBeLessThanOrEqual(202);
    }
  });
});

describe('chunkDocument 表格与版面区域', () => {
  it('splits tables by data rows and repeats the header on every chunk with row metadata', () => {
    const header = '项目 | 说明 | 上限';
    const rows = [
      `审计日志保留期 | ${'企业版按套餐保留日志记录'.repeat(5)} | 365 天`,
      `回收站保留期 | ${'删除后的文件进入回收站等待清理'.repeat(5)} | 180 天`,
      `单文件大小 | ${'单个上传文件不得超过大小限制'.repeat(5)} | 500 MB`,
      `历史版本数 | ${'同一文件保留的历史修订版本数量'.repeat(5)} | 20 个`,
    ];
    const chunks = chunkDocument(
      {
        blocks: [
          {
            text: [header, ...rows].join('\n'),
            metadata: { page: 1, region: 'table', table_header: ['项目', '说明', '上限'] },
          },
        ],
      },
      { chunk_size: 200, chunk_overlap: 50 },
    );
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= 200)).toBe(true);
    expect(chunks.every((chunk) => chunk.text.startsWith(header))).toBe(true);
    expect(chunks.every((chunk) => chunk.metadata.region === 'table')).toBe(true);
    expect(chunks.every((chunk) => chunk.metadata.page === 1)).toBe(true);
    expect(
      chunks.every((chunk) => chunk.metadata.table_header?.join('|') === '项目|说明|上限'),
    ).toBe(true);
    expect(chunks.map((chunk) => chunk.metadata.table_row_start)).toEqual([1, 3]);
    expect(chunks.map((chunk) => chunk.metadata.table_row_end)).toEqual([2, 4]);
    for (const row of rows) {
      expect(chunks.filter((chunk) => chunk.text.includes(row))).toHaveLength(1);
    }
    // 分块索引连续递增，内容哈希与文本一致
    expect(chunks.map((chunk) => chunk.chunk_index)).toEqual([0, 1]);
    expect(chunks[0]?.content_hash).toBe(sha256(chunks[0]?.text ?? ''));
  });

  it('never cuts a row across chunks even when the remaining budget is too small', () => {
    const header = '字段 | 说明';
    const rows = [
      `甲 | ${'第一行数据'.repeat(1)}${'填充'.repeat(48)}`,
      `乙 | ${'第二行数据'}${'填充'.repeat(48)}`,
    ];
    const chunks = chunkDocument(
      {
        blocks: [
          {
            text: [header, ...rows].join('\n'),
            metadata: { region: 'table', table_header: ['字段', '说明'] },
          },
        ],
      },
      { chunk_size: 200, chunk_overlap: 64 },
    );
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.text).toBe(`${header}\n${rows[0]}`);
    expect(chunks[1]?.text).toBe(`${header}\n${rows[1]}`);
    expect(chunks[0]?.metadata.table_row_start).toBe(1);
    expect(chunks[1]?.metadata.table_row_end).toBe(2);
  });

  it('falls back to cell boundaries when a single table row exceeds the chunk size', () => {
    const header = '编号 | 详细条款';
    const longCell = Array.from({ length: 60 }, (_, index) => `条款${index}`).join('，');
    const row = `1 | ${longCell}`;
    const chunks = chunkDocument(
      {
        blocks: [
          {
            text: [header, row].join('\n'),
            metadata: { region: 'table', table_header: ['编号', '详细条款'] },
          },
        ],
      },
      { chunk_size: 200, chunk_overlap: 0 },
    );
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.text.length <= 200)).toBe(true);
    expect(chunks.every((chunk) => chunk.text.startsWith(header))).toBe(true);
    expect(chunks.every((chunk) => chunk.metadata.table_row_start === 1)).toBe(true);
    expect(chunks.every((chunk) => chunk.metadata.table_row_end === 1)).toBe(true);
    const joined = chunks.map((chunk) => chunk.text.replace(`${header}\n`, '')).join('');
    expect(joined).toContain('条款0');
    expect(joined).toContain('条款59');
    expect(chunks.some((chunk) => chunk.text.split('\n')[1] === '1')).toBe(true);
  });

  it('keeps code and formula blocks as single chunks with their region metadata', () => {
    const chunks = chunkDocument({
      blocks: [
        { text: 'SELECT 1;\nSELECT 2;', metadata: { heading: '运维', region: 'code' } },
        { text: 'E = mc^2', metadata: { heading: '公式', region: 'formula' } },
      ],
    });
    expect(chunks.map((chunk) => chunk.metadata)).toEqual([
      { heading: '运维', region: 'code' },
      { heading: '公式', region: 'formula' },
    ]);
    expect(chunks.map((chunk) => chunk.text)).toEqual(['SELECT 1;\nSELECT 2;', 'E = mc^2']);
  });

  it('merges a short lead-in paragraph that points at the following table into the first table chunk', () => {
    const header = '配额项 | 专业版 | 企业版';
    const chunks = chunkDocument({
      blocks: [
        {
          text: '4.1 套餐配额\n\n各套餐的核心配额如下表。单个文件大小上限在专业版与企业版一致。',
          metadata: { heading: '4.1 套餐配额' },
        },
        {
          text: `${header}\n单文件大小上限 | 1 GB | 1 GB`,
          metadata: {
            heading: '4.1 套餐配额',
            region: 'table',
            table_header: ['配额项', '专业版', '企业版'],
          },
        },
        {
          text: '4.2 其他章节\n\n这里的说明不指向表格，应保持独立。',
          metadata: { heading: '4.2 其他章节' },
        },
      ],
    });
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.metadata.region).toBe('table');
    expect(chunks[0]?.text).toContain('各套餐的核心配额如下表');
    expect(chunks[0]?.text).toContain('单文件大小上限 | 1 GB | 1 GB');
    expect(chunks[0]?.text.startsWith('4.1 套餐配额')).toBe(true);
    expect(chunks[1]?.metadata.region).toBeUndefined();
  });

  it('normalizes unknown regions and invalid row ranges without leaking them', () => {
    expect(
      normalizeChunkMetadata({
        region: 'other' as never,
        table_header: [' 名称 ', '', '值'],
        table_row_start: 0,
        table_row_end: 2,
      }),
    ).toEqual({ table_header: ['名称', '值'] });
    expect(
      normalizeChunkMetadata({
        region: 'table',
        table_header: ['名称', '值'],
        table_row_start: 3,
        table_row_end: 1,
      }),
    ).toEqual({
      region: 'table',
      table_header: ['名称', '值'],
      table_row_start: 3,
      table_row_end: 3,
    });
  });
});
