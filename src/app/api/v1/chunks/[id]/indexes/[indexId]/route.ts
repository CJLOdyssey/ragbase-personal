import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { deleteChunkIndex, updateChunkIndex } from '@/lib/ingestion/chunks';
import { parseResourceId, parseUpdateChunkIndexInput } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface ChunkIndexRouteContext {
  params: Promise<{ id: string; indexId: string }>;
}

/** Updates one supplemental index text and re-embeds it synchronously. */
export async function PATCH(request: Request, context: ChunkIndexRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/chunks/{id}/indexes/{indexId}',
    'PATCH',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id, indexId } = await context.params;
      const chunkId = parseResourceId(id, 'id');
      const parsedIndexId = parseResourceId(indexId, 'indexId');
      const rawBody = await parseJsonBody(request, z.unknown());
      const input = parseUpdateChunkIndexInput(rawBody);
      const updated = await updateChunkIndex(
        { userId: session.user.id, chunkId, indexId: parsedIndexId },
        input,
      );
      return createJsonResponse({ body: updated, requestId, setCookies: session.setCookies });
    },
  );
}

/** Soft-deletes one supplemental index under a main data chunk. */
export async function DELETE(request: Request, context: ChunkIndexRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/chunks/{id}/indexes/{indexId}',
    'DELETE',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id, indexId } = await context.params;
      const chunkId = parseResourceId(id, 'id');
      const parsedIndexId = parseResourceId(indexId, 'indexId');
      const result = await deleteChunkIndex({
        userId: session.user.id,
        chunkId,
        indexId: parsedIndexId,
      });
      return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
    },
  );
}
