import 'server-only';
import { normalizeEmail } from '@/lib/auth/crypto';
import { hashClientIp, resolveClientIp } from '@/lib/auth/http';
import { writeAuditLog } from '@/lib/auth/service';
import { requireAuthenticatedUser, type AuthenticatedSession } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';

/** Checks both persisted role and the current ADMIN_EMAILS allowlist. */
export function isAuthorizedAdmin(
  user: { role: string; email: string },
  adminEmails: string[],
): boolean {
  return user.role === 'admin' && adminEmails.includes(normalizeEmail(user.email));
}

/**
 * Requires an authenticated admin whose email is still in `ADMIN_EMAILS`.
 *
 * The allowlist is evaluated on every request, so removing an email takes
 * effect immediately on the next admin call. Denied attempts are audited.
 */
export async function requireAdminSession(
  request: Request,
  context: { route: string; requestId: string },
): Promise<AuthenticatedSession> {
  const session = await requireAuthenticatedUser(request);
  const config = getServerConfig();
  if (!isAuthorizedAdmin(session.user, config.adminEmails)) {
    const ipHash = hashClientIp(resolveClientIp(request));
    getLogger().warn({
      event: 'admin.access_denied',
      msg: 'admin access denied',
      request_id: context.requestId,
      user_id: session.user.id,
      route: context.route,
    });
    await writeAuditLog({
      actorUserId: session.user.id,
      action: 'admin.access_denied',
      resourceType: 'admin',
      metadata: { route: context.route, result: 'denied' },
      ipHash,
    });
    throw new AppError({
      code: 'FORBIDDEN',
      message: '没有权限执行该操作',
      status: 403,
    });
  }
  return session;
}
