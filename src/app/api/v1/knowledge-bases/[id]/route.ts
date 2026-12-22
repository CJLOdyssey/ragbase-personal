import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  createNoContentResponse,
  parseJsonBody,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import {
  getKnowledgeBase,
  softDeleteKnowledgeBase,
  updateKnowledgeBase,
} from '@/lib/knowledge/service';
import { parseResourceId, parseUpdateKnowledgeBasePatch } from '@/lib/knowledge/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseRouteContext {
  params: Promise<{ id: string }>;
}

/** Returns one active knowledge base owned by the current user. */
export async function GET(request: Request, context: KnowledgeBaseRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/knowledge-bases/{id}', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const kbId = parseResourceId(id, 'id');
    const result = await getKnowledgeBase(session.user.id, kbId);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}

/** Updates name, description, icon, embedding model or settings of an active knowledge base. */
export async function PATCH(
  request: Request,
  context: KnowledgeBaseRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/knowledge-bases/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const kbId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const patch = parseUpdateKnowledgeBasePatch(rawBody);
    const updated = await updateKnowledgeBase(session.user.id, kbId, patch);
    getLogger().info({
      event: 'knowledge_base.update',
      msg: 'knowledge base updated',
      request_id: requestId,
      actor_user_id: session.user.id,
      kb_id: updated.id,
      changed_fields: Object.keys(patch),
    });
    return createJsonResponse({
      body: updated,
      requestId,
      setCookies: session.setCookies,
    });
  });
}

/** Moves an active knowledge base to the recycle bin with cascade soft deletion. */
export async function DELETE(
  request: Request,
  context: KnowledgeBaseRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/knowledge-bases/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const kbId = parseResourceId(id, 'id');
    await softDeleteKnowledgeBase(session.user.id, kbId);
    getLogger().info({
      event: 'knowledge_base.delete',
      msg: 'knowledge base moved to recycle bin',
      request_id: requestId,
      actor_user_id: session.user.id,
      kb_id: kbId,
    });
    return createNoContentResponse({ requestId, setCookies: session.setCookies });
  });
}
