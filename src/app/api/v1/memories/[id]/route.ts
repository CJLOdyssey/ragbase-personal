import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  createNoContentResponse,
  parseJsonBody,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';
import { softDeleteMemory, updateMemory } from '@/lib/memory/service';
import { parseUpdateMemoryBody } from '@/lib/memory/validation';

export const dynamic = 'force-dynamic';

interface MemoryRouteContext {
  params: Promise<{ id: string }>;
}

/** Updates content or enabled state of an active memory owned by the user. */
export async function PATCH(request: Request, context: MemoryRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/memories/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const memoryId = parseResourceId(id, 'id');
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseUpdateMemoryBody(rawBody);
    const updated = await updateMemory(session.user.id, memoryId, input);
    return createJsonResponse({ body: updated, requestId, setCookies: session.setCookies });
  });
}

/** Soft deletes one active memory into the owner's recycle bin. */
export async function DELETE(request: Request, context: MemoryRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/memories/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const memoryId = parseResourceId(id, 'id');
    await softDeleteMemory(session.user.id, memoryId);
    return createNoContentResponse({ requestId, setCookies: session.setCookies });
  });
}
