import { AppError } from '@/lib/errors/app_error';

interface AuthErrorLike {
  status?: string | number;
  statusCode?: number;
  code?: string;
  body?: {
    code?: string;
    message?: string;
    error?: { code?: string; message?: string };
  };
  error?: { code?: string; message?: string };
}

function asAuthErrorLike(error: unknown): AuthErrorLike | undefined {
  if (error && typeof error === 'object') {
    return error as AuthErrorLike;
  }
  return undefined;
}

function extractAuthErrorCode(error: unknown): string | undefined {
  const like = asAuthErrorLike(error);
  if (!like) {
    return undefined;
  }
  return like.body?.code ?? like.body?.error?.code ?? like.error?.code ?? like.code;
}

function mapCodeToAppError(code: string | undefined): AppError | undefined {
  switch (code) {
    case 'OTP_EXPIRED':
      return new AppError({
        code: 'AUTH_CODE_EXPIRED',
        message: '验证码已过期，请重新获取',
        status: 400,
      });
    case 'TOO_MANY_ATTEMPTS':
      return new AppError({
        code: 'AUTH_CODE_INVALID',
        message: '验证码错误次数过多，请重新获取',
        status: 400,
      });
    case 'INVALID_OTP':
    case 'INVALID_CODE':
      return new AppError({
        code: 'AUTH_CODE_INVALID',
        message: '验证码不正确或已失效，请重新获取',
        status: 400,
      });
    case 'INVALID_EMAIL_OR_PASSWORD':
      return new AppError({
        code: 'AUTH_INVALID_CREDENTIALS',
        message: '邮箱或密码不正确',
        status: 401,
      });
    case 'PASSWORD_TOO_SHORT':
    case 'PASSWORD_TOO_LONG':
      return new AppError({
        code: 'PASSWORD_POLICY_VIOLATION',
        message: '密码长度不符合要求',
        status: 400,
        details: { reason: code === 'PASSWORD_TOO_SHORT' ? 'too_short' : 'too_long' },
      });
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
      return new AppError({
        code: 'EMAIL_ALREADY_REGISTERED',
        message: '该邮箱已注册，请直接登录或找回密码',
        status: 409,
      });
    default:
      return undefined;
  }
}

/**
 * Translates Better Auth API errors into the public error catalog.
 *
 * Unknown errors are rethrown unchanged so the route wrapper returns the
 * generic internal error without exposing library messages or stack details.
 */
export function rethrowMappedAuthError(error: unknown): never {
  throw toMappedAuthError(error);
}

/** Returns a mapped AppError when recognized, otherwise the original error. */
export function toMappedAuthError(error: unknown): unknown {
  if (error instanceof AppError) {
    return error;
  }
  const mapped = mapCodeToAppError(extractAuthErrorCode(error));
  return mapped ?? error;
}

/** Maps an error response returned by a Better Auth `asResponse` call. */
export function mapAuthResponseError(status: number, body: unknown): AppError {
  const like =
    body && typeof body === 'object'
      ? (body as {
          code?: string;
          message?: string;
          error?: { code?: string; message?: string };
        })
      : undefined;
  const code = like?.code ?? like?.error?.code;
  const mapped = mapCodeToAppError(code);
  if (mapped) {
    return mapped;
  }
  if (status === 401) {
    return new AppError({
      code: 'UNAUTHENTICATED',
      message: '请先登录',
      status: 401,
    });
  }
  if (status === 403) {
    return new AppError({
      code: 'FORBIDDEN',
      message: '没有权限执行该操作',
      status: 403,
    });
  }
  if (status === 429) {
    return new AppError({
      code: 'RATE_LIMITED',
      message: '操作过于频繁，请稍后重试',
      status: 429,
    });
  }
  if (status >= 400 && status < 500) {
    return new AppError({
      code: 'VALIDATION_FAILED',
      message: '请求参数不正确',
      status: 400,
    });
  }
  return new AppError({
    code: 'INTERNAL_ERROR',
    message: '服务暂时不可用，请稍后重试',
    status: 500,
  });
}
