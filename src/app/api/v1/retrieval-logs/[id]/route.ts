import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/ingestion/validation';
import { deleteRetrievalLog } from '@/lib/retrieval/logs';

export const dynamic = 'force-dynamic';

interface RetrievalLogRouteContext {
  params: Promise<{ id: string }>;
}

/** Deletes one owned standalone search-test history row; chat logs stay untouchable. */
export async function DELETE(
  request: Request,
  context: RetrievalLogRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/retrieval-logs/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const logId = parseResourceId(id, 'id');
    const result = await deleteRetrievalLog(session.user.id, logId);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}
