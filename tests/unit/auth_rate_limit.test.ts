import { describe, expect, it, vi } from 'vitest';
import {
  buildAuthRateLimitError,
  AuthRateLimiter,
  type RedisEvalClient,
} from '@/lib/auth/rate_limit';
import { sha256Hex } from '@/lib/auth/crypto';

describe('auth rate limiter helpers', () => {
  it('builds 429 errors with retry metadata for email and IP scopes', () => {
    expect(buildAuthRateLimitError({ scope: 'email', retryAfterSeconds: 42 })).toEqual({
      code: 'AUTH_EMAIL_RATE_LIMITED',
      status: 429,
      message: '验证码发送过于频繁，请在 42 秒后重试',
      details: { retry_after_seconds: 42 },
      headers: { 'Retry-After': '42', 'RateLimit-Remaining': '0' },
    });
    expect(buildAuthRateLimitError({ scope: 'ip', retryAfterSeconds: 7 })).toMatchObject({
      code: 'AUTH_IP_RATE_LIMITED',
      status: 429,
      details: { retry_after_seconds: 7 },
      headers: { 'Retry-After': '7', 'RateLimit-Remaining': '0' },
    });
  });

  it('hashes email and IP keys and maps allowed decisions', async () => {
    const evalMock = vi.fn(async () => [1, 'ok', 0]);
    const limiter = new AuthRateLimiter(
      { eval: evalMock } as unknown as RedisEvalClient,
      () => 1_700_000_000_000,
    );

    await expect(limiter.consumeSend(' User@Example.Test ', '203.0.113.5')).resolves.toEqual({
      allowed: true,
    });
    const [, numKeys, emailKey, ipKey, now, member] = evalMock.mock.calls[0] as unknown as [
      string,
      number,
      string,
      string,
      number,
      string,
    ];
    expect(numKeys).toBe(2);
    expect(emailKey).toBe(`auth:send:email:${sha256Hex(' User@Example.Test ')}`);
    expect(ipKey).toBe(`auth:send:ip:${sha256Hex('203.0.113.5')}`);
    expect(now).toBe(1_700_000_000_000);
    expect(member).toMatch(/^1700000000000:/);
  });

  it('maps denied decisions to scope and positive retry seconds', async () => {
    const limiter = new AuthRateLimiter({
      eval: async () => [0, 'email', 30],
    });
    await expect(limiter.consumeSend('user@example.test', 'ip')).resolves.toEqual({
      allowed: false,
      scope: 'email',
      retryAfterSeconds: 30,
    });

    const ipLimiter = new AuthRateLimiter({
      eval: async () => [0, 'ip', 0],
    });
    await expect(ipLimiter.consumeSend('user@example.test', 'ip')).resolves.toEqual({
      allowed: false,
      scope: 'ip',
      retryAfterSeconds: 1,
    });
  });

  it('throws on malformed Redis responses instead of allowing sends', async () => {
    const limiter = new AuthRateLimiter({ eval: async () => 'unexpected' });
    await expect(limiter.consumeSend('user@example.test', 'ip')).rejects.toThrow(
      'Unexpected rate limiter response',
    );
  });
});
