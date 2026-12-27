import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  createNoContentResponse,
  parseJsonBody,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import {
  deleteChatSession,
  getChatSessionDetail,
  updateChatSessionModel,
  updateChatSessionTitle,
} from '@/lib/chat/service';
import { parseUpdateSessionBody } from '@/lib/chat/validation';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';

export const dynamic = 'force-dynamic';

interface ChatSessionRouteContext {
  params: Promise<{ id: string }>;
}

/** Returns one active session and its chronological runs for the owner. */
export async function GET(request: Request, context: ChatSessionRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chat/sessions/{id}', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const sessionId = parseResourceId(id, 'id');
    const detail = await getChatSessionDetail(session.user.id, sessionId);
    return createJsonResponse({ body: detail, requestId, setCookies: session.setCookies });
  });
}

/** Renames one active session owned by the current user. */
export async function PATCH(request: Request, context: ChatSessionRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chat/sessions/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const sessionId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseUpdateSessionBody(rawBody);
    // 标题与模型互不影响：只传哪个就改哪个，避免一次动两处。
    if (input.model_id !== undefined) {
      await updateChatSessionModel(session.user.id, sessionId, input.model_id);
    }
    const updated =
      input.title !== undefined
        ? await updateChatSessionTitle(session.user.id, sessionId, input.title)
        : await getChatSessionDetail(session.user.id, sessionId);
    return createJsonResponse({ body: updated, requestId, setCookies: session.setCookies });
  });
}

/** Soft deletes one active session and its history after ensuring no run is active. */
export async function DELETE(
  request: Request,
  context: ChatSessionRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/chat/sessions/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const sessionId = parseResourceId(id, 'id');
    await deleteChatSession(session.user.id, sessionId);
    return createNoContentResponse({ requestId, setCookies: session.setCookies });
  });
}
