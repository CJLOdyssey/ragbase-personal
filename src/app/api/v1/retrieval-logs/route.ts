import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { listRetrievalLogs } from '@/lib/retrieval/logs';
import { parseRetrievalLogListQuery } from '@/lib/retrieval/validation';

export const dynamic = 'force-dynamic';

/** Lists the authenticated user's own retrieval logs with standard pagination. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/retrieval-logs', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const query = parseRetrievalLogListQuery(new URL(request.url));
    const result = await listRetrievalLogs(session.user.id, query);
    return createJsonResponse({
      body: result,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
