import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import { sanitizeUploadFileName, validateUploadBuffer } from '@/lib/ingestion/file_validation';
import {
  parseBatchDocumentInput,
  parseChunkListQuery,
  parseDocumentListQuery,
  parseIdempotencyKey,
  parseReindexDocumentInput,
  parseUpdateChunkPatch,
  parseUpdateDocumentPatch,
  parseUploadForm,
} from '@/lib/ingestion/validation';

const LIMITS = { maxFileBytes: 1024, maxImageBytes: 512 };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = Buffer.from('RIFF0000WEBP', 'ascii');
const GIF = Buffer.from('GIF89a', 'ascii');
const DOCX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('word/document.xml'),
]);
const PPTX = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('ppt/presentation.xml'),
]);
const XLSX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('xl/workbook.xml')]);

function expectAppError(fn: () => unknown, code: string, status: number): AppError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe(code);
    expect(appError.status).toBe(status);
    return appError;
  }
  throw new Error('Expected AppError');
}

function uploadForm(fields: Array<[string, string | File]>): FormData {
  const form = new FormData();
  for (const [key, value] of fields) {
    form.append(key, value);
  }
  return form;
}

describe('upload filename and buffer validation', () => {
  it('sanitizes names, detects formats and hashes bytes deterministically', () => {
    expect(sanitizeUploadFileName('C:\\fakepath\\产品手册.PDF')).toBe('产品手册.PDF');
    expect(sanitizeUploadFileName('../../notes.md')).toBe('notes.md');
    expectAppError(() => sanitizeUploadFileName('   '), 'VALIDATION_FAILED', 400);
    expectAppError(() => sanitizeUploadFileName('no-extension'), 'DOCUMENT_TYPE_UNSUPPORTED', 415);

    const pdf = validateUploadBuffer({
      name: 'manual.pdf',
      buffer: Buffer.from('%PDF-1.7 content'),
      limits: LIMITS,
    });
    expect(pdf).toMatchObject({
      name: 'manual.pdf',
      format: 'pdf',
      docType: 'document',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 16,
    });
    expect(pdf.contentHash).toMatch(/^[0-9a-f]{64}$/);

    expect(validateUploadBuffer({ name: 'a.docx', buffer: DOCX, limits: LIMITS }).format).toBe(
      'docx',
    );
    expect(validateUploadBuffer({ name: 'a.pptx', buffer: PPTX, limits: LIMITS }).format).toBe(
      'pptx',
    );
    expect(validateUploadBuffer({ name: 'a.xlsx', buffer: XLSX, limits: LIMITS }).format).toBe(
      'xlsx',
    );
    expect(
      validateUploadBuffer({ name: 'a.markdown', buffer: Buffer.from('# 标题'), limits: LIMITS }),
    ).toMatchObject({
      format: 'md',
      extension: 'md',
      mimeType: 'text/markdown',
    });
    expect(
      validateUploadBuffer({ name: 'a.htm', buffer: Buffer.from('<p>x</p>'), limits: LIMITS })
        .format,
    ).toBe('html');
    expect(validateUploadBuffer({ name: 'a.jpeg', buffer: JPG, limits: LIMITS })).toMatchObject({
      format: 'jpg',
      extension: 'jpg',
      docType: 'image',
      mimeType: 'image/jpeg',
    });
    expect(validateUploadBuffer({ name: 'a.png', buffer: PNG, limits: LIMITS }).format).toBe('png');
    expect(validateUploadBuffer({ name: 'a.webp', buffer: WEBP, limits: LIMITS }).format).toBe(
      'webp',
    );
    expect(validateUploadBuffer({ name: 'a.gif', buffer: GIF, limits: LIMITS }).format).toBe('gif');
  });

  it('rejects mismatched magic, binary text, unsupported extensions and size overflow', () => {
    expectAppError(
      () =>
        validateUploadBuffer({
          name: 'fake.pdf',
          buffer: Buffer.from('MZ executable'),
          limits: LIMITS,
        }),
      'DOCUMENT_TYPE_UNSUPPORTED',
      415,
    );
    expectAppError(
      () =>
        validateUploadBuffer({
          name: 'fake.docx',
          buffer: Buffer.from('not a zip'),
          limits: LIMITS,
        }),
      'DOCUMENT_TYPE_UNSUPPORTED',
      415,
    );
    expectAppError(
      () =>
        validateUploadBuffer({
          name: 'fake.txt',
          buffer: Buffer.from([0x61, 0x00, 0x62]),
          limits: LIMITS,
        }),
      'DOCUMENT_TYPE_UNSUPPORTED',
      415,
    );
    expectAppError(
      () =>
        validateUploadBuffer({
          name: 'bad.txt',
          buffer: Buffer.from([0xff, 0xfe, 0xfd]),
          limits: LIMITS,
        }),
      'DOCUMENT_TYPE_UNSUPPORTED',
      415,
    );
    expectAppError(
      () =>
        validateUploadBuffer({ name: 'script.exe', buffer: Buffer.from('text'), limits: LIMITS }),
      'DOCUMENT_TYPE_UNSUPPORTED',
      415,
    );

    const exactLimit = validateUploadBuffer({
      name: 'limit.txt',
      buffer: Buffer.alloc(1024, 0x61),
      limits: LIMITS,
    });
    expect(exactLimit.sizeBytes).toBe(1024);
    const oversizedText = expectAppError(
      () =>
        validateUploadBuffer({
          name: 'over.txt',
          buffer: Buffer.alloc(1025, 0x61),
          limits: LIMITS,
        }),
      'DOCUMENT_TOO_LARGE',
      413,
    );
    expect(oversizedText.details).toMatchObject({ resource: 'file_size', size_bytes: 1025 });

    validateUploadBuffer({
      name: 'small.png',
      buffer: Buffer.concat([PNG, Buffer.alloc(512 - PNG.length)]),
      limits: LIMITS,
    });
    expectAppError(
      () =>
        validateUploadBuffer({
          name: 'large.png',
          buffer: Buffer.concat([PNG, Buffer.alloc(512)]),
          limits: LIMITS,
        }),
      'DOCUMENT_TOO_LARGE',
      413,
    );
  });
});

describe('upload form, query, patch and batch validation', () => {
  const formConfig = { maxFilesPerImport: 2, defaultChunkSize: 1000, defaultChunkOverlap: 64 };

  it('parses multipart fields, applies defaults and rejects unknown or repeated fields', () => {
    const fileA = new File(['hello'], 'a.txt', { type: 'text/plain' });
    const parsed = parseUploadForm(uploadForm([['files', fileA]]), formConfig);
    expect(parsed.files).toHaveLength(1);
    expect(parsed).toMatchObject({
      chunk_size: 1000,
      chunk_overlap: 200,
      duplicate_policy: 'reject',
    });
    expect('collection_id' in parsed).toBe(false);

    const fileB = new File(['world'], 'b.md', { type: 'text/markdown' });
    const detailed = parseUploadForm(
      uploadForm([
        ['files', fileA],
        ['files', fileB],
        ['collection_id', ''],
        ['chunk_size', '512'],
        ['chunk_overlap', '64'],
        ['duplicate_policy', 'overwrite'],
      ]),
      formConfig,
    );
    expect(detailed.collection_id).toBeNull();
    expect(detailed.chunk_size).toBe(512);
    expect(detailed.duplicate_policy).toBe('overwrite');

    expect(
      expectAppError(
        () =>
          parseUploadForm(
            uploadForm([
              ['unknown', 'x'],
              ['files', fileA],
            ]),
            formConfig,
          ),
        'VALIDATION_FAILED',
        400,
      ).details,
    ).toBeDefined();
    expectAppError(
      () =>
        parseUploadForm(
          uploadForm([
            ['chunk_size', '1000'],
            ['chunk_size', '1200'],
            ['files', fileA],
          ]),
          formConfig,
        ),
      'VALIDATION_FAILED',
      400,
    );
    const tooMany = expectAppError(
      () =>
        parseUploadForm(
          uploadForm([
            ['files', fileA],
            ['files', new File(['2'], 'b.txt')],
            ['files', new File(['3'], 'c.txt')],
          ]),
          formConfig,
        ),
      'DOCUMENT_QUOTA_EXCEEDED',
      409,
    );
    expect(tooMany.details).toMatchObject({ resource: 'files_per_import', limit: 2, requested: 3 });
    expectAppError(
      () =>
        parseUploadForm(
          uploadForm([
            ['collection_id', 'bad'],
            ['files', fileA],
          ]),
          formConfig,
        ),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () =>
        parseUploadForm(
          uploadForm([
            ['chunk_size', '100'],
            ['files', fileA],
          ]),
          formConfig,
        ),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () =>
        parseUploadForm(
          uploadForm([
            ['chunk_size', '500'],
            ['chunk_overlap', '500'],
            ['files', fileA],
          ]),
          formConfig,
        ),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () =>
        parseUploadForm(
          uploadForm([
            ['duplicate_policy', 'replace'],
            ['files', fileA],
          ]),
          formConfig,
        ),
      'VALIDATION_FAILED',
      400,
    );
    expect(parseIdempotencyKey(null)).toBeNull();
    expect(parseIdempotencyKey(' abc ')).toBe('abc');
    expectAppError(() => parseIdempotencyKey('   '), 'VALIDATION_FAILED', 400);
    expectAppError(() => parseIdempotencyKey('a'.repeat(129)), 'VALIDATION_FAILED', 400);
  });

  it('validates query filters, patch bodies and action-specific batch payloads', () => {
    const parsedQuery = parseDocumentListQuery(
      new URL(
        'http://localhost/api/v1/documents?page=2&page_size=10&q=report&status=indexed&format=pdf&kb_id=11111111-1111-4111-8111-111111111111&updated_after=2026-12-15T00%3A00%3A00.000Z',
      ),
    );
    expect(parsedQuery).toEqual({
      page: 2,
      page_size: 10,
      q: 'report',
      kb_id: '11111111-1111-4111-8111-111111111111',
      collection_id: undefined,
      status: 'indexed',
      no_index: false,
      format: 'pdf',
      updated_after: new Date('2026-12-15T00:00:00.000Z'),
      sort: 'updated_desc',
    });
    expect(parsedQuery).not.toHaveProperty('tag');
    expectAppError(
      () => parseDocumentListQuery(new URL('http://localhost/api/v1/documents?sort=bogus')),
      'VALIDATION_FAILED',
      400,
    );
    expect(
      parseDocumentListQuery(new URL('http://localhost/api/v1/documents?status=none')),
    ).toMatchObject({ status: null, no_index: true, updated_after: null });
    expectAppError(
      () =>
        parseDocumentListQuery(new URL('http://localhost/api/v1/documents?updated_after=bad-date')),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseDocumentListQuery(new URL('http://localhost/api/v1/documents?page=0')),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseDocumentListQuery(new URL('http://localhost/api/v1/documents?status=queued')),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseDocumentListQuery(new URL('http://localhost/api/v1/documents?format=exe')),
      'VALIDATION_FAILED',
      400,
    );
    // 无入口的 tag 查询参数已下线：不再解析、校验或产出过滤字段。
    expect(
      parseDocumentListQuery(new URL(`http://localhost/api/v1/documents?tag=${'x'.repeat(51)}`)),
    ).toEqual(parseDocumentListQuery(new URL('http://localhost/api/v1/documents')));

    const patch = parseUpdateDocumentPatch({
      name: '  新名字.md  ',
      tags: ['A', 'A', 'B'],
      is_disabled: true,
    });
    expect(patch).toEqual({ name: '新名字.md', tags: ['A', 'B'], is_disabled: true });
    expectAppError(() => parseUpdateDocumentPatch({}), 'VALIDATION_FAILED', 400);
    expectAppError(() => parseUpdateDocumentPatch({ user_id: 'x' }), 'VALIDATION_FAILED', 400);
    expectAppError(() => parseUpdateDocumentPatch({ tags: [''] }), 'VALIDATION_FAILED', 400);

    const idA = '11111111-1111-4111-8111-111111111111';
    const idB = '22222222-2222-4222-8222-222222222222';
    const col = '33333333-3333-4333-8333-333333333333';
    expect(parseBatchDocumentInput({ ids: [idA, idB], action: 'delete' })).toEqual({
      ids: [idA, idB],
      action: 'delete',
    });
    expect(
      parseBatchDocumentInput({ ids: [idA], action: 'move', collection_id: col }).collection_id,
    ).toBe(col);
    expect(
      parseBatchDocumentInput({ ids: [idA], action: 'move', collection_id: null }).collection_id,
    ).toBeNull();
    expectAppError(
      () => parseBatchDocumentInput({ ids: [idA, idA], action: 'delete' }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseBatchDocumentInput({ ids: [idA], action: 'move' }),
      'VALIDATION_FAILED',
      400,
    );
    // 无入口的批量标签读写已下线：标签动作与 tags 字段一律按非法负载拒绝。
    expectAppError(
      () => parseBatchDocumentInput({ ids: [idA], action: 'add_tags', tags: ['A'] }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseBatchDocumentInput({ ids: [idA], action: 'remove_tags', tags: ['A'] }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseBatchDocumentInput({ ids: [idA], action: 'delete', tags: ['A'] }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseBatchDocumentInput({ ids: [idA], action: 'move', collection_id: col, tags: [] }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () =>
        parseBatchDocumentInput({ ids: Array.from({ length: 101 }, () => idA), action: 'delete' }),
      'VALIDATION_FAILED',
      400,
    );
  });
});

describe('chunk edit and reindex input validation', () => {
  it('validates pagination, patch bodies and reindex chunk options', () => {
    expect(parseChunkListQuery(new URL('http://localhost/chunks'))).toEqual({
      page: 1,
      page_size: 20,
      q: null,
      focus_chunk_id: null,
    });
    expect(parseChunkListQuery(new URL('http://localhost/chunks?page=2&page_size=100'))).toEqual({
      page: 2,
      page_size: 100,
      q: null,
      focus_chunk_id: null,
    });
    expect(
      parseChunkListQuery(
        new URL(
          'http://localhost/chunks?q=%20%E5%88%86%E5%9D%97%E6%90%9C%E7%B4%A2%20&focus_chunk_id=AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
        ),
      ),
    ).toEqual({
      page: 1,
      page_size: 20,
      q: '分块搜索',
      focus_chunk_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    expect(parseChunkListQuery(new URL('http://localhost/chunks?q=%20%20'))).toEqual({
      page: 1,
      page_size: 20,
      q: null,
      focus_chunk_id: null,
    });
    expectAppError(
      () => parseChunkListQuery(new URL('http://localhost/chunks?page=0')),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseChunkListQuery(new URL('http://localhost/chunks?page_size=101')),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseChunkListQuery(new URL(`http://localhost/chunks?q=${'关'.repeat(81)}`)),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseChunkListQuery(new URL('http://localhost/chunks?focus_chunk_id=not-a-uuid')),
      'VALIDATION_FAILED',
      400,
    );

    expect(
      parseUpdateChunkPatch({
        text: '  新的分块文本  ',
        enabled: false,
        tags: ['校对', '校对', '重点'],
      }),
    ).toEqual({ text: '新的分块文本', enabled: false, tags: ['校对', '重点'] });
    expect(parseUpdateChunkPatch({ enabled: true })).toEqual({ enabled: true });
    expectAppError(() => parseUpdateChunkPatch({}), 'VALIDATION_FAILED', 400);
    expectAppError(() => parseUpdateChunkPatch({ text: '   ' }), 'VALIDATION_FAILED', 400);
    expectAppError(
      () => parseUpdateChunkPatch({ text: 'x'.repeat(10_001) }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseUpdateChunkPatch({ index_status: 'indexed' }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(() => parseUpdateChunkPatch({ tags: [''] }), 'VALIDATION_FAILED', 400);
    expectAppError(() => parseUpdateChunkPatch('no'), 'VALIDATION_FAILED', 400);

    const defaultReindex = parseReindexDocumentInput({});
    expect(defaultReindex.chunk_size).toBe(1000);
    expect(defaultReindex.chunk_overlap).toBe(200);
    expect(defaultReindex.params.training_type).toBe('chunk');
    expect(defaultReindex.params.chunk_setting_mode).toBe('auto');
    expect(parseReindexDocumentInput({ chunk_size: 400, chunk_overlap: 20 })).toMatchObject({
      chunk_size: 400,
      chunk_overlap: 20,
      params: { chunk_size: 400, chunk_overlap: 20, chunk_setting_mode: 'custom' },
    });
    expect(parseReindexDocumentInput({ chunk_size: 200, chunk_overlap: 0 })).toMatchObject({
      chunk_size: 200,
      chunk_overlap: 0,
      params: { chunk_size: 200, chunk_overlap: 0 },
    });
    expectAppError(() => parseReindexDocumentInput({ chunk_size: 199 }), 'VALIDATION_FAILED', 400);
    expectAppError(() => parseReindexDocumentInput({ chunk_size: 4001 }), 'VALIDATION_FAILED', 400);
    expectAppError(
      () => parseReindexDocumentInput({ chunk_overlap: 401 }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseReindexDocumentInput({ chunk_size: 300, chunk_overlap: 300 }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseReindexDocumentInput({ chunk_size: 300.5 }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseReindexDocumentInput({ chunk_size: 300, extra: true }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(() => parseReindexDocumentInput(null), 'VALIDATION_FAILED', 400);
  });
});
