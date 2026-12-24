import 'server-only';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { sessions } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { extractSetCookies } from './http';
import { finalizeLoginUser } from './service';
import type { DbUser } from './session';

export interface CompletedLogin {
  user: DbUser;
  setCookies: string[];
  token: string;
}

/**
 * Shared completion step for OTP, password and registration logins: reads the
 * Better Auth response, finalizes account side effects and removes the fresh
 * session if finalization fails.
 */
export async function completeAuthResponse(input: {
  authResponse: Response;
  email: string;
  ipHash: string | null;
  method: 'otp' | 'password' | 'register';
}): Promise<CompletedLogin> {
  const setCookies = extractSetCookies(input.authResponse.headers);
  const payload = (await input.authResponse.json().catch(() => null)) as {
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
    const user = await finalizeLoginUser({
      userId: payload.user.id,
      email: input.email,
      ipHash: input.ipHash,
      method: input.method,
    });
    return { user, setCookies, token: payload.token };
  } catch (error) {
    await getDb()
      .delete(sessions)
      .where(eq(sessions.token, payload.token))
      .catch(() => {});
    throw error;
  }
}
