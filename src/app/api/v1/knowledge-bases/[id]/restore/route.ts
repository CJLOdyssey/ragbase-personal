import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { restoreKnowledgeBase } from '@/lib/knowledge/service';
import { parseResourceId } from '@/lib/knowledge/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

interface RestoreRouteContext {
  params: Promise<{ id: string }>;
}

/** Restores a soft-deleted knowledge base from the current user's recycle bin. */
export async function POST(request: Request, context: RestoreRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{id}/restore',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id } = await context.params;
      const kbId = parseResourceId(id, 'id');
      const restored = await restoreKnowledgeBase(session.user.id, kbId);
      getLogger().info({
        event: 'knowledge_base.restore',
        msg: 'knowledge base restored from recycle bin',
        request_id: requestId,
        actor_user_id: session.user.id,
        kb_id: restored.id,
      });
      return createJsonResponse({
        body: restored,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
