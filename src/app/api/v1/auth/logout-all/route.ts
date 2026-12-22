import { getAuth } from '@/lib/auth/auth';
import { mapAuthResponseError, rethrowMappedAuthError } from '@/lib/auth/errors';
import {
  assertWriteOrigin,
  createNoContentResponse,
  extractSetCookies,
  hashClientIp,
  resolveClientIp,
} from '@/lib/auth/http';
import { writeAuditLog } from '@/lib/auth/service';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/auth/logout-all', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });

    let response: Response;
    try {
      response = await getAuth().api.revokeSessions({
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

    const ipHash = hashClientIp(resolveClientIp(request));
    await writeAuditLog({
      actorUserId: session.user.id,
      action: 'auth.logout_all',
      resourceType: 'user',
      resourceId: session.user.id,
      metadata: { result: 'success' },
      ipHash,
    });
    getLogger().info({
      event: 'auth.logout_all',
      msg: 'all sessions revoked',
      request_id: requestId,
      status: 'success',
      user_id: session.user.id,
    });
    return createNoContentResponse({
      requestId,
      setCookies: extractSetCookies(response.headers),
    });
  });
}
