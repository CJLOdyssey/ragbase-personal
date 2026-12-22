import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { batchDocuments } from '@/lib/ingestion/documents';
import { parseBatchDocumentInput } from '@/lib/ingestion/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/** Atomically deletes, moves or updates tags for up to 100 owned documents. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/documents/batch', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseBatchDocumentInput(rawBody);
    const result = await batchDocuments(session.user.id, input);
    getLogger().info({
      event: 'document.batch',
      msg: 'batch document action applied',
      request_id: requestId,
      actor_user_id: session.user.id,
      action: input.action,
      requested_count: input.ids.length,
      updated_count: result.updated,
    });
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}
