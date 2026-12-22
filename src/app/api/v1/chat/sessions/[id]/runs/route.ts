import { z } from 'zod';
import { assertWriteOrigin, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { createChatRun, startPreparedRun } from '@/lib/chat/service';
import { parseCreateRunBody } from '@/lib/chat/validation';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';

export const dynamic = 'force-dynamic';

interface ChatRunsRouteContext {
  params: Promise<{ id: string }>;
}

/** Creates one pending run and streams retrieval/model output as SSE events. */
export async function POST(request: Request, context: ChatRunsRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chat/sessions/{id}/runs', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const sessionId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateRunBody(rawBody);
    const prepared = await createChatRun(
      session.user.id,
      sessionId,
      input,
      request.headers.get('idempotency-key'),
    );
    return startPreparedRun({
      userId: session.user.id,
      runId: prepared.run.id,
      requestId,
      signal: request.signal,
    });
  });
}
