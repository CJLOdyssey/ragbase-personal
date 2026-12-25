import { describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, buildQuery, getApiErrorMessage } from '@/lib/ui/api_client';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('browser api transport', () => {
  it('sends same-origin JSON requests and parses successful responses', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ items: [1, 2] }));
    const result = await apiRequest<{ items: number[] }>('/api/v1/items', {
      method: 'POST',
      body: { name: 'demo' },
      headers: { 'X-Trace': 'trace-1' },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ items: [1, 2] });
    const [path, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/v1/items');
    expect(init.credentials).toBe('same-origin');
    expect(init.body).toBe('{"name":"demo"}');
    const headers = init.headers as Headers;
    expect(headers.get('accept')).toBe('application/json');
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('x-trace')).toBe('trace-1');
  });

  it('returns undefined for empty 204 responses without parsing a body', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await apiRequest<void>('/api/v1/items/1', {
      method: 'DELETE',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toBeUndefined();
  });

  it('maps the documented error envelope including header fallback request id', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: 'VALIDATION_FAILED',
            message: '请求参数校验失败',
            details: { field: 'q' },
          },
        },
        400,
        { 'x-request-id': 'req_header' },
      ),
    );
    const failure = apiRequest('/api/v1/items', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(failure).rejects.toMatchObject({
      name: 'ApiError',
      code: 'VALIDATION_FAILED',
      message: '请求参数校验失败',
      status: 400,
      details: { field: 'q' },
      requestId: 'req_header',
    });
    await expect(failure).rejects.toBeInstanceOf(ApiError);
  });

  it('keeps the request id on the error while excluding it from user-facing messages', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: 'INTERNAL_ERROR',
            message: '服务暂时不可用，请稍后重试',
            request_id: 'req_body',
          },
          request_id: 'req_top',
        },
        503,
        { 'x-request-id': 'req_header' },
      ),
    );
    const failure = apiRequest('/api/v1/items', {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(failure).rejects.toMatchObject({ requestId: 'req_body' });
    try {
      await failure;
    } catch (error) {
      expect(getApiErrorMessage(error, '兜底')).toBe('服务暂时不可用，请稍后重试');
      expect((error as { requestId?: string }).requestId).toBe('req_body');
    }
  });

  it('uses a safe fallback when an error response is not a JSON envelope', async () => {
    const serverFailure = apiRequest('/api/v1/items', {
      fetchImpl: vi.fn(
        async () => new Response('gateway down', { status: 502 }),
      ) as unknown as typeof fetch,
    });
    await expect(serverFailure).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 502,
    });
    const clientFailure = apiRequest('/api/v1/items', {
      fetchImpl: vi.fn(
        async () => new Response('bad request', { status: 422 }),
      ) as unknown as typeof fetch,
    });
    await expect(clientFailure).rejects.toMatchObject({
      code: 'REQUEST_FAILED',
      status: 422,
    });
  });

  it('distinguishes network failures from caller cancellation', async () => {
    const networkFailure = apiRequest('/api/v1/items', {
      fetchImpl: vi.fn(async () => {
        throw new TypeError('connection refused');
      }) as unknown as typeof fetch,
    });
    await expect(networkFailure).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
    });

    const abort = new DOMException('aborted', 'AbortError');
    const aborted = apiRequest('/api/v1/items', {
      signal: new AbortController().signal,
      fetchImpl: vi.fn(async () => {
        throw abort;
      }) as unknown as typeof fetch,
    });
    await expect(aborted).rejects.toBe(abort);
  });

  it('serializes defined query values and formats error messages', () => {
    expect(
      buildQuery({ page: 2, q: 'a b', empty: '', missing: undefined, none: null, flag: false }),
    ).toBe('?page=2&q=a+b&flag=false');
    expect(buildQuery({})).toBe('');
    expect(getApiErrorMessage(new ApiError({ code: 'X', message: '失败原因', status: 400 }))).toBe(
      '失败原因',
    );
    expect(getApiErrorMessage(new Error('internal'), '兜底')).toBe('兜底');
  });
});
