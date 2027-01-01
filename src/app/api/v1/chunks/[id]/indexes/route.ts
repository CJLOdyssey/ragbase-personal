import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { createChunkIndex } from '@/lib/ingestion/chunks';
import { parseCreateChunkIndexInput, parseResourceId } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface ChunkIndexesRouteContext {
  params: Promise<{ id: string }>;
}

/** Adds one custom/summary/question index under a main data chunk. */
export async function POST(request: Request, context: ChunkIndexesRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/chunks/{id}/indexes', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const chunkId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateChunkIndexInput(rawBody);
    const created = await createChunkIndex({ userId: session.user.id, chunkId }, input);
    return createJsonResponse({
      body: created,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
