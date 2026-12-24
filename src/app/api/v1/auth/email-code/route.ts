import { z } from 'zod';
import { getAuth, getOtpMailer } from '@/lib/auth/auth';
import {
  issueAccountDeletionCode,
  revokeAccountDeletionCode,
} from '@/lib/auth/account_deletion_codes';
import { maskEmail } from '@/lib/auth/crypto';
import { toMappedAuthError } from '@/lib/auth/errors';
import {
  assertWriteOrigin,
  createNoContentResponse,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import { AuthRateLimiter, buildAuthRateLimitError } from '@/lib/auth/rate_limit';
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';
import { cleanupLoginOtp, writeAuditLog } from '@/lib/auth/service';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { getRedis } from '@/lib/redis/client';

export const dynamic = 'force-dynamic';

const emailCodeSchema = z.object({
  email: z.string().trim().toLowerCase().max(320).email(),
  purpose: z.enum(['login', 'delete_account']),
});

async function consumeRateLimit(email: string, ip: string) {
  try {
    const redis = await getRedis();
    return await new AuthRateLimiter(redis).consumeSend(email, ip);
  } catch {
    throw new AppError({
      code: 'SERVICE_UNAVAILABLE',
      message: '服务暂时不可用，请稍后重试',
      status: 503,
    });
  }
}

export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/auth/email-code', 'POST', request, async ({ requestId }) => {
    const startedAt = performance.now();
    const { email, purpose } = await parseJsonBody(request, emailCodeSchema);
    const ip = resolveClientIp(request);
    const ipHash = hashClientIp(ip);
    const maskedEmail = maskEmail(email);
    let actorUserId: string | null = null;
    let sessionSetCookies: string[] = [];

    if (purpose === 'delete_account') {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      if (session.user.email.toLowerCase() !== email) {
        throw new AppError({
          code: 'FORBIDDEN',
          message: '只能向当前账号邮箱发送确认验证码',
          status: 403,
        });
      }
      actorUserId = session.user.id;
      sessionSetCookies = session.setCookies;
    } else {
      assertWriteOrigin(request);
    }

    if (purpose === 'login' && !isLoginEmailAllowed(email, getServerConfig().authAllowedEmails)) {
      getLogger().warn({
        event: 'auth.otp_send',
        msg: 'login verification code denied for non-allowlisted email',
        request_id: requestId,
        purpose,
        status: 'denied',
        error_code: 'FORBIDDEN',
        email_masked: maskedEmail,
      });
      await writeAuditLog({
        action: 'auth.otp_send',
        metadata: { purpose, result: 'denied', error_code: 'FORBIDDEN' },
        ipHash,
      });
      throw new AppError({
        code: 'FORBIDDEN',
        message: '当前站点仅允许指定邮箱登录',
        status: 403,
      });
    }

    const decision = await consumeRateLimit(email, ip);
    if (!decision.allowed) {
      const spec = buildAuthRateLimitError(decision);
      getLogger().warn({
        event: 'auth.otp_send_rate_limited',
        msg: 'verification code send rate limited',
        request_id: requestId,
        purpose,
        scope: decision.scope,
        retry_after_seconds: decision.retryAfterSeconds,
        email_masked: maskedEmail,
      });
      await writeAuditLog({
        actorUserId,
        action: 'auth.otp_send',
        metadata: {
          purpose,
          result: 'rate_limited',
          scope: decision.scope,
        },
        ipHash,
      });
      throw new AppError(spec);
    }

    if (purpose === 'login') {
      try {
        const otp = await getAuth().api.createVerificationOTP({
          body: { email, type: 'sign-in' },
          headers: request.headers,
        });
        await getOtpMailer().sendOtp({
          to: email,
          code: String(otp),
          purpose: 'login',
        });
      } catch (error) {
        const mapped = toMappedAuthError(error);
        await cleanupLoginOtp(email).catch(() => {});
        const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
        getLogger().error({
          event: 'auth.otp_send',
          msg: 'login verification code send failed',
          request_id: requestId,
          purpose,
          status: 'failed',
          error_code: errorCode,
          email_masked: maskedEmail,
          latency_ms: Math.round(performance.now() - startedAt),
        });
        await writeAuditLog({
          action: 'auth.otp_send',
          metadata: { purpose, result: 'failed', error_code: errorCode },
          ipHash,
        });
        throw mapped;
      }

      getLogger().info({
        event: 'auth.otp_send',
        msg: 'login verification code sent',
        request_id: requestId,
        purpose,
        status: 'sent',
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        action: 'auth.otp_send',
        metadata: { purpose, result: 'sent' },
        ipHash,
      });
      return createNoContentResponse({ requestId });
    }

    const issued = await issueAccountDeletionCode({
      userId: actorUserId as string,
      email,
      ipHash,
    });
    try {
      await getOtpMailer().sendOtp({
        to: email,
        code: issued.code,
        purpose: 'delete_account',
      });
    } catch (error) {
      await revokeAccountDeletionCode(issued.id).catch(() => {});
      const mapped = toMappedAuthError(error);
      const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
      getLogger().error({
        event: 'auth.otp_send',
        msg: 'account deletion verification code send failed',
        request_id: requestId,
        purpose,
        status: 'failed',
        error_code: errorCode,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      await writeAuditLog({
        actorUserId,
        action: 'auth.otp_send',
        metadata: { purpose, result: 'failed', error_code: errorCode },
        ipHash,
      });
      throw mapped;
    }

    getLogger().info({
      event: 'auth.otp_send',
      msg: 'account deletion verification code sent',
      request_id: requestId,
      purpose,
      status: 'sent',
      email_masked: maskedEmail,
      latency_ms: Math.round(performance.now() - startedAt),
    });
    await writeAuditLog({
      actorUserId,
      action: 'auth.otp_send',
      metadata: { purpose, result: 'sent' },
      ipHash,
    });
    return createNoContentResponse({ requestId, setCookies: sessionSetCookies });
  });
}
