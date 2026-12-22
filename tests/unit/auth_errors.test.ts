import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import { mapAuthResponseError, rethrowMappedAuthError, toMappedAuthError } from '@/lib/auth/errors';

describe('auth error mapping', () => {
  it('maps expired and invalid OTP errors to the public error catalog', () => {
    expect(toMappedAuthError({ body: { code: 'OTP_EXPIRED' } })).toMatchObject({
      code: 'AUTH_CODE_EXPIRED',
      status: 400,
      message: '验证码已过期，请重新获取',
    });
    expect(toMappedAuthError({ error: { code: 'INVALID_OTP' } })).toMatchObject({
      code: 'AUTH_CODE_INVALID',
      status: 400,
    });
    expect(toMappedAuthError({ code: 'INVALID_CODE' })).toMatchObject({
      code: 'AUTH_CODE_INVALID',
      status: 400,
    });
    expect(toMappedAuthError({ body: { code: 'TOO_MANY_ATTEMPTS' } })).toMatchObject({
      code: 'AUTH_CODE_INVALID',
      status: 400,
      message: '验证码错误次数过多，请重新获取',
    });
  });

  it('preserves existing AppError and unknown library errors', () => {
    const appError = new AppError({ code: 'FORBIDDEN', message: 'no', status: 403 });
    expect(toMappedAuthError(appError)).toBe(appError);

    const unknown = new Error('library internal detail');
    expect(toMappedAuthError(unknown)).toBe(unknown);

    try {
      rethrowMappedAuthError({ body: { code: 'OTP_EXPIRED' } });
      throw new Error('expected throw');
    } catch (error) {
      expect(error).toMatchObject({ code: 'AUTH_CODE_EXPIRED', status: 400 });
    }
  });

  it('maps Better Auth response status fallbacks without exposing raw messages', () => {
    expect(mapAuthResponseError(401, {})).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
    expect(mapAuthResponseError(403, {})).toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(mapAuthResponseError(429, {})).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(mapAuthResponseError(422, { message: 'raw detail' })).toMatchObject({
      code: 'VALIDATION_FAILED',
      status: 400,
    });
    expect(mapAuthResponseError(500, { message: 'raw detail' })).toMatchObject({
      code: 'INTERNAL_ERROR',
      status: 500,
    });
  });
});
