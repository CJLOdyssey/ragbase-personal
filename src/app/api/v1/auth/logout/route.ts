import { getAuth } from '@/lib/auth/auth';
import { mapAuthResponseError, rethrowMappedAuthError } from '@/lib/auth/errors';
import {
  assertWriteOrigin,
  createNoContentResponse,
  extractSetCookies,
  hashClientIp,
  requestHasSessionCookie,
  resolveClientIp,
} from '@/lib/auth/http';
import { writeAuditLog } from '@/lib/auth/service';
import { getSessionLookup } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/auth/logout', 'POST', request, async ({ requestId }) => {
    const hasCookie = requestHasSessionCookie(request);
    assertWriteOrigin(request, { requireExplicit: hasCookie });

    let sessionUserId: string | null = null;
    if (hasCookie) {
      try {
        const lookup = await getSessionLookup(request);
        sessionUserId = lookup.user?.id ?? null;
      } catch {
        // Logout remains idempotent even if the session was already invalid.
      }
    }

    let response: Response;
    try {
      response = await getAuth().api.signOut({
        headers: request.headers,
        asResponse: true,
      });
    } catch (error) {
      rethrowMappedAuthError(error);
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw mapAuthResponseError(response.status, body);
    }

    const setCookies = extractSetCookies(response.headers);
    const ipHash = hashClientIp(resolveClientIp(request));
    if (sessionUserId) {
      await writeAuditLog({
        actorUserId: sessionUserId,
        action: 'auth.logout',
        resourceType: 'user',
        resourceId: sessionUserId,
        metadata: { result: 'success' },
        ipHash,
      });
    }
    getLogger().info({
      event: 'auth.logout',
      msg: 'logout completed',
      request_id: requestId,
      status: sessionUserId ? 'success' : 'no_session',
      user_id: sessionUserId ?? undefined,
    });
    return createNoContentResponse({ requestId, setCookies });
  });
}
