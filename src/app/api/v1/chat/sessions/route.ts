import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { createChatSession, listChatSessions } from '@/lib/chat/service';
import { parseChatListQuery, parseCreateSessionBody } from '@/lib/chat/validation';
import { runApiRoute } from '@/lib/http/api_route';

export const dynamic = 'force-dynamic';

/** Lists active chat sessions owned by the authenticated user, newest first. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/chat/sessions', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const query = parseChatListQuery(new URL(request.url));
    const result = await listChatSessions(session.user.id, query);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}

/** Creates a chat session with optional title and owned active knowledge bases. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/chat/sessions', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateSessionBody(rawBody);
    const created = await createChatSession(session.user.id, input);
    return createJsonResponse({
      body: created,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
