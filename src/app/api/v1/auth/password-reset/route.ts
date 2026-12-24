import { z } from 'zod';
import { maskEmail } from '@/lib/auth/crypto';
import { findResetTicketScope } from '@/lib/auth/email_codes';
import { toMappedAuthError } from '@/lib/auth/errors';
import {
  assertWriteOrigin,
  createNoContentResponse,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';
import { resetPasswordWithTicket } from '@/lib/auth/password_reset';
import { AuthFailureLimiter, buildLoginRateLimitError } from '@/lib/auth/rate_limit';
import {
  clearResetTicketCookie,
  clearSessionCookie,
  readResetTicket,
} from '@/lib/auth/reset_cookie';
import { writeAuditLog } from '@/lib/auth/service';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis/client';

export const dynamic = 'force-dynamic';

const resetSchema = z.object({ password: z.string().min(1).max(1024) }).strict();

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
  return runApiRoute('/api/v1/auth/password-reset', 'POST', request, async ({ requestId }) => {
    const startedAt = performance.now();
    const { password } = await parseJsonBody(request, resetSchema);
    assertWriteOrigin(request, { requireExplicit: true });
    const ip = resolveClientIp(request);
    const ipHash = hashClientIp(ip);
    const ticket = readResetTicket(request);
    const scope = ticket ? await findResetTicketScope(ticket) : null;
    const email = scope?.email ?? null;
    const maskedEmail = email ? maskEmail(email) : '***';

    if (email && !isLoginEmailAllowed(email, getServerConfig().authAllowedEmails)) {
      throw new AppError({
        code: 'FORBIDDEN',
        message: '当前站点仅允许指定邮箱登录或注册',
        status: 403,
      });
    }

    const limiter = await getFailureLimiter();
    const decision = await limiter.checkPasswordReset(email, ip);
    if (!decision.allowed) {
      const spec = buildLoginRateLimitError(decision);
      await writeAuditLog({
        action: 'auth.password_reset',
        metadata: { result: 'rate_limited', scope: decision.scope, error_code: spec.code },
        ipHash,
      });
      throw new AppError(spec);
    }

    try {
      const reset = await resetPasswordWithTicket({ ticket, password });
      await limiter.clearPasswordResetFailure(email, ip).catch(() => {});
      await writeAuditLog({
        actorUserId: reset.userId,
        action: 'auth.password_reset',
        resourceType: 'user',
        resourceId: reset.userId,
        metadata: { result: 'success', email_masked: maskedEmail },
        ipHash,
      });
      getLogger().info({
        event: 'auth.password_reset',
        msg: 'password reset completed',
        request_id: requestId,
        status: 'success',
        user_id: reset.userId,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      return createNoContentResponse({
        requestId,
        setCookies: [clearResetTicketCookie(), clearSessionCookie()],
      });
    } catch (error) {
      const mapped = toMappedAuthError(error);
      const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
      if (error instanceof AppError && error.code === 'RESET_TICKET_INVALID') {
        await limiter.recordPasswordResetFailure(email, ip).catch(() => {});
        await writeAuditLog({
          action: 'auth.password_reset_invalid_ticket',
          metadata: { result: 'failed', error_code: errorCode },
          ipHash,
        });
      }
      getLogger().warn({
        event: 'auth.password_reset',
        msg: 'password reset failed',
        request_id: requestId,
        status: 'failed',
        error_code: errorCode,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      throw mapped;
    }
  });
}
