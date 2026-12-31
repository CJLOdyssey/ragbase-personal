import { describe, expect, it } from 'vitest';
import { DEFAULT_CHUNK_SIZE } from '@/lib/ingestion/chunking';
import { defaultChunkOverlap } from '@/lib/shared/import_params';
import {
  MAX_CHUNK_OVERLAP,
  MAX_CHUNK_SIZE,
  MIN_CHUNK_SIZE,
  parseCustomTextInput,
  parseImportUrlInput,
} from '@/lib/ingestion/validation';
import { buildCustomTextRequestHash } from '@/lib/ingestion/custom_text';
import { buildImportUrlRequestHash } from '@/lib/ingestion/url_import';
import {
  IMPORT_DEFAULT_CHUNK_OVERLAP,
  IMPORT_DEFAULT_CHUNK_SIZE,
  IMPORT_MAX_CHUNK_SIZE,
  IMPORT_MAX_URLS,
  IMPORT_MIN_CHUNK_SIZE,
} from '@/lib/ui/kb_import';

describe('import chunk parameters (P02)', () => {
  it('keeps the client overlap default and size range equal to the server boundary', () => {
    expect(IMPORT_DEFAULT_CHUNK_OVERLAP).toBe(defaultChunkOverlap(DEFAULT_CHUNK_SIZE));
    // 前端输入框的 min/max 直接引这三个常量，越界不再「界面放行 → 提交 400」。
    expect(IMPORT_MIN_CHUNK_SIZE).toBe(MIN_CHUNK_SIZE);
    expect(IMPORT_MAX_CHUNK_SIZE).toBe(MAX_CHUNK_SIZE);
    expect(IMPORT_DEFAULT_CHUNK_SIZE).toBe(DEFAULT_CHUNK_SIZE);
  });

  it('passes explicit chunk parameters through url import', () => {
    const parsed = parseImportUrlInput({
      urls: ['https://example.com/a'],
      chunk_size: 800,
      chunk_overlap: 80,
    });
    expect(parsed.urls).toEqual(['https://example.com/a']);
    expect(parsed.params.chunk_size).toBe(800);
    expect(parsed.params.chunk_overlap).toBe(80);
    expect(parsed.duplicatePolicy).toBe('reject');
    expect(
      parseImportUrlInput({
        urls: ['https://example.com/b'],
        duplicate_policy: 'overwrite',
      }).duplicatePolicy,
    ).toBe('overwrite');
    expect(() =>
      parseImportUrlInput({ urls: ['https://example.com/c'], duplicate_policy: 'bad' }),
    ).toThrow();
  });

  it('passes explicit chunk parameters through custom text import', () => {
    const parsed = parseCustomTextInput({ name: 'notes', text: '正文', chunk_size: 2000 });
    expect(parsed.params.chunk_size).toBe(2000);
    // R01：custom 模式只给 chunk_size 时按 FastGPT 20% 对齐（2000 → 400）。
    expect(parsed.params.chunk_overlap).toBe(400);
    expect(parsed.duplicatePolicy).toBe('reject');
    expect(
      parseCustomTextInput({ name: 'notes', text: '正文2', duplicate_policy: 'keep' })
        .duplicatePolicy,
    ).toBe('keep');
    expect(() =>
      parseCustomTextInput({ name: 'notes', text: '正文3', duplicate_policy: 'bad' }),
    ).toThrow();
  });

  it('rejects out-of-range and contradictory chunk parameters', () => {
    expect(() =>
      parseImportUrlInput({ urls: ['https://example.com'], chunk_size: MIN_CHUNK_SIZE - 1 }),
    ).toThrow();
    expect(() =>
      parseImportUrlInput({ urls: ['https://example.com'], chunk_size: MAX_CHUNK_SIZE + 1 }),
    ).toThrow();
    expect(() =>
      parseCustomTextInput({ name: 'n', text: 'x', chunk_overlap: MAX_CHUNK_OVERLAP + 1 }),
    ).toThrow();
    expect(() =>
      parseCustomTextInput({ name: 'n', text: 'x', chunk_size: 500, chunk_overlap: 500 }),
    ).toThrow();
  });

  it('folds chunk parameters into the idempotency fingerprint', () => {
    const base = { kbId: 'kb_1', urls: ['https://example.com'], selector: undefined };
    expect(buildImportUrlRequestHash({ ...base, chunkSize: 500 })).not.toBe(
      buildImportUrlRequestHash({ ...base, chunkSize: 1000 }),
    );
    const text = { kbId: 'kb_1', name: 'n', text: 'body' };
    expect(buildCustomTextRequestHash({ ...text, chunkOverlap: 64 })).not.toBe(
      buildCustomTextRequestHash({ ...text, chunkOverlap: 128 }),
    );
    expect(buildImportUrlRequestHash(base)).toBe(
      buildImportUrlRequestHash({ ...base, duplicatePolicy: 'reject' }),
    );
    expect(buildImportUrlRequestHash({ ...base, duplicatePolicy: 'skip' })).not.toBe(
      buildImportUrlRequestHash({ ...base, duplicatePolicy: 'reject' }),
    );
    expect(buildCustomTextRequestHash({ ...text, duplicatePolicy: 'overwrite' })).not.toBe(
      buildCustomTextRequestHash({ ...text, duplicatePolicy: 'reject' }),
    );
    expect(DEFAULT_CHUNK_SIZE).toBeGreaterThan(MIN_CHUNK_SIZE - 1);
    expect(IMPORT_MAX_URLS).toBeGreaterThan(0);
  });
});
