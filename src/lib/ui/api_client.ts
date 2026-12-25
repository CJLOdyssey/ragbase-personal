/**
 * Browser API transport for same-origin `/api/v1` requests. It normalizes the
 * documented error envelope into `ApiError` without hiding cancellation.
 */

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
    request_id?: string;
  };
  request_id?: string;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(input: {
    code: string;
    message: string;
    status: number;
    details?: unknown;
    requestId?: string | null;
  }) {
    super(input.message);
    this.name = 'ApiError';
    this.code = input.code;
    this.status = input.status;
    this.details = input.details;
    this.requestId = input.requestId ?? null;
  }
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Injectable fetch implementation for tests; defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
}

export type QueryValue = string | number | boolean | null | undefined;

/** Serializes defined scalar query parameters deterministically. */
export function buildQuery(params: Readonly<Record<string, QueryValue>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') {
      continue;
    }
    search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : '';
}

function isApiErrorEnvelope(value: unknown): value is ApiErrorEnvelope {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const error = (value as { error?: unknown }).error;
  if (!error || typeof error !== 'object') {
    return false;
  }
  const record = error as { code?: unknown; message?: unknown };
  return typeof record.code === 'string' && typeof record.message === 'string';
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function readJsonSafely(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) {
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Sends a same-origin API request and returns parsed JSON. Non-2xx responses
 * throw `ApiError` with the catalog code/message and `request_id`.
 */
export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const { body, headers, fetchImpl = globalThis.fetch, ...init } = options;
  const requestHeaders = new Headers(headers);
  requestHeaders.set('Accept', 'application/json');
  let requestBody: BodyInit | undefined;
  if (body instanceof FormData || body instanceof Blob || typeof body === 'string') {
    requestBody = body;
  } else if (body !== undefined) {
    requestHeaders.set('Content-Type', 'application/json');
    requestBody = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetchImpl(path, {
      ...init,
      credentials: 'same-origin',
      headers: requestHeaders,
      body: requestBody,
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw new ApiError({
      code: 'NETWORK_ERROR',
      message: '网络异常，请检查连接后重试',
      status: 0,
    });
  }

  if (response.status === 204 || response.status === 304) {
    return undefined as T;
  }

  const payload = await readJsonSafely(response);
  if (!response.ok) {
    if (
      response.status === 401 &&
      typeof window !== 'undefined' &&
      !path.startsWith('/api/v1/auth/') &&
      !['/login', '/register', '/forgot'].includes(window.location.pathname)
    ) {
      const current = `${window.location.pathname}${window.location.search}`;
      const target = current === '/' ? '/login' : `/login?next=${encodeURIComponent(current)}`;
      window.location.replace(target);
    }
    if (isApiErrorEnvelope(payload)) {
      throw new ApiError({
        code: payload.error.code,
        message: payload.error.message,
        status: response.status,
        details: payload.error.details,
        requestId:
          payload.error.request_id ?? payload.request_id ?? response.headers.get('x-request-id'),
      });
    }
    throw new ApiError({
      code: response.status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED',
      message: response.status >= 500 ? '服务暂时不可用，请稍后重试' : '请求失败，请检查后重试',
      status: response.status,
      requestId: response.headers.get('x-request-id'),
    });
  }

  return payload as T;
}

/** Returns a user-presentable message from any thrown request failure. */
export function getApiErrorMessage(error: unknown, fallback = '操作失败，请稍后重试'): string {
  if (error instanceof ApiError) {
    return error.message || fallback;
  }
  return fallback;
}
