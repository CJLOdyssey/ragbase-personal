import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { purgeTrashItem } from '@/lib/trash/service';
import { parseTrashSelection } from '@/lib/trash/validation';

export const dynamic = 'force-dynamic';

/** Accepts permanent purge of one top-level recycle bin item. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/trash/purge', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const selection = parseTrashSelection(rawBody);
    const result = await purgeTrashItem(session.user.id, selection, requestId);
    getLogger().info({
      event: 'trash.purge_accepted',
      msg: 'recycle bin item accepted for permanent purge',
      request_id: requestId,
      actor_user_id: session.user.id,
      resource_type: result.resource_type,
      resource_id: result.id,
    });
    return createJsonResponse({
      body: result,
      status: 202,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
