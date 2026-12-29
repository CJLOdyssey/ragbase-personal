import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { listDocumentIndexVersions } from '@/lib/ingestion/index_versions';
import { parseResourceId } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface DocumentIndexVersionsRouteContext {
  params: Promise<{ id: string }>;
}

/** Lists index version snapshots of one owned document, newest first. */
export async function GET(
  request: Request,
  context: DocumentIndexVersionsRouteContext,
): Promise<Response> {
  return runApiRoute(
    '/api/v1/documents/{id}/index-versions',
    'GET',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      const { id } = await context.params;
      const documentId = parseResourceId(id, 'id');
      const result = await listDocumentIndexVersions(session.user.id, documentId);
      return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
    },
  );
}
