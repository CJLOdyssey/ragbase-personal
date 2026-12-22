import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { listDocumentChunks } from '@/lib/ingestion/chunks';
import { parseChunkListQuery, parseResourceId } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface DocumentChunksRouteContext {
  params: Promise<{ id: string }>;
}

/** Lists non-deleted chunks for one accessible document ordered by chunk_index. */
export async function GET(
  request: Request,
  context: DocumentChunksRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/documents/{id}/chunks', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const documentId = parseResourceId(id, 'id');
    const query = parseChunkListQuery(new URL(request.url));
    const result = await listDocumentChunks(session.user.id, documentId, query);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}
