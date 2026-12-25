import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/ui/api_client';
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_RESEND_SECONDS,
  computeCountdownSeconds,
  createResendCountdown,
  describePasswordLoginError,
  describeSendCodeError,
  describeVerifyError,
  isValidLoginEmail,
  isValidVerificationCode,
  normalizeLoginEmail,
  resolvePolicyHref,
} from '@/lib/ui/auth_form';

describe('login form contract', () => {
  it('normalizes and validates email addresses with explicit boundaries', () => {
    expect(normalizeLoginEmail('  New.User@Example.Test  ')).toBe('new.user@example.test');
    expect(isValidLoginEmail('user@example.test')).toBe(true);
    expect(isValidLoginEmail('  USER@example.test ')).toBe(true);
    expect(isValidLoginEmail('')).toBe(false);
    expect(isValidLoginEmail('missing-domain@')).toBe(false);
    expect(isValidLoginEmail('user@localhost')).toBe(false);
    expect(isValidLoginEmail('user name@example.test')).toBe(false);
    expect(isValidLoginEmail(`${'a'.repeat(AUTH_EMAIL_MAX_LENGTH)}@example.test`)).toBe(false);
  });

  it('accepts only six numeric verification code digits', () => {
    expect(isValidVerificationCode('012345')).toBe(true);
    expect(isValidVerificationCode(' 012345 ')).toBe(true);
    expect(isValidVerificationCode('12345')).toBe(false);
    expect(isValidVerificationCode('1234567')).toBe(false);
    expect(isValidVerificationCode('12345a')).toBe(false);
    expect(isValidVerificationCode('')).toBe(false);
  });

  it('computes countdown seconds without negative values and builds bounded deadlines', () => {
    expect(computeCountdownSeconds(60_100, 0)).toBe(61);
    expect(computeCountdownSeconds(60_000, 0)).toBe(60);
    expect(computeCountdownSeconds(59_001, 0)).toBe(60);
    expect(computeCountdownSeconds(0, 0)).toBe(0);
    expect(computeCountdownSeconds(-5_000, 0)).toBe(0);
    expect(computeCountdownSeconds(60_000, 60_000)).toBe(0);
    expect(createResendCountdown(12, 1_000)).toEqual({ seconds: 12, deadlineMs: 13_000 });
    expect(createResendCountdown(0, 1_000)).toEqual({
      seconds: 1,
      deadlineMs: 2_000,
    });
    expect(createResendCountdown(99_999, 1_000)).toEqual({
      seconds: 3600,
      deadlineMs: 3_601_000,
    });
    expect(createResendCountdown(Number.NaN, 1_000)).toEqual({
      seconds: AUTH_RESEND_SECONDS,
      deadlineMs: 61_000,
    });
  });

  it('maps send failures including rate limit details and SMTP retry lock', () => {
    const rateLimited = describeSendCodeError(
      new ApiError({
        code: 'AUTH_EMAIL_RATE_LIMITED',
        message: '验证码发送过于频繁，请在 42 秒后重试',
        status: 429,
        details: { retry_after_seconds: 42 },
      }),
    );
    expect(rateLimited).toEqual({
      code: 'AUTH_EMAIL_RATE_LIMITED',
      message: '验证码发送过于频繁，请在 42 秒后重试',
      kind: 'rate_limit',
      retryAfterSeconds: 42,
    });

    const ipLimited = describeSendCodeError(
      new ApiError({
        code: 'AUTH_IP_RATE_LIMITED',
        message: '',
        status: 429,
        details: { retry_after_seconds: 'invalid' },
      }),
    );
    expect(ipLimited.kind).toBe('rate_limit');
    expect(ipLimited.retryAfterSeconds).toBe(AUTH_RESEND_SECONDS);

    const smtp = describeSendCodeError(
      new ApiError({
        code: 'AUTH_SMTP_FAILED',
        message: '验证码邮件发送失败，请稍后重试',
        status: 503,
      }),
    );
    expect(smtp).toMatchObject({
      code: 'AUTH_SMTP_FAILED',
      kind: 'smtp',
      retryAfterSeconds: AUTH_RESEND_SECONDS,
    });

    const network = describeSendCodeError(
      new ApiError({ code: 'NETWORK_ERROR', message: 'raw', status: 0 }),
    );
    expect(network.message).toBe('网络连接失败，请检查网络后重试');
    expect(network.retryAfterSeconds).toBeNull();
    expect(describeSendCodeError(new Error('boom')).code).toBe('UNEXPECTED_ERROR');
  });

  it('maps suspension separately from ordinary verification failures', () => {
    const suspended = describeVerifyError(
      new ApiError({
        code: 'ACCOUNT_SUSPENDED',
        message: '账号已被暂停，请联系管理员',
        status: 403,
      }),
    );
    expect(suspended).toEqual({
      code: 'ACCOUNT_SUSPENDED',
      message: '账号已被暂停，无法登录。请联系管理员恢复后再试。',
      kind: 'suspended',
      retryAfterSeconds: null,
    });

    const invalidCode = describeVerifyError(
      new ApiError({
        code: 'AUTH_CODE_INVALID',
        message: '验证码不正确或已失效，请重新获取',
        status: 400,
      }),
    );
    expect(invalidCode.kind).toBe('error');
    expect(invalidCode.message).toBe('验证码不正确或已失效，请重新获取');

    const network = describeVerifyError(
      new ApiError({ code: 'NETWORK_ERROR', message: 'raw', status: 0 }),
    );
    expect(network).toMatchObject({ code: 'NETWORK_ERROR', kind: 'error' });
    expect(network.message).toBe('网络连接失败，请检查网络后重试');
  });

  it('maps password login rate limits to warning feedback with retry seconds', () => {
    const limited = describePasswordLoginError(
      new ApiError({
        code: 'AUTH_LOGIN_RATE_LIMITED',
        message: '尝试过于频繁，请在 897 秒后重试',
        status: 429,
        details: { retry_after_seconds: 897 },
        requestId: 'req_rate_1',
      }),
    );
    expect(limited).toEqual({
      code: 'AUTH_LOGIN_RATE_LIMITED',
      message: '尝试过于频繁，请在 897 秒后重试',
      kind: 'rate_limit',
      retryAfterSeconds: 897,
    });

    const fallbackSeconds = describePasswordLoginError(
      new ApiError({
        code: 'AUTH_LOGIN_RATE_LIMITED',
        message: '尝试过于频繁',
        status: 429,
      }),
    );
    expect(fallbackSeconds.retryAfterSeconds).toBe(60);

    const invalid = describePasswordLoginError(
      new ApiError({
        code: 'AUTH_INVALID_CREDENTIALS',
        message: '邮箱或密码不正确',
        status: 401,
        requestId: 'req_login_1',
      }),
    );
    expect(invalid).toEqual({
      code: 'AUTH_INVALID_CREDENTIALS',
      message: '邮箱或密码不正确',
      kind: 'error',
      retryAfterSeconds: null,
    });
  });

  it('resolves configured policy links and keeps safe fallbacks', () => {
    expect(resolvePolicyHref(null, '/privacy')).toBe('/privacy');
    expect(resolvePolicyHref('   ', '/terms')).toBe('/terms');
    expect(resolvePolicyHref('#/privacy', '/privacy')).toBe('/privacy');
    expect(resolvePolicyHref('https://example.test/terms', '/terms')).toBe(
      'https://example.test/terms',
    );
  });
});
