import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { resetLoggerForTests } from '@/lib/logger';
import { GET } from '@/app/api/v1/health/route';
import { makeValidDevEnv, TEST_DB_PASSWORD } from '../support/env_fixture';

const originalEnv = { ...process.env };

describe('GET /api/v1/health', () => {
  beforeEach(() => {
    process.env = { ...originalEnv, ...makeValidDevEnv({ NODE_ENV: 'test' }) };
    resetServerConfigCacheForTests();
    resetLoggerForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetServerConfigCacheForTests();
    resetLoggerForTests();
  });

  it('returns the contract body and echoes a safe request id', async () => {
    const response = await GET(
      new Request('http://localhost:3000/api/v1/health', {
        headers: { 'x-request-id': 'req_health_12345' },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('req_health_12345');
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ status: 'ok', version: '0.1.0' });
  });

  it('generates a new request id when the incoming header is invalid', async () => {
    const response = await GET(
      new Request('http://localhost:3000/api/v1/health', {
        headers: { 'x-request-id': 'invalid request id' },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toMatch(/^req_[0-9a-f-]{36}$/);
  });

  it('returns a safe internal error without secret values when configuration is invalid', async () => {
    process.env = {
      ...originalEnv,
      ...makeValidDevEnv({ NODE_ENV: 'test', SESSION_SECRET: 'short' }),
    };
    resetServerConfigCacheForTests();
    resetLoggerForTests();

    const response = await GET(
      new Request('http://localhost:3000/api/v1/health', {
        headers: { 'x-request-id': 'req_health_error' },
      }),
    );

    expect(response.status).toBe(500);
    expect(response.headers.get('x-request-id')).toBe('req_health_error');
    const body = (await response.json()) as {
      error: { code: string; message: string; request_id: string };
    };
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(body.error.request_id).toBe('req_health_error');
    expect(JSON.stringify(body)).not.toContain(TEST_DB_PASSWORD);
    expect(JSON.stringify(body)).not.toContain('short');
  });
});
