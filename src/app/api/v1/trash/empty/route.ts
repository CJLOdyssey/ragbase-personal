import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { emptyTrash } from '@/lib/trash/service';

export const dynamic = 'force-dynamic';

/** Accepts permanent purge of every top-level recycle bin item for the user. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/trash/empty', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const result = await emptyTrash(session.user.id, requestId);
    getLogger().info({
      event: 'trash.empty_accepted',
      msg: 'recycle bin empty request accepted',
      request_id: requestId,
      actor_user_id: session.user.id,
      accepted_count: result.accepted,
    });
    return createJsonResponse({
      body: result,
      status: 202,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
