import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  createNoContentResponse,
  parseJsonBody,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { deleteDocument, getDocument, updateDocument } from '@/lib/ingestion/documents';
import { parseResourceId, parseUpdateDocumentPatch } from '@/lib/ingestion/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

interface DocumentRouteContext {
  params: Promise<{ id: string }>;
}

/** Returns one active document owned by the current user. */
export async function GET(request: Request, context: DocumentRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/documents/{id}', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const documentId = parseResourceId(id, 'id');
    const result = await getDocument(session.user.id, documentId);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}

/** Updates metadata, folder placement, tags or the disabled flag of one document. */
export async function PATCH(request: Request, context: DocumentRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/documents/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const documentId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const patch = parseUpdateDocumentPatch(rawBody);
    const updated = await updateDocument(session.user.id, documentId, patch);
    getLogger().info({
      event: 'document.update',
      msg: 'document updated',
      request_id: requestId,
      actor_user_id: session.user.id,
      document_id: updated.id,
      kb_id: updated.kb_id,
      changed_fields: Object.keys(patch),
    });
    return createJsonResponse({ body: updated, requestId, setCookies: session.setCookies });
  });
}

/** Moves one active document and its chunks/import jobs to the recycle bin. */
export async function DELETE(request: Request, context: DocumentRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/documents/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const documentId = parseResourceId(id, 'id');
    await deleteDocument(session.user.id, documentId);
    getLogger().info({
      event: 'document.delete',
      msg: 'document moved to recycle bin',
      request_id: requestId,
      actor_user_id: session.user.id,
      document_id: documentId,
    });
    return createNoContentResponse({ requestId, setCookies: session.setCookies });
  });
}
