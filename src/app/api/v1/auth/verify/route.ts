import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getAuth } from '@/lib/auth/auth';
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';
import { defaultDisplayName, maskEmail } from '@/lib/auth/crypto';
import { mapAuthResponseError, toMappedAuthError } from '@/lib/auth/errors';
import {
  assertWriteOrigin,
  createJsonResponse,
  extractSetCookies,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import {
  finalizeLoginUser,
  findUserByEmail,
  releaseDeletedEmailIfNeeded,
  verifyLoginCodeForSuspendedAccount,
  writeAuditLog,
} from '@/lib/auth/service';
import { toPublicUser } from '@/lib/auth/session';
import { getDb } from '@/lib/db/client';
import { sessions } from '@/lib/db/schema';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

const verifySchema = z.object({
  email: z.string().trim().toLowerCase().max(320).email(),
  code: z.string().regex(/^\d{6}$/, '验证码应为 6 位数字'),
});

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
    const auth = getAuth();

    const existingUser = await findUserByEmail(email);
    if (existingUser && existingUser.status === 'suspended') {
      try {
        await verifyLoginCodeForSuspendedAccount(email, code);
      } catch (error) {
        const mapped = toMappedAuthError(error);
        const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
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
    if (existingUser && existingUser.status === 'deleted') {
      await releaseDeletedEmailIfNeeded(email);
    }

    let authResponse: Response;
    try {
      authResponse = await auth.api.signInEmailOTP({
        body: { email, otp: code, name: defaultDisplayName(email) },
        headers: request.headers,
        asResponse: true,
      });
    } catch (error) {
      const mapped = toMappedAuthError(error);
      const errorCode = mapped instanceof AppError ? mapped.code : 'INTERNAL_ERROR';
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

    const setCookies = extractSetCookies(authResponse.headers);
    const payload = (await authResponse.json().catch(() => null)) as {
      user?: { id?: string };
      token?: string;
    } | null;
    if (!payload?.user?.id || !payload.token) {
      throw new AppError({
        code: 'INTERNAL_ERROR',
        message: '服务暂时不可用，请稍后重试',
        status: 500,
      });
    }

    try {
      const finalized = await finalizeLoginUser({
        userId: payload.user.id,
        email,
        ipHash,
      });
      getLogger().info({
        event: 'auth.login',
        msg: 'login succeeded',
        request_id: requestId,
        status: 'success',
        user_id: finalized.id,
        email_masked: maskedEmail,
        latency_ms: Math.round(performance.now() - startedAt),
      });
      return createJsonResponse({
        body: { user: toPublicUser(finalized) },
        status: 200,
        requestId,
        setCookies,
      });
    } catch (error) {
      await getDb()
        .delete(sessions)
        .where(eq(sessions.token, payload.token))
        .catch(() => {});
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
