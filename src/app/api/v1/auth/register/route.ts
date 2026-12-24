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
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';
import { AuthFailureLimiter, buildLoginRateLimitError } from '@/lib/auth/rate_limit';
import { registerWithEmailCode } from '@/lib/auth/register';
import { writeAuditLog } from '@/lib/auth/service';
import { toPublicUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis/client';

export const dynamic = 'force-dynamic';

const registerSchema = z
  .object({
    email: z.string().trim().toLowerCase().max(320).email(),
    password: z.string().min(1).max(1024),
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
  return runApiRoute('/api/v1/auth/register', 'POST', request, async ({ requestId }) => {
    const startedAt = performance.now();
    const { email, password, code } = await parseJsonBody(request, registerSchema);
    assertWriteOrigin(request, { requireExplicit: true });
    const ip = resolveClientIp(request);
    const ipHash = hashClientIp(ip);
    const maskedEmail = maskEmail(email);

    if (!isLoginEmailAllowed(email, getServerConfig().authAllowedEmails)) {
      await writeAuditLog({
        action: 'auth.register',
        metadata: { result: 'denied', error_code: 'FORBIDDEN' },
        ipHash,
      });
      throw new AppError({
        code: 'FORBIDDEN',
        message: '当前站点仅允许指定邮箱登录或注册',
        status: 403,
      });
    }

    const limiter = await getFailureLimiter();
    const limiterScope = `register:${email}`;
    const decision = await limiter.checkCodeVerify(limiterScope, ip);
    if (!decision.allowed) {
      const spec = buildLoginRateLimitError(decision);
      await writeAuditLog({
        action: 'auth.register',
        metadata: { result: 'rate_limited', scope: decision.scope, error_code: spec.code },
        ipHash,
      });
      throw new AppError(spec);
    }

    let createdUser;
    try {
      createdUser = await registerWithEmailCode({ email, password, code });
    } catch (error) {
      const mapped = toMappedAuthError(error);
      if (isCodeFailure(mapped)) {
        await limiter.recordCodeVerifyFailure(limiterScope, ip);
      }
      const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
      getLogger().warn({
        event: 'auth.register',
        msg: 'registration rejected',
        request_id: requestId,
        status: 'failed',
        error_code: errorCode,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        action: 'auth.register',
        metadata: { result: 'failed', error_code: errorCode },
        ipHash,
      });
      throw mapped;
    }

    await limiter.clearCodeVerifyFailure(limiterScope, ip).catch(() => {});

    let signInResponse: Response;
    try {
      signInResponse = await getAuth().api.signInEmail({
        body: { email, password },
        headers: request.headers,
        asResponse: true,
      });
      if (!signInResponse.ok) {
        const body = await signInResponse.json().catch(() => null);
        const mapped = mapAuthResponseError(signInResponse.status, body);
        getLogger().error({
          event: 'auth.register',
          msg: 'registered account auto-login rejected',
          request_id: requestId,
          status: 'created_login_failed',
          error_code: mapped.code,
          user_id: createdUser.id,
          email_masked: maskedEmail,
        });
        await writeAuditLog({
          actorUserId: createdUser.id,
          action: 'auth.register',
          resourceType: 'user',
          resourceId: createdUser.id,
          metadata: { result: 'created_login_failed', error_code: mapped.code },
          ipHash,
        });
        throw new AppError({
          code: 'SERVICE_UNAVAILABLE',
          message: '账号已创建，但自动登录失败，请直接前往登录',
          status: 503,
        });
      }
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      const mapped = toMappedAuthError(error);
      getLogger().error({
        event: 'auth.register',
        msg: 'registered account auto-login failed',
        request_id: requestId,
        status: 'created_login_failed',
        error_code: mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR',
        user_id: createdUser.id,
        email_masked: maskedEmail,
      });
      await writeAuditLog({
        actorUserId: createdUser.id,
        action: 'auth.register',
        resourceType: 'user',
        resourceId: createdUser.id,
        metadata: {
          result: 'created_login_failed',
          error_code: mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR',
        },
        ipHash,
      });
      throw new AppError({
        code: 'SERVICE_UNAVAILABLE',
        message: '账号已创建，但自动登录失败，请直接前往登录',
        status: 503,
      });
    }

    const completed = await completeAuthResponse({
      authResponse: signInResponse,
      email,
      ipHash,
      method: 'register',
    });
    await writeAuditLog({
      actorUserId: completed.user.id,
      action: 'auth.register',
      resourceType: 'user',
      resourceId: completed.user.id,
      metadata: { result: 'success', method: 'register' },
      ipHash,
    });
    getLogger().info({
      event: 'auth.register',
      msg: 'registration succeeded',
      request_id: requestId,
      status: 'success',
      user_id: completed.user.id,
      email_masked: maskedEmail,
      latency_ms: Math.round(performance.now() - startedAt),
    });
    getLogger().info({
      event: 'auth.login',
      msg: 'user logged in',
      request_id: requestId,
      status: 'success',
      method: 'register',
      user_id: completed.user.id,
      email_masked: maskedEmail,
    });
    return createJsonResponse({
      body: { user: toPublicUser(completed.user) },
      status: 201,
      requestId,
      setCookies: completed.setCookies,
    });
  });
}
