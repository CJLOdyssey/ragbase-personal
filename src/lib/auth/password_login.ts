import 'server-only';
import { getAuth } from '@/lib/auth/auth';
import { AppError } from '@/lib/errors/app_error';
import { mapAuthResponseError, toMappedAuthError } from './errors';
import { completeAuthResponse, type CompletedLogin } from './login_completion';
import { findUserByEmail } from './service';

/** Returns the public 403 used for suspended accounts on password login. */
export function accountSuspendedError(): AppError {
  return new AppError({
    code: 'ACCOUNT_SUSPENDED',
    message: '账号已被暂停，请联系管理员',
    status: 403,
  });
}

/**
 * Authenticates an active account with email + password through Better Auth,
 * then finalizes the session with the same side effects as OTP login.
 */
export async function loginWithPassword(input: {
  email: string;
  password: string;
  headers: Headers;
  ipHash: string | null;
}): Promise<CompletedLogin> {
  const existing = await findUserByEmail(input.email);
  if (existing?.status === 'suspended') {
    throw accountSuspendedError();
  }
  let response: Response;
  try {
    response = await getAuth().api.signInEmail({
      body: { email: input.email, password: input.password },
      headers: input.headers,
      asResponse: true,
    });
  } catch (error) {
    throw toMappedAuthError(error);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw mapAuthResponseError(response.status, body);
  }
  return completeAuthResponse({
    authResponse: response,
    email: input.email,
    ipHash: input.ipHash,
    method: 'password',
  });
}
