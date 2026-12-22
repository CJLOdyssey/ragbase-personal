import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { createCollection, listCollections } from '@/lib/knowledge/service';
import { parseCreateCollection, parseResourceId } from '@/lib/knowledge/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

interface CollectionsRouteContext {
  params: Promise<{ kb_id: string }>;
}

/** Lists active folders of an owned active knowledge base as a flat parent_id tree. */
export async function GET(request: Request, context: CollectionsRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{kbId}/collections',
    'GET',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      const { kb_id } = await context.params;
      const kbId = parseResourceId(kb_id, 'kbId');
      const result = await listCollections(session.user.id, kbId);
      return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
    },
  );
}

/** Creates a folder under an owned active knowledge base. */
export async function POST(request: Request, context: CollectionsRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{kbId}/collections',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { kb_id } = await context.params;
      const kbId = parseResourceId(kb_id, 'kbId');
      const rawBody = await parseJsonBody(request, z.unknown());
      const input = parseCreateCollection(rawBody);
      const created = await createCollection(session.user.id, kbId, input);
      getLogger().info({
        event: 'collection.create',
        msg: 'collection created',
        request_id: requestId,
        actor_user_id: session.user.id,
        kb_id: kbId,
        collection_id: created.id,
      });
      return createJsonResponse({
        body: created,
        status: 201,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
