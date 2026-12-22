import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { createMemory, listMemories } from '@/lib/memory/service';
import { parseCreateMemoryBody } from '@/lib/memory/validation';

export const dynamic = 'force-dynamic';

/** Lists active long-term memories owned by the current user, newest first. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/memories', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const items = await listMemories(session.user.id);
    return createJsonResponse({ body: items, requestId, setCookies: session.setCookies });
  });
}

/** Creates a long-term memory for the current user within quota. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/memories', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateMemoryBody(rawBody);
    const created = await createMemory(session.user.id, input);
    return createJsonResponse({
      body: created,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
