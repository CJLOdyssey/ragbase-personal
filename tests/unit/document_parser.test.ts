import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDocument } from '@/lib/ingestion/document_parser';
import { AppError } from '@/lib/errors/app_error';
import type { DocumentFormat } from '@/lib/ingestion/file_validation';

const fixturePath = (name: string): string =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

const fixture = (name: string): Promise<Buffer> => readFile(fixturePath(name));

async function expectParseFailure(
  format: DocumentFormat,
  buffer: Buffer,
  reason: string,
): Promise<AppError> {
  try {
    await parseDocument({ format, buffer });
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe('IMPORT_FAILED');
    expect(appError.status).toBe(422);
    expect(appError.details).toMatchObject({ format, reason });
    return appError;
  }
  throw new Error('expected parseDocument to fail');
}

describe('parseDocument text and web formats', () => {
  it('parses UTF-8 text and keeps Chinese content', async () => {
    const parsed = await parseDocument({ format: 'txt', buffer: await fixture('sample.txt') });
    expect(parsed.format).toBe('txt');
    expect(parsed.cleanedText).toContain('Synthetic text document.');
    expect(parsed.cleanedText).toContain('知识库资料解析');
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.blocks[0]?.metadata).toEqual({});
  });

  it('parses Markdown into visible text with heading metadata', async () => {
    const parsed = await parseDocument({ format: 'md', buffer: await fixture('sample.md') });
    expect(parsed.cleanedText).not.toContain('**');
    expect(parsed.cleanedText).not.toContain('# Sample');
    expect(parsed.cleanedText).toContain('Alpha paragraph with bold text and a list:');
    expect(parsed.cleanedText).toContain('- First item');
    expect(parsed.cleanedText).toContain('Name | Value');
    expect(parsed.blocks.some((block) => block.metadata.heading === 'Section One')).toBe(true);
    const tableBlock = parsed.blocks.find((block) => block.metadata.region === 'table');
    expect(tableBlock?.metadata).toMatchObject({
      heading: 'Section One',
      region: 'table',
      table_header: ['Name', 'Value'],
    });
    expect(tableBlock?.text).toBe('Name | Value\nA | 1');
  });

  it('annotates markdown code fences and $$ formula blocks as layout regions', async () => {
    const markdown = [
      '# 运维手册',
      '',
      '正文段落。',
      '',
      '```sql',
      'SELECT retention_days FROM audit_log LIMIT 1;',
      '```',
      '',
      '$$',
      '\\text{保留率} = \\frac{N}{T}',
      '$$',
    ].join('\n');
    const parsed = await parseDocument({ format: 'md', buffer: Buffer.from(markdown, 'utf8') });
    expect(parsed.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: 'SELECT retention_days FROM audit_log LIMIT 1;',
          metadata: expect.objectContaining({ heading: '运维手册', region: 'code' }),
        }),
        expect.objectContaining({
          text: '\\text{保留率} = \\frac{N}{T}',
          metadata: expect.objectContaining({ heading: '运维手册', region: 'formula' }),
        }),
      ]),
    );
  });

  it('parses CSV quoted commas and quoted newlines into table rows', async () => {
    const parsed = await parseDocument({ format: 'csv', buffer: await fixture('sample.csv') });
    expect(parsed.cleanedText).toContain('name | description | value');
    expect(parsed.cleanedText).toContain('Alpha | first, quoted value | 1');
    expect(parsed.cleanedText).toContain('Beta | line one line two | 2');
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.blocks[0]?.metadata).toEqual({
      region: 'table',
      table_header: ['name', 'description', 'value'],
    });
    expect(parsed.blocks[0]?.text).toBe(
      'name | description | value\nAlpha | first, quoted value | 1\nBeta | line one line two | 2',
    );
  });

  it('parses JSON into readable key paths and rejects malformed JSON', async () => {
    const parsed = await parseDocument({ format: 'json', buffer: await fixture('sample.json') });
    expect(parsed.cleanedText).toContain('title: Synthetic JSON');
    expect(parsed.cleanedText).toContain('nested.owner: Parser Test');
    expect(parsed.cleanedText).toContain('nested.active: true');
    expect(parsed.cleanedText).toContain('items[0]: alpha');
    expect(parsed.cleanedText).toContain('count: 2');

    await expectParseFailure('json', Buffer.from('{invalid'), 'corrupt_file');
    await expectParseFailure('json', Buffer.from('{}'), 'empty_content');
  });

  it('extracts visible HTML and ignores script/style/head content', async () => {
    const parsed = await parseDocument({ format: 'html', buffer: await fixture('sample.html') });
    expect(parsed.cleanedText).toContain('HTML Sample');
    expect(parsed.cleanedText).toContain('Visible paragraph with & entity and bold text.');
    expect(parsed.cleanedText).toContain('- First visible item');
    expect(parsed.cleanedText).toContain('Name | Value');
    expect(parsed.cleanedText).toContain('A | 1');
    const tableBlock = parsed.blocks.find((block) => block.metadata.region === 'table');
    expect(tableBlock?.text).toBe('Name | Value\nA | 1');
    expect(tableBlock?.metadata).toMatchObject({
      heading: 'HTML Sample',
      region: 'table',
      table_header: ['Name', 'Value'],
    });
    expect(parsed.cleanedText).not.toContain('__shouldNotExtract');
    expect(parsed.cleanedText).not.toContain('color: red');
    expect(parsed.cleanedText).not.toContain('noscript should not extract');
    expect(parsed.cleanedText).not.toContain('Hidden head title');
    expect(parsed.cleanedText).not.toContain('onerror');
    expect(parsed.blocks.some((block) => block.metadata.heading === 'HTML Sample')).toBe(true);
  });

  it('scopes html parsing by css selector and fails loudly when it matches nothing (F26)', async () => {
    const html = [
      '<!doctype html><html><head><title>页面标题</title></head><body>',
      '<nav><p>导航链接文字</p></nav>',
      '<main><div class="content"><div id="document"><h1>正文标题</h1>',
      '<p>正文段落甲，应当被抽取。</p></div></div></main>',
      '<script>var leaked = "脚本内容不应出现";</script>',
      '</body></html>',
    ].join('');
    const buffer = Buffer.from(html, 'utf8');
    const scoped = await parseDocument({
      format: 'html',
      buffer,
      htmlSelector: 'body .content #document',
    });
    expect(scoped.cleanedText).toContain('正文段落甲');
    expect(scoped.cleanedText).not.toContain('导航链接文字');
    expect(scoped.cleanedText).not.toContain('脚本内容不应出现');

    const compound = await parseDocument({
      format: 'html',
      buffer,
      htmlSelector: 'main div.content',
    });
    expect(compound.cleanedText).toContain('正文段落甲');

    await expect(
      parseDocument({ format: 'html', buffer, htmlSelector: '#not-exist .inner' }),
    ).rejects.toThrowError(/未匹配到元素/);
  });
});

describe('parseDocument binary formats', () => {
  it('parses PDF text with 1-based page metadata', async () => {
    const parsed = await parseDocument({ format: 'pdf', buffer: await fixture('sample.pdf') });
    expect(parsed.blocks).toHaveLength(2);
    expect(parsed.blocks[0]).toMatchObject({
      metadata: { page: 1 },
      text: expect.stringContaining('Synthetic PDF page one.'),
    });
    expect(parsed.blocks[1]).toMatchObject({
      metadata: { page: 2 },
      text: expect.stringContaining('Synthetic PDF page two.'),
    });
  });

  it('parses DOCX through mammoth and preserves headings/tables', async () => {
    const parsed = await parseDocument({ format: 'docx', buffer: await fixture('sample.docx') });
    expect(parsed.cleanedText).toContain('Sample Document');
    expect(parsed.cleanedText).toContain('Alpha paragraph with bold text and a list:');
    expect(parsed.cleanedText).toContain('- First item');
    expect(parsed.cleanedText).toContain('Name | Value');
    expect(parsed.blocks.some((block) => block.metadata.heading === 'Section One')).toBe(true);
  });

  it('parses PPTX with slide metadata and table rows', async () => {
    const parsed = await parseDocument({ format: 'pptx', buffer: await fixture('sample.pptx') });
    expect(parsed.blocks.length).toBeGreaterThanOrEqual(3);
    expect(parsed.blocks[0]?.metadata).toEqual({ slide: 1 });
    expect(parsed.cleanedText).toContain('Sample Document');
    expect(parsed.cleanedText).toContain('- First item');
    expect(parsed.cleanedText).toContain('Name | Value');
    expect(parsed.blocks.some((block) => block.metadata.slide === 3)).toBe(true);
  });

  it('parses XLSX with sheet metadata', async () => {
    const parsed = await parseDocument({ format: 'xlsx', buffer: await fixture('sample.xlsx') });
    expect(parsed.blocks).toHaveLength(2);
    expect(parsed.blocks[0]?.metadata).toEqual({
      sheet: 'Section One',
      region: 'table',
      table_header: ['Name', 'Value'],
    });
    expect(parsed.blocks[0]?.text).toContain('Name | Value');
    expect(parsed.blocks[0]?.text).toContain('A | 1');
    expect(parsed.blocks[1]?.metadata).toEqual({ sheet: 'Text' });
    expect(parsed.blocks[1]?.text).toContain('Sample Document');
  });
});

describe('parseDocument failures', () => {
  it('rejects empty, whitespace-only and invalid UTF-8 text with identifiable errors', async () => {
    await expectParseFailure('txt', await fixture('empty.txt'), 'empty_content');
    await expectParseFailure('txt', Buffer.alloc(0), 'empty_content');
    const error = await expectParseFailure(
      'txt',
      await fixture('invalid_utf8.txt'),
      'invalid_encoding',
    );
    expect(error.message).toContain('UTF-8');
  });

  it('maps corrupt PDF, DOCX and XLSX to IMPORT_FAILED without leaking internals', async () => {
    const pdf = await expectParseFailure('pdf', await fixture('corrupt.pdf'), 'corrupt_file');
    expect(pdf.message).not.toContain('%%PDF');
    const docx = await expectParseFailure('docx', await fixture('corrupt.docx'), 'corrupt_file');
    expect(docx.message).not.toContain('PK');
    const xlsx = await expectParseFailure('xlsx', await fixture('corrupt.xlsx'), 'corrupt_file');
    expect(xlsx.message).not.toContain('PK');
  });

  it('rejects image formats as archive-only instead of fabricating text', async () => {
    await expectParseFailure('png', Buffer.from('not text'), 'unsupported_format');
  });
});
