import { z } from 'zod';
import { maskEmail } from '@/lib/auth/crypto';
import {
  createJsonResponse,
  assertWriteOrigin,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import { AuthFailureLimiter, buildLoginRateLimitError } from '@/lib/auth/rate_limit';
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';
import { loginWithPassword } from '@/lib/auth/password_login';
import { writeAuditLog } from '@/lib/auth/service';
import { toPublicUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis/client';

export const dynamic = 'force-dynamic';

const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().max(320).email(),
    password: z.string().min(1).max(1024),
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

export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/auth/login/password', 'POST', request, async ({ requestId }) => {
    const startedAt = performance.now();
    const { email, password } = await parseJsonBody(request, loginSchema);
    assertWriteOrigin(request);
    const ip = resolveClientIp(request);
    const ipHash = hashClientIp(ip);
    const maskedEmail = maskEmail(email);

    if (!isLoginEmailAllowed(email, getServerConfig().authAllowedEmails)) {
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'denied', method: 'password', error_code: 'FORBIDDEN' },
        ipHash,
      });
      throw new AppError({
        code: 'FORBIDDEN',
        message: '当前站点仅允许指定邮箱登录',
        status: 403,
      });
    }

    const limiter = await getFailureLimiter();
    const decision = await limiter.checkPasswordLogin(email, ip);
    if (!decision.allowed) {
      const spec = buildLoginRateLimitError(decision);
      getLogger().warn({
        event: 'auth.login_rate_limited',
        msg: 'password login attempts rate limited',
        request_id: requestId,
        scope: decision.scope,
        retry_after_seconds: decision.retryAfterSeconds,
        email_masked: maskedEmail,
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: {
          result: 'rate_limited',
          method: 'password',
          scope: decision.scope,
          error_code: spec.code,
        },
        ipHash,
      });
      throw new AppError(spec);
    }

    try {
      const completed = await loginWithPassword({
        email,
        password,
        headers: request.headers,
        ipHash,
      });
      await limiter.clearPasswordLoginFailure(email, ip).catch(() => {});
      getLogger().info({
        event: 'auth.login',
        msg: 'password login succeeded',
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
      const appError = error instanceof AppError ? error : undefined;
      if (appError?.code === 'AUTH_INVALID_CREDENTIALS') {
        await limiter.recordPasswordLoginFailure(email, ip).catch(() => {});
      }
      const errorCode = appError?.code ?? 'INTERNAL_ERROR';
      getLogger().warn({
        event: 'auth.login_failed',
        msg: 'password login failed',
        request_id: requestId,
        status: 'failed',
        method: 'password',
        error_code: errorCode,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        action: 'auth.login_failed',
        resourceType: 'user',
        metadata: { result: 'failed', method: 'password', error_code: errorCode },
        ipHash,
      });
      throw error;
    }
  });
}
