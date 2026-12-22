import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { listDocuments } from '@/lib/ingestion/documents';
import { parseDocumentListQuery } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

/** Lists active documents across the current user's active knowledge bases. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/documents', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const query = parseDocumentListQuery(new URL(request.url));
    const result = await listDocuments(session.user.id, query);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}
