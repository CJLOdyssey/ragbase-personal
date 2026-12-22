import 'server-only';
import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import {
  URL_FETCH_TIMEOUT_MS,
  URL_MAX_REDIRECTS,
  URL_MAX_RESPONSE_BYTES,
  isForbiddenIpAddress,
  normalizeHttpUrl,
  type NormalizedHttpUrl,
} from './url_policy';

export type UrlFetchErrorCode =
  'URL_FORBIDDEN' | 'URL_FETCH_FAILED' | 'URL_TOO_LARGE' | 'URL_TIMEOUT';

/** Typed, user-safe URL fetch failure consumed by the import state machine. */
export class UrlFetchError extends Error {
  readonly code: UrlFetchErrorCode;
  readonly reason: string;
  readonly retryable: boolean;

  constructor(options: {
    code: UrlFetchErrorCode;
    reason: string;
    message: string;
    retryable: boolean;
  }) {
    super(options.message);
    this.name = 'UrlFetchError';
    this.code = options.code;
    this.reason = options.reason;
    this.retryable = options.retryable;
  }
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export interface FetchedUrlDocument {
  finalUrl: string;
  mimeType: 'text/html' | 'application/xhtml+xml';
  charset: string | null;
  sizeBytes: number;
  contentHash: string;
  /** UTF-8 encoded HTML decoded using the response/meta charset. */
  buffer: Buffer;
}

export type UrlDocumentFetcher = (
  rawUrl: string,
  signal: AbortSignal,
) => Promise<FetchedUrlDocument>;

export interface UrlDocumentFetcherOptions {
  resolveHostname?: (hostname: string) => Promise<ResolvedAddress[]>;
  isAddressAllowed?: (address: string, hostname: string) => boolean;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const HTML_CONTENT_TYPES = new Set(['text/html', 'application/xhtml+xml']);

function abortError(): Error {
  const error = new Error('URL fetch aborted');
  error.name = 'AbortError';
  return error;
}

function timeoutError(timeoutMs: number): UrlFetchError {
  const label =
    timeoutMs >= 1000 && timeoutMs % 1000 === 0 ? `${timeoutMs / 1000} 秒` : `${timeoutMs} 毫秒`;
  return new UrlFetchError({
    code: 'URL_TIMEOUT',
    reason: 'timeout',
    message: `目标页面抓取超时（上限 ${label}），请稍后重试`,
    retryable: true,
  });
}

function forbiddenError(reason: string, message: string): UrlFetchError {
  return new UrlFetchError({ code: 'URL_FORBIDDEN', reason, message, retryable: false });
}

function fetchFailedError(reason: string, message: string, retryable: boolean): UrlFetchError {
  return new UrlFetchError({ code: 'URL_FETCH_FAILED', reason, message, retryable });
}

function tooLargeError(maxBytes: number): UrlFetchError {
  const sizeLabel =
    maxBytes >= 1024 * 1024 ? `${Math.floor(maxBytes / (1024 * 1024))}MB` : `${maxBytes} 字节`;
  return new UrlFetchError({
    code: 'URL_TOO_LARGE',
    reason: 'response_too_large',
    message: `目标页面超过大小上限（${sizeLabel}），无法抓取`,
    retryable: false,
  });
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw abortError();
  }
}

function remainingMs(deadline: number, timeoutMs: number): number {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw timeoutError(timeoutMs);
  }
  return remaining;
}

function withDeadline<T>(
  promise: Promise<T>,
  deadline: number,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  throwIfAborted(signal);
  const remaining = remainingMs(deadline, timeoutMs);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      action();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const timer = setTimeout(() => finish(() => reject(timeoutError(timeoutMs))), remaining);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}

async function defaultResolveHostname(hostname: string): Promise<ResolvedAddress[]> {
  const rows = await dnsLookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => ({
    address: row.address,
    family: row.family === 6 || row.address.includes(':') ? 6 : 4,
  }));
}

function firstHeader(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === 'string') {
    return value[0];
  }
  return null;
}

function parseContentType(value: string | null): {
  mimeType: string;
  charset: string | null;
} {
  if (!value) {
    return { mimeType: '', charset: null };
  }
  const [rawMedia, ...params] = value.split(';');
  const mimeType = (rawMedia ?? '').trim().toLowerCase();
  let charset: string | null = null;
  for (const param of params) {
    const match = /^\s*charset\s*=\s*"?([^";\s]+)"?\s*$/i.exec(param);
    if (match?.[1]) {
      charset = match[1].trim().toLowerCase();
      break;
    }
  }
  return { mimeType, charset };
}

function sniffMetaCharset(body: Buffer): string | null {
  const head = body.subarray(0, 4096).toString('latin1');
  const direct = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(head);
  if (direct?.[1]) {
    return direct[1].toLowerCase();
  }
  return null;
}

function normalizeCharsetLabel(label: string): string {
  const normalized = label.trim().toLowerCase();
  if (normalized === 'gb2312' || normalized === 'gb_2312-80') {
    return 'gbk';
  }
  return normalized;
}

function decodeHtmlBody(
  body: Buffer,
  headerCharset: string | null,
): {
  html: string;
  charset: string;
} {
  const requested = headerCharset ?? sniffMetaCharset(body) ?? 'utf-8';
  const normalized = normalizeCharsetLabel(requested);
  let decoder: TextDecoder;
  let usedCharset = normalized;
  try {
    decoder = new TextDecoder(normalized, { fatal: false });
  } catch {
    usedCharset = 'utf-8';
    decoder = new TextDecoder('utf-8', { fatal: false });
  }
  return {
    html: decoder.decode(body).replace(/^\ufeff/u, ''),
    charset: usedCharset,
  };
}

function isLikelyBlockedHtml(html: string): UrlFetchError | null {
  const sample = html.slice(0, 200_000).toLowerCase();
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(sample);
  const title = (titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim();
  const strongChallenge =
    /(cf-challenge|challenge-platform|cf-turnstile|g-recaptcha|h-captcha|checking your browser|verify you are human|访问验证|人机验证|安全验证)/i;
  const challengeTitle = /(just a moment|attention required|access denied|ddos-guard|cloudflare)/i;
  if (strongChallenge.test(sample) || challengeTitle.test(title)) {
    return fetchFailedError(
      'anti_bot',
      '目标网站限制了自动抓取（反爬或安全验证），无法抓取',
      false,
    );
  }
  const loginTitle = /(登录|登入|sign in|log in|login|会员登录)/i.test(title);
  const hasPasswordInput = /<input\b[^>]*type\s*=\s*["']?password/i.test(sample);
  const loginWallText =
    /(请先登录|请登录后|登录后查看|登录后继续|sign in to continue|log in to continue|please sign in to continue)/i.test(
      sample,
    );
  if ((loginTitle && (hasPasswordInput || loginWallText)) || (hasPasswordInput && loginWallText)) {
    return fetchFailedError('login_required', '目标页面需要登录后才能访问，无法抓取', false);
  }
  return null;
}

function pinnedLookup(address: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options?.all) {
      callback(null, [{ address: address.address, family: address.family }]);
      return;
    }
    callback(null, address.address, address.family);
  };
}

function httpErrorForStatus(status: number): UrlFetchError {
  if (status === 401 || status === 407) {
    return fetchFailedError('login_required', '目标页面需要登录后才能访问，无法抓取', false);
  }
  if (status === 403 || status === 429) {
    return fetchFailedError(
      'anti_bot',
      '目标网站拒绝了自动抓取（反爬或访问限制），无法抓取',
      false,
    );
  }
  return fetchFailedError(
    'http_error',
    `目标页面返回错误状态（HTTP ${status}），无法抓取`,
    status >= 500 || status === 408 || status === 425,
  );
}

/**
 * Creates a strict webpage fetcher. Every URL hop is validated and resolved,
 * all DNS answers must be public, the socket is pinned to the validated address
 * through a one-shot lookup function, and redirects are revalidated before
 * connecting to the next hop.
 */
export function createUrlDocumentFetcher(
  options: UrlDocumentFetcherOptions = {},
): UrlDocumentFetcher {
  const resolveHostname = options.resolveHostname ?? defaultResolveHostname;
  const timeoutMs = options.timeoutMs ?? URL_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? URL_MAX_RESPONSE_BYTES;
  const maxRedirects = options.maxRedirects ?? URL_MAX_REDIRECTS;
  const isAddressAllowed =
    options.isAddressAllowed ?? ((address: string) => !isForbiddenIpAddress(address));

  async function recognizeTarget(
    rawUrl: string,
    deadline: number,
    signal: AbortSignal,
  ): Promise<{ target: NormalizedHttpUrl; address: ResolvedAddress }> {
    const normalized = normalizeHttpUrl(rawUrl);
    if (!normalized.ok) {
      throw forbiddenError(normalized.reason, normalized.message);
    }
    let addresses: ResolvedAddress[];
    if (normalized.isIpLiteral) {
      const family = normalized.hostname.includes(':') ? 6 : 4;
      addresses = [{ address: normalized.hostname, family }];
    } else {
      throwIfAborted(signal);
      try {
        addresses = await withDeadline(
          resolveHostname(normalized.hostname),
          deadline,
          timeoutMs,
          signal,
        );
      } catch (error) {
        if (
          error instanceof UrlFetchError ||
          (error instanceof Error && error.name === 'AbortError')
        ) {
          throw error;
        }
        throw fetchFailedError('dns_failed', '无法解析目标域名，无法抓取', true);
      }
    }
    if (addresses.length === 0) {
      throw fetchFailedError('dns_failed', '无法解析目标域名，无法抓取', true);
    }
    for (const answer of addresses) {
      if (!isAddressAllowed(answer.address, normalized.hostname)) {
        throw forbiddenError('ip_not_allowed', '目标地址不允许抓取：仅支持公网 http/https 地址');
      }
    }
    return { target: normalized, address: addresses[0]! };
  }

  async function requestHop(input: {
    target: NormalizedHttpUrl;
    address: ResolvedAddress;
    deadline: number;
    signal: AbortSignal;
  }): Promise<
    { kind: 'redirect'; location: string } | { kind: 'document'; document: FetchedUrlDocument }
  > {
    const { target, address, deadline, signal } = input;
    throwIfAborted(signal);
    const remaining = remainingMs(deadline, timeoutMs);
    const controller = new AbortController();
    let timedOut = false;
    let settled = false;
    let timeoutHandle: NodeJS.Timeout | undefined;

    return await new Promise((resolve, reject) => {
      const cleanup = () => {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = undefined;
        }
        signal.removeEventListener('abort', onExternalAbort);
      };
      const fail = (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        controller.abort();
        reject(error);
      };
      const succeed = (
        result:
          | { kind: 'redirect'; location: string }
          | { kind: 'document'; document: FetchedUrlDocument },
      ) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(result);
      };
      const onExternalAbort = () => {
        controller.abort();
        fail(abortError());
      };
      signal.addEventListener('abort', onExternalAbort, { once: true });
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        controller.abort();
        fail(timeoutError(timeoutMs));
      }, remaining);

      const transport = target.url.protocol === 'https:' ? https : http;
      const isHttps = target.url.protocol === 'https:';
      let request: http.ClientRequest;
      try {
        request = transport.request(
          {
            protocol: target.url.protocol,
            hostname: target.hostname,
            port: target.url.port ? Number(target.url.port) : isHttps ? 443 : 80,
            path: `${target.url.pathname}${target.url.search}`,
            method: 'GET',
            agent: false,
            signal: controller.signal,
            ...(isHttps && !target.isIpLiteral ? { servername: target.hostname } : {}),
            lookup: pinnedLookup(address),
            headers: {
              Host: target.url.host,
              'User-Agent': 'RagBaseBot/1.0 (webpage-import)',
              Accept: 'text/html,application/xhtml+xml;q=0.9',
              'Accept-Encoding': 'gzip, deflate, br',
            },
          },
          (response: IncomingMessage) => {
            void handleResponse(response).catch(fail);
          },
        );
      } catch {
        fail(fetchFailedError('unreachable', '无法连接到目标页面，请检查链接后重试', true));
        return;
      }

      async function handleResponse(response: IncomingMessage): Promise<void> {
        const status = response.statusCode ?? 0;
        if (REDIRECT_STATUSES.has(status)) {
          const location = firstHeader(response.headers.location);
          response.resume();
          if (!location) {
            fail(fetchFailedError('invalid_redirect', '目标页面重定向缺少跳转地址', false));
            return;
          }
          succeed({ kind: 'redirect', location });
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          fail(httpErrorForStatus(status));
          return;
        }
        const contentTypeHeader = firstHeader(response.headers['content-type']);
        const { mimeType, charset } = parseContentType(contentTypeHeader);
        if (!HTML_CONTENT_TYPES.has(mimeType)) {
          response.resume();
          fail(
            fetchFailedError('non_html', '目标地址返回的不是 HTML 页面，无法作为网页导入', false),
          );
          return;
        }
        const contentLengthRaw = firstHeader(response.headers['content-length']);
        if (contentLengthRaw !== null && /^\d+$/.test(contentLengthRaw.trim())) {
          if (Number(contentLengthRaw.trim()) > maxBytes) {
            response.destroy();
            fail(tooLargeError(maxBytes));
            return;
          }
        }
        const encoding = (firstHeader(response.headers['content-encoding']) ?? '')
          .trim()
          .toLowerCase();
        let bodyStream: Readable = response;
        if (encoding === '' || encoding === 'identity') {
          bodyStream = response;
        } else if (encoding === 'gzip' || encoding === 'x-gzip') {
          bodyStream = response.pipe(createGunzip());
        } else if (encoding === 'deflate') {
          bodyStream = response.pipe(createInflate());
        } else if (encoding === 'br') {
          bodyStream = response.pipe(createBrotliDecompress());
        } else {
          response.resume();
          fail(
            fetchFailedError(
              'unsupported_encoding',
              '目标页面使用了不支持的压缩编码，无法抓取',
              false,
            ),
          );
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let rawBytes = 0;
        const compressed = bodyStream !== response;
        const onOversize = () => {
          bodyStream.destroy();
          response.destroy();
          fail(tooLargeError(maxBytes));
        };
        const onStreamError = () => {
          if (settled) {
            return;
          }
          if (timedOut) {
            fail(timeoutError(timeoutMs));
          } else if (signal.aborted) {
            fail(abortError());
          } else {
            fail(fetchFailedError('read_failed', '读取目标页面失败，请稍后重试', true));
          }
        };
        if (compressed) {
          response.on('data', (chunk: Buffer) => {
            rawBytes += chunk.length;
            if (rawBytes > maxBytes) {
              onOversize();
            }
          });
        }
        response.on('error', onStreamError);
        response.on('aborted', onStreamError);
        bodyStream.on('error', onStreamError);
        bodyStream.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > maxBytes) {
            onOversize();
            return;
          }
          chunks.push(chunk);
        });
        bodyStream.on('end', () => {
          if (settled) {
            return;
          }
          try {
            const body = Buffer.concat(chunks, totalBytes);
            const decoded = decodeHtmlBody(body, charset);
            const gate = isLikelyBlockedHtml(decoded.html);
            if (gate) {
              fail(gate);
              return;
            }
            succeed({
              kind: 'document',
              document: {
                finalUrl: target.href,
                mimeType: mimeType as FetchedUrlDocument['mimeType'],
                charset: decoded.charset,
                sizeBytes: body.length,
                contentHash: createHash('sha256').update(body).digest('hex'),
                buffer: Buffer.from(decoded.html, 'utf8'),
              },
            });
          } catch {
            fail(fetchFailedError('decode_failed', '目标页面内容解码失败，无法抓取', false));
          }
        });
      }

      request.on('error', () => {
        if (settled) {
          return;
        }
        if (timedOut) {
          fail(timeoutError(timeoutMs));
        } else if (signal.aborted) {
          fail(abortError());
        } else {
          fail(fetchFailedError('unreachable', '无法连接到目标页面，请检查链接后重试', true));
        }
      });
      request.end();
    });
  }

  return async function fetchUrlDocument(rawUrl, signal) {
    const deadline = Date.now() + timeoutMs;
    let currentUrl = rawUrl;
    for (let redirects = 0; ; redirects += 1) {
      throwIfAborted(signal);
      const { target, address } = await recognizeTarget(currentUrl, deadline, signal);
      const outcome = await requestHop({ target, address, deadline, signal });
      if (outcome.kind === 'document') {
        return outcome.document;
      }
      if (redirects >= maxRedirects) {
        throw fetchFailedError(
          'too_many_redirects',
          `目标页面重定向次数超过 ${maxRedirects} 次，无法抓取`,
          false,
        );
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(outcome.location, target.url);
      } catch {
        throw fetchFailedError('invalid_redirect', '目标页面重定向地址不合法', false);
      }
      currentUrl = nextUrl.toString();
    }
  };
}

/** Production webpage fetcher using strict SSRF validation and DNS pinning. */
export const fetchUrlDocument: UrlDocumentFetcher = createUrlDocumentFetcher();
