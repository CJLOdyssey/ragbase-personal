import { ApiError } from './api_client';
import { isAllowedPolicyUrl } from './site_config';

export const AUTH_RESEND_SECONDS = 60;
export const AUTH_EMAIL_MAX_LENGTH = 320;
const VERIFICATION_CODE_PATTERN = /^\d{6}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AuthFeedbackKind = 'error' | 'rate_limit' | 'smtp' | 'suspended';

export interface AuthFeedback {
  code: string;
  message: string;
  kind: AuthFeedbackKind;
  retryAfterSeconds: number | null;
}

export interface AuthCountdown {
  seconds: number;
  deadlineMs: number;
}

/** Normalizes a login email the same way the auth API does. */
export function normalizeLoginEmail(value: string): string {
  return value.trim().toLowerCase();
}

/** Validates a login email without relying on browser-native constraint UI. */
export function isValidLoginEmail(value: string): boolean {
  const normalized = normalizeLoginEmail(value);
  return (
    normalized.length > 0 &&
    normalized.length <= AUTH_EMAIL_MAX_LENGTH &&
    EMAIL_PATTERN.test(normalized)
  );
}

/** Validates the 6 digit email verification code. */
export function isValidVerificationCode(value: string): boolean {
  return VERIFICATION_CODE_PATTERN.test(value.trim());
}

/** Returns whole seconds remaining until a resend deadline, never negative. */
export function computeCountdownSeconds(deadlineMs: number, nowMs: number): number {
  if (!Number.isFinite(deadlineMs) || deadlineMs <= nowMs) {
    return 0;
  }
  return Math.ceil((deadlineMs - nowMs) / 1000);
}

/** Builds a new resend deadline from a server-provided retry interval. */
export function createResendCountdown(seconds: number, nowMs: number): AuthCountdown {
  const safeSeconds = Number.isFinite(seconds)
    ? Math.max(1, Math.min(3600, Math.ceil(seconds)))
    : AUTH_RESEND_SECONDS;
  return { seconds: safeSeconds, deadlineMs: nowMs + safeSeconds * 1000 };
}

function retryAfterFromError(error: unknown): number | null {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== 'object') {
    return null;
  }
  const raw = (error.details as { retry_after_seconds?: unknown }).retry_after_seconds;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return Math.max(1, Math.min(3600, Math.ceil(raw)));
}

/**
 * Maps send-code failures to stable user-facing feedback and lock duration.
 *
 * The backend consumes a send quota before SMTP delivery, so an SMTP failure
 * still locks the email for the same retry window; the UI mirrors that rule.
 */
export function describeSendCodeError(error: unknown): AuthFeedback {
  if (error instanceof ApiError) {
    const retryAfterSeconds = retryAfterFromError(error);
    if (error.code === 'AUTH_EMAIL_RATE_LIMITED' || error.code === 'AUTH_IP_RATE_LIMITED') {
      const seconds = retryAfterSeconds ?? AUTH_RESEND_SECONDS;
      return {
        code: error.code,
        message: error.message || `验证码发送过于频繁，请在 ${seconds} 秒后重试`,
        kind: 'rate_limit',
        retryAfterSeconds: seconds,
      };
    }
    if (error.code === 'AUTH_SMTP_FAILED') {
      return {
        code: error.code,
        message: error.message || '验证码邮件发送失败，请稍后重试',
        kind: 'smtp',
        retryAfterSeconds: AUTH_RESEND_SECONDS,
      };
    }
    if (error.code === 'NETWORK_ERROR') {
      return {
        code: error.code,
        message: '网络连接失败，请检查网络后重试',
        kind: 'error',
        retryAfterSeconds: null,
      };
    }
    return {
      code: error.code,
      message: error.message || '验证码发送失败，请稍后重试',
      kind: 'error',
      retryAfterSeconds: null,
    };
  }
  return {
    code: 'UNEXPECTED_ERROR',
    message: '验证码发送失败，请稍后重试',
    kind: 'error',
    retryAfterSeconds: null,
  };
}

/** Maps password-login failures, including rate-limit retry windows and suspension. */
export function describePasswordLoginError(error: unknown): AuthFeedback {
  if (error instanceof ApiError) {
    if (error.code === 'ACCOUNT_SUSPENDED') {
      return {
        code: error.code,
        message: '账号已被暂停，无法登录。请联系管理员恢复后再试。',
        kind: 'suspended',
        retryAfterSeconds: null,
      };
    }
    if (error.code === 'NETWORK_ERROR') {
      return {
        code: error.code,
        message: '网络连接失败，请检查网络后重试',
        kind: 'error',
        retryAfterSeconds: null,
      };
    }
    const rateLimited = error.code === 'AUTH_LOGIN_RATE_LIMITED';
    return {
      code: error.code,
      message: error.message || '登录失败，请稍后重试',
      kind: rateLimited ? 'rate_limit' : 'error',
      retryAfterSeconds: rateLimited ? (retryAfterFromError(error) ?? 60) : null,
    };
  }
  return {
    code: 'UNEXPECTED_ERROR',
    message: '登录失败，请稍后重试',
    kind: 'error',
    retryAfterSeconds: null,
  };
}

/** Maps verification failures, including suspended-account denial. */
export function describeVerifyError(error: unknown): AuthFeedback {
  if (error instanceof ApiError) {
    if (error.code === 'ACCOUNT_SUSPENDED') {
      return {
        code: error.code,
        message: '账号已被暂停，无法登录。请联系管理员恢复后再试。',
        kind: 'suspended',
        retryAfterSeconds: null,
      };
    }
    if (error.code === 'NETWORK_ERROR') {
      return {
        code: error.code,
        message: '网络连接失败，请检查网络后重试',
        kind: 'error',
        retryAfterSeconds: null,
      };
    }
    return {
      code: error.code,
      message: error.message || '登录失败，请稍后重试',
      kind: 'error',
      retryAfterSeconds: null,
    };
  }
  return {
    code: 'UNEXPECTED_ERROR',
    message: '登录失败，请稍后重试',
    kind: 'error',
    retryAfterSeconds: null,
  };
}

/** Resolves configured policy links into a navigable app or external URL. */
export function resolvePolicyHref(configured: string | null | undefined, fallback: string): string {
  const value = configured?.trim();
  if (!value) {
    return fallback;
  }
  if (!isAllowedPolicyUrl(value)) {
    return fallback;
  }
  if (value.startsWith('#/')) {
    return value.slice(1);
  }
  return value;
}
