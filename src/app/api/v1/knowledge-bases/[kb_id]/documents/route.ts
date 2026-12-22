import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { listKnowledgeBaseDocuments } from '@/lib/ingestion/documents';
import { parseDocumentListQuery, parseResourceId } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseDocumentsRouteContext {
  params: Promise<{ kb_id: string }>;
}

/** Lists active documents inside one active knowledge base owned by the current user. */
export async function GET(
  request: Request,
  context: KnowledgeBaseDocumentsRouteContext,
): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{kbId}/documents',
    'GET',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      const { kb_id: rawKbId } = await context.params;
      const kbId = parseResourceId(rawKbId, 'kb_id');
      const query = parseDocumentListQuery(new URL(request.url), { fixedKbId: kbId });
      const result = await listKnowledgeBaseDocuments(session.user.id, kbId, query);
      return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
    },
  );
}
