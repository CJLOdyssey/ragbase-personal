import { assertWriteOrigin } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { retryChatRun, startPreparedRun } from '@/lib/chat/service';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';

export const dynamic = 'force-dynamic';

interface ChatRetryRouteContext {
  params: Promise<{ id: string }>;
}

/** Creates a fresh run from a terminal run and streams its SSE answer. */
export async function POST(request: Request, context: ChatRetryRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chat/runs/{id}/retry', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const runId = parseResourceId(id, 'id');
    const prepared = await retryChatRun(
      session.user.id,
      runId,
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
