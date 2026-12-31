import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/ui/api_client';
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_RESEND_SECONDS,
  CONFIRM_PASSWORD_ERROR,
  LOGIN_EMAIL_ERROR,
  LOGIN_PASSWORD_ERROR,
  PASSWORD_HINT,
  PASSWORD_LENGTH_ERROR,
  VERIFICATION_CODE_ERROR,
  computeCountdownSeconds,
  createResendCountdown,
  describeAuthSubmitError,
  describePasswordLoginError,
  describeSendCodeError,
  describeVerifyError,
  formatRateLimitMessage,
  isValidLoginEmail,
  isValidVerificationCode,
  normalizeLoginEmail,
  resolvePolicyHref,
  validateNewPassword,
  validatePasswordConfirm,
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

  it('uses the locked prototype validation copy', () => {
    expect(LOGIN_EMAIL_ERROR).toBe('请输入正确的邮箱地址');
    expect(LOGIN_PASSWORD_ERROR).toBe('请输入密码');
    expect(VERIFICATION_CODE_ERROR).toBe('请输入 6 位数字验证码');
    expect(PASSWORD_LENGTH_ERROR).toBe('密码长度需为 12–128 位');
    expect(CONFIRM_PASSWORD_ERROR).toBe('请再次输入新密码');
    expect(PASSWORD_HINT).toBe('需 12–128 位，建议混合使用字母、数字和符号');
  });

  it('validates new password length before the shared policy and compares confirm only when valid', () => {
    expect(validateNewPassword('', 'user@example.test')).toBe(PASSWORD_LENGTH_ERROR);
    expect(validateNewPassword('a'.repeat(11), 'user@example.test')).toBe(PASSWORD_LENGTH_ERROR);
    expect(validateNewPassword('a'.repeat(129), 'user@example.test')).toBe(PASSWORD_LENGTH_ERROR);
    expect(validateNewPassword('user@example.test', 'user@example.test')).toBe(
      '密码不能与邮箱地址或其前缀相同',
    );
    expect(validateNewPassword('correct-horse-battery', 'user@example.test')).toBeNull();

    expect(
      validatePasswordConfirm('correct-horse-battery', 'correct-horse-battery', null),
    ).toBeNull();
    expect(validatePasswordConfirm('correct-horse-battery', '', null)).toBe(CONFIRM_PASSWORD_ERROR);
    expect(validatePasswordConfirm('correct-horse-battery', 'other-password-123', null)).toBe(
      CONFIRM_PASSWORD_ERROR,
    );
    expect(validatePasswordConfirm('', '', PASSWORD_LENGTH_ERROR)).toBeNull();
  });

  it('maps verify and submit rate limits into a shared countdown lock', () => {
    expect(formatRateLimitMessage(42)).toBe('尝试过于频繁，请在 42 秒后重试');
    expect(formatRateLimitMessage(0)).toBe('尝试过于频繁，请在 0 秒后重试');

    const verifyLimited = describeVerifyError(
      new ApiError({
        code: 'AUTH_LOGIN_RATE_LIMITED',
        message: '尝试过于频繁，请在 120 秒后重试',
        status: 429,
        details: { retry_after_seconds: 120 },
      }),
    );
    expect(verifyLimited).toEqual({
      code: 'AUTH_LOGIN_RATE_LIMITED',
      message: '尝试过于频繁，请在 120 秒后重试',
      kind: 'rate_limit',
      retryAfterSeconds: 120,
    });
    const verifyLimitedNoDetail = describeVerifyError(
      new ApiError({ code: 'AUTH_LOGIN_RATE_LIMITED', message: '', status: 429 }),
    );
    expect(verifyLimitedNoDetail.kind).toBe('rate_limit');
    expect(verifyLimitedNoDetail.retryAfterSeconds).toBe(60);

    const submitLimited = describeAuthSubmitError(
      new ApiError({
        code: 'AUTH_LOGIN_RATE_LIMITED',
        message: '',
        status: 429,
        details: { retry_after_seconds: 30 },
      }),
      '提交失败',
    );
    expect(submitLimited).toMatchObject({
      kind: 'rate_limit',
      retryAfterSeconds: 30,
      message: '尝试过于频繁，请在 30 秒后重试',
    });
    const submitInvalid = describeAuthSubmitError(
      new ApiError({
        code: 'AUTH_CODE_INVALID',
        message: '验证码不正确或已失效，请重新获取',
        status: 400,
      }),
      '提交失败',
    );
    expect(submitInvalid).toMatchObject({
      kind: 'error',
      retryAfterSeconds: null,
      message: '验证码不正确或已失效，请重新获取',
    });
    expect(
      describeAuthSubmitError(
        new ApiError({ code: 'NETWORK_ERROR', message: 'raw', status: 0 }),
        '提交失败',
      ),
    ).toMatchObject({ code: 'NETWORK_ERROR', message: '网络连接失败，请检查网络后重试' });
    expect(
      describeAuthSubmitError(
        new ApiError({ code: 'EMAIL_ALREADY_REGISTERED', message: '', status: 409 }),
        '注册失败，请稍后重试',
      ),
    ).toMatchObject({
      kind: 'error',
      message: '注册失败，请稍后重试',
    });
    expect(describeAuthSubmitError(new Error('boom'), '注册失败，请稍后重试')).toMatchObject({
      code: 'UNEXPECTED_ERROR',
      kind: 'error',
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
