import 'server-only';
import type { ZodType } from 'zod';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { hmacSha256Hex } from './crypto';

export function extractSetCookies(headers: Headers): string[] {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

export function createJsonResponse(input: {
  body: unknown;
  status?: number;
  requestId: string;
  setCookies?: string[];
  headers?: Record<string, string>;
}): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-request-id': input.requestId,
    ...input.headers,
  });
  for (const cookie of input.setCookies ?? []) {
    headers.append('set-cookie', cookie);
  }
  return new Response(JSON.stringify(input.body), {
    status: input.status ?? 200,
    headers,
  });
}

export function createNoContentResponse(input: {
  requestId: string;
  setCookies?: string[];
  headers?: Record<string, string>;
}): Response {
  const headers = new Headers({
    'cache-control': 'no-store',
    'x-request-id': input.requestId,
    ...input.headers,
  });
  for (const cookie of input.setCookies ?? []) {
    headers.append('set-cookie', cookie);
  }
  return new Response(null, { status: 204, headers });
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '请求体不是有效的 JSON',
      status: 400,
    });
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '请求参数校验失败',
      status: 400,
      details: {
        issues: result.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}

export function resolveClientIp(request: Request): string {
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp.slice(0, 128);
  }
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) {
      return first.slice(0, 128);
    }
  }
  return 'unknown';
}

export function hashClientIp(ip: string): string | null {
  if (ip === 'unknown') {
    return null;
  }
  return hmacSha256Hex(ip, getServerConfig().sessionSecret).slice(0, 64);
}

export function requestHasSessionCookie(request: Request): boolean {
  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) {
    return false;
  }
  return cookieHeader
    .split(';')
    .map((part) => part.trim())
    .some((part) => part.startsWith('session=') || part.startsWith('__Secure-session='));
}

/**
 * Verifies browser write requests are same-origin.
 *
 * `requireExplicit` is used for cookie-authenticated writes: browsers must send
 * a matching Origin header or a same-origin Sec-Fetch-Site signal. Non-browser
 * clients calling unauthenticated or cookie-less endpoints may omit both.
 */
export function assertWriteOrigin(
  request: Request,
  options: { requireExplicit?: boolean } = {},
): void {
  const config = getServerConfig();
  const expectedOrigin = new URL(config.publicBaseUrl).origin;
  const origin = request.headers.get('origin');
  if (origin) {
    if (origin !== expectedOrigin) {
      throw new AppError({
        code: 'FORBIDDEN',
        message: '请求来源不受信任',
        status: 403,
      });
    }
    return;
  }
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite) {
    if (fetchSite === 'same-origin' || fetchSite === 'none') {
      return;
    }
    throw new AppError({
      code: 'FORBIDDEN',
      message: '请求来源不受信任',
      status: 403,
    });
  }
  if (options.requireExplicit) {
    throw new AppError({
      code: 'FORBIDDEN',
      message: '请求来源校验失败',
      status: 403,
    });
  }
}
