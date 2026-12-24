import { z } from 'zod';
import { getAuth } from '@/lib/auth/auth';
import { maskEmail } from '@/lib/auth/crypto';
import { mapAuthResponseError, toMappedAuthError } from '@/lib/auth/errors';
import {
  assertWriteOrigin,
  createJsonResponse,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import { completeAuthResponse } from '@/lib/auth/login_completion';
import { AuthFailureLimiter, buildLoginRateLimitError } from '@/lib/auth/rate_limit';
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';
import {
  findUserByEmail,
  verifyLoginCodeForSuspendedAccount,
  writeAuditLog,
} from '@/lib/auth/service';
import { toPublicUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis/client';

export const dynamic = 'force-dynamic';

const verifySchema = z
  .object({
    email: z.string().trim().toLowerCase().max(320).email(),
    code: z.string().regex(/^\d{6}$/, '验证码应为 6 位数字'),
  })
  .strict();

async function getFailureLimiter(): Promise<AuthFailureLimiter> {
  try {
    return new AuthFailureLimiter(await getRedis());
  } catch {
    throw new AppError({
      code: 'SERVICE_UNAVAILABLE',
      message: '服务暂时不可用，请稍后重试',
      status: 503,
    });
  }
}

function isCodeFailure(error: unknown): boolean {
  return (
    error instanceof AppError &&
    (error.code === 'AUTH_CODE_INVALID' || error.code === 'AUTH_CODE_EXPIRED')
  );
}

export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/auth/verify', 'POST', request, async ({ requestId }) => {
    const startedAt = performance.now();
    const { email, code } = await parseJsonBody(request, verifySchema);
    assertWriteOrigin(request);

    const ip = resolveClientIp(request);
    const ipHash = hashClientIp(ip);
    const maskedEmail = maskEmail(email);
    if (!isLoginEmailAllowed(email, getServerConfig().authAllowedEmails)) {
      getLogger().warn({
        event: 'auth.login',
        msg: 'login denied for non-allowlisted email',
        request_id: requestId,
        status: 'denied',
        error_code: 'FORBIDDEN',
        email_masked: maskedEmail,
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'denied', error_code: 'FORBIDDEN' },
        ipHash,
      });
      throw new AppError({
        code: 'FORBIDDEN',
        message: '当前站点仅允许指定邮箱登录',
        status: 403,
      });
    }

    const limiter = await getFailureLimiter();
    const limiterScope = `login:${email}`;
    const decision = await limiter.checkCodeVerify(limiterScope, ip);
    if (!decision.allowed) {
      const spec = buildLoginRateLimitError(decision);
      getLogger().warn({
        event: 'auth.login_rate_limited',
        msg: 'verification attempts rate limited',
        request_id: requestId,
        scope: decision.scope,
        retry_after_seconds: decision.retryAfterSeconds,
        email_masked: maskedEmail,
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'rate_limited', scope: decision.scope, error_code: spec.code },
        ipHash,
      });
      throw new AppError(spec);
    }

    const auth = getAuth();
    const existingUser = await findUserByEmail(email);
    if (!existingUser || existingUser.status === 'deleted') {
      getLogger().info({
        event: 'auth.login',
        msg: 'login denied for unregistered email',
        request_id: requestId,
        status: 'account_not_found',
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'account_not_found', error_code: 'AUTH_ACCOUNT_NOT_FOUND' },
        ipHash,
      });
      throw new AppError({
        code: 'AUTH_ACCOUNT_NOT_FOUND',
        message: '该邮箱尚未注册，请先注册',
        status: 404,
      });
    }

    if (existingUser.status === 'suspended') {
      try {
        await verifyLoginCodeForSuspendedAccount(email, code);
      } catch (error) {
        const mapped = toMappedAuthError(error);
        const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
        if (isCodeFailure(mapped)) {
          await limiter.recordCodeVerifyFailure(limiterScope, ip);
        }
        getLogger().warn({
          event: 'auth.login',
          msg: 'login verification failed',
          request_id: requestId,
          status: 'failed',
          error_code: errorCode,
          user_id: existingUser.id,
          email_masked: maskedEmail,
          latency_ms: Math.round(performance.now() - startedAt),
        });
        await writeAuditLog({
          targetUserId: existingUser.id,
          action: 'auth.login_failed',
          resourceType: 'user',
          resourceId: existingUser.id,
          metadata: { result: 'failed', error_code: errorCode },
          ipHash,
        });
        throw mapped;
      }
      await limiter.clearCodeVerifyFailure(limiterScope, ip).catch(() => {});
      getLogger().warn({
        event: 'auth.login',
        msg: 'login denied for suspended account',
        request_id: requestId,
        status: 'denied',
        error_code: 'ACCOUNT_SUSPENDED',
        user_id: existingUser.id,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        targetUserId: existingUser.id,
        action: 'auth.login_failed',
        resourceType: 'user',
        resourceId: existingUser.id,
        metadata: { result: 'denied', error_code: 'ACCOUNT_SUSPENDED' },
        ipHash,
      });
      throw new AppError({
        code: 'ACCOUNT_SUSPENDED',
        message: '账号已被暂停，请联系管理员',
        status: 403,
      });
    }

    let authResponse: Response;
    try {
      authResponse = await auth.api.signInEmailOTP({
        body: { email, otp: code },
        headers: request.headers,
        asResponse: true,
      });
    } catch (error) {
      const mapped = toMappedAuthError(error);
      const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
      if (isCodeFailure(mapped)) {
        await limiter.recordCodeVerifyFailure(limiterScope, ip);
      }
      getLogger().warn({
        event: 'auth.login',
        msg: 'login failed while creating session',
        request_id: requestId,
        status: 'failed',
        error_code: errorCode,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'failed', error_code: errorCode },
        ipHash,
      });
      throw mapped;
    }

    if (!authResponse.ok) {
      const errorBody = await authResponse.json().catch(() => null);
      const mapped = mapAuthResponseError(authResponse.status, errorBody);
      if (isCodeFailure(mapped)) {
        await limiter.recordCodeVerifyFailure(limiterScope, ip);
      }
      getLogger().warn({
        event: 'auth.login',
        msg: 'login rejected by authentication provider',
        request_id: requestId,
        status: 'failed',
        error_code: mapped.code,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'failed', error_code: mapped.code },
        ipHash,
      });
      throw mapped;
    }

    try {
      const completed = await completeAuthResponse({
        authResponse,
        email,
        ipHash,
        method: 'otp',
      });
      await limiter.clearCodeVerifyFailure(limiterScope, ip).catch(() => {});
      getLogger().info({
        event: 'auth.login',
        msg: 'login succeeded',
        request_id: requestId,
        status: 'success',
        user_id: completed.user.id,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      return createJsonResponse({
        body: { user: toPublicUser(completed.user) },
        status: 200,
        requestId,
        setCookies: completed.setCookies,
      });
    } catch (error) {
      const errorCode = error instanceof AppError ? error.code : 'INTERNAL_ERROR';
      getLogger().error({
        event: 'auth.login',
        msg: 'login finalization failed',
        request_id: requestId,
        status: 'failed',
        error_code: errorCode,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'failed', error_code: errorCode },
        ipHash,
      });
      throw error;
    }
  });
}
