import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { createKnowledgeBase, listKnowledgeBases } from '@/lib/knowledge/service';
import { parseCreateKnowledgeBase, parseKnowledgeBaseListQuery } from '@/lib/knowledge/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/** Lists the current user's active knowledge bases with pagination and name search. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/knowledge-bases', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const query = parseKnowledgeBaseListQuery(new URL(request.url));
    const result = await listKnowledgeBases(session.user.id, query);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}

/** Creates a knowledge base owned by the authenticated user. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/knowledge-bases', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateKnowledgeBase(rawBody);
    const created = await createKnowledgeBase(session.user.id, input);
    getLogger().info({
      event: 'knowledge_base.create',
      msg: 'knowledge base created',
      request_id: requestId,
      actor_user_id: session.user.id,
      kb_id: created.id,
    });
    return createJsonResponse({
      body: created,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
