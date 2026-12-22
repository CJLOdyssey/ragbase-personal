import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import {
  deriveUrlDocumentName,
  isForbiddenIpAddress,
  normalizeHttpUrl,
} from '@/lib/ingestion/url_policy';
import { parseImportUrlInput } from '@/lib/ingestion/validation';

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

describe('SSRF IP classification', () => {
  it('blocks private, loopback, link-local, metadata, CGNAT and reserved IPv4/IPv6 ranges', () => {
    const forbidden = [
      '0.0.0.0',
      '10.0.0.1',
      '100.100.100.200',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.0.0.10',
      '192.0.2.10',
      '192.88.99.1',
      '192.168.1.1',
      '198.18.0.1',
      '198.51.100.10',
      '203.0.113.10',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      'fc00::1',
      'fd00:ec2::254',
      'fe80::1',
      'fec0::1',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '64:ff9b::10.0.0.1',
      '2001:db8::1',
      '2002:7f00:1::',
      '2001::1',
    ];
    for (const address of forbidden) {
      expect(isForbiddenIpAddress(address), address).toBe(true);
    }
  });

  it('allows globally routable public IPv4 and IPv6 addresses', () => {
    const allowed = [
      '8.8.8.8',
      '1.1.1.1',
      '93.184.216.34',
      '2606:4700:4700::1111',
      '2001:4860:4860::8888',
      '::ffff:8.8.8.8',
    ];
    for (const address of allowed) {
      expect(isForbiddenIpAddress(address), address).toBe(false);
    }
    expect(isForbiddenIpAddress('not-an-ip')).toBe(true);
  });
});

describe('URL normalization, document naming and import request validation', () => {
  it('normalizes http/https URLs and rejects credentials, dangerous protocols and local hosts', () => {
    const ok = normalizeHttpUrl('  HTTPS://Example.COM:443/docs/guide?q=1#section  ');
    expect(ok).toMatchObject({
      ok: true,
      href: 'https://example.com/docs/guide?q=1',
      hostname: 'example.com',
      isIpLiteral: false,
    });

    const forbidden = [
      'file:///etc/passwd',
      'gopher://example.com/',
      'javascript:alert(1)',
      'data:text/html,hi',
      'ftp://example.com/file',
      'http://user:pass@example.com/',
      'http://localhost/',
      'http://LOCALHOST./',
      'http://api.localhost/',
      'http://printer.local/',
      'http://metadata.google.internal/',
      'http://service.internal/',
      'http://127.0.0.1/',
      'http://[::1]/',
      'http://169.254.169.254/latest/meta-data',
      'http://2130706433/',
      'http://0x7f000001/',
      'http://intranet/',
    ];
    for (const url of forbidden) {
      const result = normalizeHttpUrl(url);
      expect(result.ok, url).toBe(false);
      if (!result.ok) {
        expect(result.kind, url).toBe('forbidden');
      }
    }
    const invalid = normalizeHttpUrl('not a url');
    expect(invalid).toMatchObject({ ok: false, kind: 'invalid' });
  });

  it('derives bounded names from host and path', () => {
    expect(deriveUrlDocumentName('https://example.com/guide/install/?lang=zh')).toBe(
      'example.com/guide/install',
    );
    expect(deriveUrlDocumentName('https://example.com/')).toBe('example.com');
    expect(deriveUrlDocumentName(`https://example.com/${'a'.repeat(400)}`).length).toBe(255);
  });

  it('strictly validates import-url bodies and rejects duplicates or invalid entries', () => {
    expect(
      parseImportUrlInput({
        urls: ['https://example.com/a#one', 'https://example.com/b'],
      }),
    ).toEqual({ urls: ['https://example.com/a', 'https://example.com/b'] });

    expectAppError(() => parseImportUrlInput({ urls: [] }), 'VALIDATION_FAILED', 400);
    expectAppError(
      () =>
        parseImportUrlInput({
          urls: Array.from({ length: 11 }, (_, index) => `https://example.com/${index}`),
        }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseImportUrlInput({ urls: ['https://example.com/a'], extra: true }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(
      () => parseImportUrlInput({ urls: ['https://example.com/a', 'https://example.com/a'] }),
      'VALIDATION_FAILED',
      400,
    );
    expectAppError(() => parseImportUrlInput({ urls: ['not-a-url'] }), 'VALIDATION_FAILED', 400);
    expectAppError(() => parseImportUrlInput({ urls: [123] }), 'VALIDATION_FAILED', 400);
    expectAppError(
      () => parseImportUrlInput({ urls: ['http://127.0.0.1/secret'] }),
      'URL_FORBIDDEN',
      400,
    );
    expectAppError(
      () => parseImportUrlInput({ urls: ['file:///etc/passwd'] }),
      'URL_FORBIDDEN',
      400,
    );
  });
});
