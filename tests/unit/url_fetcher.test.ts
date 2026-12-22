import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createUrlDocumentFetcher,
  UrlFetchError,
  type ResolvedAddress,
} from '@/lib/ingestion/url_fetcher';
import { isForbiddenIpAddress } from '@/lib/ingestion/url_policy';

const HTML_BODY =
  '<html><head><title>Synthetic Guide</title></head><body><article><h1>安装指南</h1><p>RAGBASE_URL_TOKEN 合成网页正文。</p></article></body></html>';

let server: Server;
let port = 0;
const requestedPaths: string[] = [];
const hosts: string[] = [];

function resolverFor(host: string): Promise<ResolvedAddress[]> {
  if (host === 'public.example' || host === 'rebind.example') {
    return Promise.resolve([{ address: '127.0.0.1', family: 4 }]);
  }
  if (host === 'mixed.example') {
    return Promise.resolve([
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
  }
  if (host === 'internal.example') {
    return Promise.resolve([{ address: '10.0.0.5', family: 4 }]);
  }
  return Promise.resolve([]);
}

function testPolicy(address: string, hostname: string): boolean {
  if (hostname === 'public.example' || hostname === 'rebind.example') {
    return address === '127.0.0.1';
  }
  return !isForbiddenIpAddress(address);
}

function urlFor(host: string, path: string): string {
  return `http://${host}:${port}${path}`;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/';
    requestedPaths.push(path);
    hosts.push(req.headers.host ?? '');
    if (path === '/ok') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(HTML_BODY);
      return;
    }
    if (path === '/gzip') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('content-encoding', 'gzip');
      res.end(gzipSync(Buffer.from(HTML_BODY)));
      return;
    }
    if (path === '/redirect') {
      res.statusCode = 302;
      res.setHeader('location', '/ok');
      res.end();
      return;
    }
    if (path === '/loop') {
      res.statusCode = 302;
      res.setHeader('location', '/loop');
      res.end();
      return;
    }
    if (path === '/redirect-file') {
      res.statusCode = 302;
      res.setHeader('location', 'file:///etc/passwd');
      res.end();
      return;
    }
    if (path === '/redirect-internal') {
      res.statusCode = 302;
      res.setHeader('location', 'http://internal.example/secret');
      res.end();
      return;
    }
    if (path === '/non-html') {
      res.statusCode = 200;
      res.setHeader('content-type', 'application/pdf');
      res.end(Buffer.from('%PDF-1.7 synthetic'));
      return;
    }
    if (path === '/login-401') {
      res.statusCode = 401;
      res.end('login required');
      return;
    }
    if (path === '/bot-403') {
      res.statusCode = 403;
      res.end('forbidden');
      return;
    }
    if (path === '/challenge') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end('<html><head><title>Just a moment...</title></head><body>cf-challenge</body></html>');
      return;
    }
    if (path === '/login-wall') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(
        '<html><head><title>请登录</title></head><body><p>请先登录后查看</p><input type="password"></body></html>',
      );
      return;
    }
    if (path === '/large-content-length') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('content-length', '2000');
      res.end('x'.repeat(2000));
      return;
    }
    if (path === '/large-stream') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(Buffer.alloc(512, 0x61));
      return;
    }
    if (path === '/slow') {
      res.statusCode = 200;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      setTimeout(() => {
        if (!res.destroyed) {
          res.end(HTML_BODY);
        }
      }, 250);
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => (error ? rejectClose(error) : resolveClose()));
  });
});

describe('URL fetching and SSRF enforcement', () => {
  it('fetches HTML through a DNS-pinned fake hostname with one lookup and hashes original bytes', async () => {
    const hostsResolved: string[] = [];
    const fetcher = createUrlDocumentFetcher({
      resolveHostname: async (host) => {
        hostsResolved.push(host);
        return resolverFor(host);
      },
      isAddressAllowed: testPolicy,
      timeoutMs: 2_000,
      maxBytes: 1024 * 1024,
    });
    const doc = await fetcher(urlFor('rebind.example', '/ok'), new AbortController().signal);
    expect(hostsResolved).toEqual(['rebind.example']);
    expect(doc.mimeType).toBe('text/html');
    expect(doc.charset).toBe('utf-8');
    expect(doc.buffer.toString('utf8')).toContain('RAGBASE_URL_TOKEN');
    expect(doc.sizeBytes).toBe(Buffer.byteLength(HTML_BODY));
    expect(doc.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(requestedPaths.at(-1)).toBe('/ok');
  });

  it('decompresses gzip HTML while accounting for the decoded body limit', async () => {
    const fetcher = createUrlDocumentFetcher({
      resolveHostname: resolverFor,
      isAddressAllowed: testPolicy,
      timeoutMs: 2_000,
    });
    const doc = await fetcher(urlFor('public.example', '/gzip'), new AbortController().signal);
    expect(doc.buffer.toString('utf8')).toContain('RAGBASE_URL_TOKEN');
    expect(doc.sizeBytes).toBe(Buffer.byteLength(HTML_BODY));
  });

  it('blocks private DNS answers and mixed public/private answers before opening a socket', async () => {
    const before = requestedPaths.length;
    const strictFetcher = createUrlDocumentFetcher({
      resolveHostname: async () => [{ address: '127.0.0.1', family: 4 }],
      timeoutMs: 2_000,
    });
    await expect(
      strictFetcher(urlFor('private.example', '/ok'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_FORBIDDEN', reason: 'ip_not_allowed' });

    const mixedFetcher = createUrlDocumentFetcher({
      resolveHostname: resolverFor,
      timeoutMs: 2_000,
    });
    await expect(
      mixedFetcher(urlFor('mixed.example', '/ok'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_FORBIDDEN', reason: 'ip_not_allowed' });
    expect(requestedPaths.length).toBe(before);
  });

  it('revalidates every redirect hop, pins the next host, and rejects dangerous or private redirect targets', async () => {
    const resolved: string[] = [];
    const fetcher = createUrlDocumentFetcher({
      resolveHostname: async (host) => {
        resolved.push(host);
        return resolverFor(host);
      },
      isAddressAllowed: testPolicy,
      timeoutMs: 2_000,
    });
    const redirected = await fetcher(
      urlFor('public.example', '/redirect'),
      new AbortController().signal,
    );
    expect(redirected.buffer.toString('utf8')).toContain('RAGBASE_URL_TOKEN');
    expect(resolved).toEqual(['public.example', 'public.example']);

    await expect(
      fetcher(urlFor('public.example', '/redirect-file'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_FORBIDDEN', reason: 'protocol_not_allowed' });

    const resolvedBefore = resolved.length;
    await expect(
      fetcher(urlFor('public.example', '/redirect-internal'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_FORBIDDEN', reason: 'ip_not_allowed' });
    expect(resolved.slice(resolvedBefore)).toEqual(['public.example', 'internal.example']);
    expect(requestedPaths).not.toContain('/secret');
    expect(hosts.some((host) => host.startsWith('internal.example'))).toBe(false);
  });

  it('limits redirects to three followed hops', async () => {
    const fetcher = createUrlDocumentFetcher({
      resolveHostname: resolverFor,
      isAddressAllowed: testPolicy,
      timeoutMs: 2_000,
    });
    await expect(
      fetcher(urlFor('public.example', '/loop'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_FETCH_FAILED', reason: 'too_many_redirects' });
  });

  it('maps non-HTML, login wall, anti-bot and HTTP status failures to explicit safe messages', async () => {
    const fetcher = createUrlDocumentFetcher({
      resolveHostname: resolverFor,
      isAddressAllowed: testPolicy,
      timeoutMs: 2_000,
    });
    const cases: Array<[string, string, string]> = [
      ['/non-html', 'URL_FETCH_FAILED', 'non_html'],
      ['/login-401', 'URL_FETCH_FAILED', 'login_required'],
      ['/bot-403', 'URL_FETCH_FAILED', 'anti_bot'],
      ['/challenge', 'URL_FETCH_FAILED', 'anti_bot'],
      ['/login-wall', 'URL_FETCH_FAILED', 'login_required'],
    ];
    for (const [path, code, reason] of cases) {
      await expect(
        fetcher(urlFor('public.example', path), new AbortController().signal),
        path,
      ).rejects.toMatchObject({ code, reason });
    }
    let nonHtmlError: unknown;
    try {
      await fetcher(urlFor('public.example', '/non-html'), new AbortController().signal);
    } catch (error) {
      nonHtmlError = error;
    }
    expect(nonHtmlError).toBeInstanceOf(UrlFetchError);
    expect((nonHtmlError as UrlFetchError).message).toContain('不是 HTML');
  });

  it('enforces response size limits for declared and streamed bodies', async () => {
    const fetcher = createUrlDocumentFetcher({
      resolveHostname: resolverFor,
      isAddressAllowed: testPolicy,
      timeoutMs: 2_000,
      maxBytes: 128,
    });
    await expect(
      fetcher(urlFor('public.example', '/large-content-length'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_TOO_LARGE' });
    await expect(
      fetcher(urlFor('public.example', '/large-stream'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_TOO_LARGE' });
  });

  it('aborts on the total timeout and on caller cancellation', async () => {
    const fetcher = createUrlDocumentFetcher({
      resolveHostname: resolverFor,
      isAddressAllowed: testPolicy,
      timeoutMs: 80,
    });
    await expect(
      fetcher(urlFor('public.example', '/slow'), new AbortController().signal),
    ).rejects.toMatchObject({ code: 'URL_TIMEOUT', reason: 'timeout' });

    const longFetcher = createUrlDocumentFetcher({
      resolveHostname: resolverFor,
      isAddressAllowed: testPolicy,
      timeoutMs: 2_000,
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30);
    await expect(
      longFetcher(urlFor('public.example', '/slow'), controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
