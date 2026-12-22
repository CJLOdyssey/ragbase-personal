import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  createNoContentResponse,
  parseJsonBody,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { deleteCollection, updateCollection } from '@/lib/knowledge/service';
import { parseResourceId, parseUpdateCollectionPatch } from '@/lib/knowledge/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

interface CollectionRouteContext {
  params: Promise<{ id: string }>;
}

/** Renames or moves a folder inside its knowledge base. */
export async function PATCH(request: Request, context: CollectionRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/collections/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const collectionId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const patch = parseUpdateCollectionPatch(rawBody);
    const updated = await updateCollection(session.user.id, collectionId, patch);
    getLogger().info({
      event: 'collection.update',
      msg: 'collection updated',
      request_id: requestId,
      actor_user_id: session.user.id,
      kb_id: updated.kb_id,
      collection_id: updated.id,
      changed_fields: Object.keys(patch),
    });
    return createJsonResponse({
      body: updated,
      requestId,
      setCookies: session.setCookies,
    });
  });
}

/** Soft-deletes a folder subtree and moves its active documents to the parent folder. */
export async function DELETE(request: Request, context: CollectionRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/collections/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const collectionId = parseResourceId(id, 'id');
    await deleteCollection(session.user.id, collectionId);
    getLogger().info({
      event: 'collection.delete',
      msg: 'collection moved to recycle bin',
      request_id: requestId,
      actor_user_id: session.user.id,
      collection_id: collectionId,
    });
    return createNoContentResponse({ requestId, setCookies: session.setCookies });
  });
}
