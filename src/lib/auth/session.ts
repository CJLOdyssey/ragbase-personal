import 'server-only';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getAuth } from './auth';
import { mapAuthResponseError, rethrowMappedAuthError } from './errors';
import { extractSetCookies } from './http';

export type DbUser = typeof users.$inferSelect;

export interface PublicUser {
  id: string;
  email: string;
  display_name: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended' | 'deleted';
  created_at: string;
}

export function toPublicUser(user: DbUser): PublicUser {
  return {
    id: user.id,
    email: user.email,
    display_name: user.displayName ?? user.email.split('@')[0] ?? '用户',
    role: user.role === 'admin' ? 'admin' : 'user',
    status: user.status === 'suspended' || user.status === 'deleted' ? user.status : 'active',
    created_at: user.createdAt.toISOString(),
  };
}

export function unauthenticatedError(): AppError {
  return new AppError({
    code: 'UNAUTHENTICATED',
    message: '请先登录',
    status: 401,
  });
}

export interface SessionLookup {
  user: DbUser | null;
  setCookies: string[];
}

export interface AuthenticatedSession {
  user: DbUser;
  setCookies: string[];
}

/**
 * Reads the server-side session and optionally forwards Better Auth's sliding
 * renewal cookie. Suspended/deleted accounts are rejected and signed out.
 */
export async function getSessionLookup(request: Request): Promise<SessionLookup> {
  let response: Response;
  try {
    response = await getAuth().api.getSession({
      headers: request.headers,
      asResponse: true,
    });
  } catch (error) {
    rethrowMappedAuthError(error);
  }

  const setCookies = extractSetCookies(response.headers);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) {
      return { user: null, setCookies };
    }
    throw mapAuthResponseError(response.status, body);
  }

  const payload = (await response.json().catch(() => null)) as {
    user?: { id?: string };
    session?: { id?: string };
  } | null;
  if (!payload?.user?.id || !payload.session) {
    return { user: null, setCookies };
  }

  const [dbUser] = await getDb().select().from(users).where(eq(users.id, payload.user.id)).limit(1);

  if (!dbUser || dbUser.status !== 'active') {
    try {
      const signOutResponse = await getAuth().api.signOut({
        headers: request.headers,
        asResponse: true,
      });
      return { user: null, setCookies: extractSetCookies(signOutResponse.headers) };
    } catch (error) {
      rethrowMappedAuthError(error);
    }
  }

  return { user: dbUser, setCookies };
}

/** Requires an active authenticated user or raises `UNAUTHENTICATED`. */
export async function requireAuthenticatedUser(request: Request): Promise<AuthenticatedSession> {
  const lookup = await getSessionLookup(request);
  if (!lookup.user) {
    throw unauthenticatedError();
  }
  return { user: lookup.user, setCookies: lookup.setCookies };
}
