import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { getModelBindings, updateModelBindings } from '@/lib/model/service';
import { parseModelBindings } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

/** Returns the current user's chat, embedding and fallback chat bindings. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/model-bindings', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const bindings = await getModelBindings(session.user.id);
    return createJsonResponse({ body: bindings, requestId, setCookies: session.setCookies });
  });
}

/** Replaces all default bindings atomically; omitted keys are cleared. */
export async function PUT(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/model-bindings', 'PUT', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const next = parseModelBindings(rawBody);
    const bindings = await updateModelBindings(session.user.id, next);
    getLogger().info({
      event: 'model.bindings_update',
      msg: 'model bindings updated',
      request_id: requestId,
      actor_user_id: session.user.id,
      active_binding_keys: (['chat', 'embedding', 'fallback_chat'] as const).filter(
        (key) => bindings[key] !== null,
      ),
    });
    return createJsonResponse({
      body: bindings,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
