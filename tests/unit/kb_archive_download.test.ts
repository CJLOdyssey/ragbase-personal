import { describe, expect, it } from 'vitest';
import {
  formatDocumentArchiveFilename,
  reserveUniqueArchiveName,
  sanitizeArchivePathSegment,
} from '@/lib/ingestion/archive_path';
import {
  parseBatchDocumentDownloadInput,
  parseDocumentArchiveTicketQuery,
} from '@/lib/ingestion/validation';
import { buildStoreZip } from '@/lib/export/zip';

interface ParsedZipEntry {
  name: string;
  data: Buffer;
}

function parseStoreZip(buffer: Buffer): ParsedZipEntry[] {
  const entries: ParsedZipEntry[] = [];
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const dataStart = offset + 30 + nameLength + extraLength;
    const data = buffer.subarray(dataStart, dataStart + size);
    entries.push({ name, data });
    expect(method).toBe(0);
    offset = dataStart + size;
  }
  return entries;
}

describe('T86 批量下载归档路径与 ZIP 构建', () => {
  it('清洗路径段并规避空名/穿越/Windows 保留名', () => {
    expect(sanitizeArchivePathSegment('资料/2027:汇总')).toBe('资料_2027_汇总');
    expect(sanitizeArchivePathSegment('..')).toBe('untitled');
    expect(sanitizeArchivePathSegment('  .  ')).toBe('untitled');
    expect(sanitizeArchivePathSegment('CON.txt')).toBe('_CON.txt');
    expect(sanitizeArchivePathSegment('  a   b  ')).toBe('a b');
    expect(sanitizeArchivePathSegment('x'.repeat(200)).length).toBe(120);
  });

  it('同目录重名按大小写不敏感追加 (1)/(2) 并保留扩展名', () => {
    const used = new Set<string>();
    expect(reserveUniqueArchiveName('报告.pdf', used)).toBe('报告.pdf');
    expect(reserveUniqueArchiveName('报告.pdf', used)).toBe('报告(1).pdf');
    expect(reserveUniqueArchiveName('报告.PDF', used)).toBe('报告(2).PDF');
    expect(reserveUniqueArchiveName('Readme.MD', used)).toBe('Readme.MD');
    expect(reserveUniqueArchiveName('readme.md', used)).toBe('readme(1).md');
    expect(reserveUniqueArchiveName('无后缀', used)).toBe('无后缀');
    expect(reserveUniqueArchiveName('无后缀', used)).toBe('无后缀(1)');
  });

  it('归档文件名按东八区时间生成且带 zip 扩展名', () => {
    const name = formatDocumentArchiveFilename('测试/知识库', new Date('2027-01-01T06:05:00Z'));
    expect(name).toBe('测试_知识库_20270101_1405.zip');
  });

  it('store-only ZIP 保留 UTF-8 中文目录/文件名与原始字节', () => {
    const zip = buildStoreZip([
      { name: '测试库/', data: Buffer.alloc(0) },
      { name: '测试库/资料夹/', data: Buffer.alloc(0) },
      { name: '测试库/资料夹/报告(1).pdf', data: Buffer.from('%PDF-1.7 test payload') },
    ]);
    const entries = parseStoreZip(zip);
    expect(entries.map((entry) => entry.name)).toEqual([
      '测试库/',
      '测试库/资料夹/',
      '测试库/资料夹/报告(1).pdf',
    ]);
    expect(entries[2]?.data.toString('utf8')).toBe('%PDF-1.7 test payload');
  });

  it('批量下载请求体/凭证参数严格校验', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const id2 = '22222222-2222-4222-8222-222222222222';
    expect(parseBatchDocumentDownloadInput({ ids: [id, id2] })).toEqual({ ids: [id, id2] });
    expect(() => parseBatchDocumentDownloadInput({ ids: [] })).toThrow();
    expect(() => parseBatchDocumentDownloadInput({ ids: [id, id] })).toThrow();
    expect(() => parseBatchDocumentDownloadInput({ ids: [id], action: 'delete' })).toThrow();
    expect(() => parseBatchDocumentDownloadInput('x')).toThrow();
    expect(
      parseDocumentArchiveTicketQuery(
        new URL('https://example.test/api/v1/documents/batch-download?ticket=abcdefghijklmnop'),
      ),
    ).toBe('abcdefghijklmnop');
    expect(() =>
      parseDocumentArchiveTicketQuery(new URL('https://example.test/x?ticket=short')),
    ).toThrow();
    expect(() =>
      parseDocumentArchiveTicketQuery(
        new URL('https://example.test/x?ticket=bad%20ticket%20value'),
      ),
    ).toThrow();
  });
});
