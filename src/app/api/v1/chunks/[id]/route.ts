import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { deleteChunk, updateChunk } from '@/lib/ingestion/chunks';
import { parseResourceId, parseUpdateChunkPatch } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface ChunkRouteContext {
  params: Promise<{ id: string }>;
}

/** Updates chunk text, enabled state or tags; text edits queue a real rebuild. */
export async function PATCH(request: Request, context: ChunkRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chunks/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const chunkId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const patch = parseUpdateChunkPatch(rawBody);
    const updated = await updateChunk({ requestId, userId: session.user.id, chunkId }, patch);
    return createJsonResponse({ body: updated, requestId, setCookies: session.setCookies });
  });
}

/** Soft-deletes one chunk (and its supplemental indexes) and recalculates chunk_count. */
export async function DELETE(request: Request, context: ChunkRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chunks/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const chunkId = parseResourceId(id, 'id');
    const result = await deleteChunk({ userId: session.user.id, chunkId });
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}
