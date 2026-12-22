import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { restoreTrashItem } from '@/lib/trash/service';
import { parseTrashSelection } from '@/lib/trash/validation';

export const dynamic = 'force-dynamic';

/** Restores one top-level recycle bin item owned by the current user. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/trash/restore', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const selection = parseTrashSelection(rawBody);
    const restored = await restoreTrashItem(session.user.id, selection);
    getLogger().info({
      event: 'trash.restore',
      msg: 'recycle bin item restored',
      request_id: requestId,
      actor_user_id: session.user.id,
      resource_type: restored.resource_type,
      resource_id: restored.id,
    });
    return createJsonResponse({
      body: restored,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
