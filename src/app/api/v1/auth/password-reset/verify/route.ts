import { z } from 'zod';
import { maskEmail } from '@/lib/auth/crypto';
import { verifyResetCodeAndIssueTicket } from '@/lib/auth/email_codes';
import { writeAuditLog } from '@/lib/auth/service';
import { toMappedAuthError } from '@/lib/auth/errors';
import {
  assertWriteOrigin,
  createJsonResponse,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';
import { AuthFailureLimiter, buildLoginRateLimitError } from '@/lib/auth/rate_limit';
import { buildResetTicketCookie } from '@/lib/auth/reset_cookie';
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
  return runApiRoute(
    '/api/v1/auth/password-reset/verify',
    'POST',
    request,
    async ({ requestId }) => {
      const startedAt = performance.now();
      const { email, code } = await parseJsonBody(request, verifySchema);
      assertWriteOrigin(request);
      const ip = resolveClientIp(request);
      const ipHash = hashClientIp(ip);
      const maskedEmail = maskEmail(email);

      if (!isLoginEmailAllowed(email, getServerConfig().authAllowedEmails)) {
        throw new AppError({
          code: 'FORBIDDEN',
          message: '当前站点仅允许指定邮箱登录或注册',
          status: 403,
        });
      }

      const limiter = await getFailureLimiter();
      const limiterScope = `reset:${email}`;
      const decision = await limiter.checkCodeVerify(limiterScope, ip);
      if (!decision.allowed) {
        const spec = buildLoginRateLimitError(decision);
        await writeAuditLog({
          action: 'auth.password_reset_verify',
          metadata: { result: 'rate_limited', scope: decision.scope, error_code: spec.code },
          ipHash,
        });
        throw new AppError(spec);
      }

      try {
        const verified = await verifyResetCodeAndIssueTicket({ email, code });
        await limiter.clearCodeVerifyFailure(limiterScope, ip).catch(() => {});
        await writeAuditLog({
          actorUserId: verified.userId,
          action: 'auth.password_reset_verify',
          resourceType: 'user',
          resourceId: verified.userId,
          metadata: { result: 'verified', email_masked: maskedEmail },
          ipHash,
        });
        getLogger().info({
          event: 'auth.password_reset',
          msg: 'password reset code verified',
          request_id: requestId,
          status: 'verified',
          user_id: verified.userId,
          email_masked: maskedEmail,
          latency_ms: Math.round(performance.now() - startedAt),
        });
        return createJsonResponse({
          body: { expires_in: 600 },
          status: 200,
          requestId,
          setCookies: [buildResetTicketCookie(verified.ticket)],
        });
      } catch (error) {
        const mapped = toMappedAuthError(error);
        if (isCodeFailure(mapped)) {
          await limiter.recordCodeVerifyFailure(limiterScope, ip).catch(() => {});
        }
        await writeAuditLog({
          action: 'auth.password_reset_verify',
          metadata: {
            result: 'failed',
            error_code: mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR',
          },
          ipHash,
        });
        getLogger().warn({
          event: 'auth.password_reset',
          msg: 'password reset code verification failed',
          request_id: requestId,
          status: 'failed',
          error_code: mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR',
          email_masked: maskedEmail,
          latency_ms: Math.round(performance.now() - startedAt),
        });
        throw mapped;
      }
    },
  );
}
