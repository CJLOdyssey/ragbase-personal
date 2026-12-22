import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  createNoContentResponse,
  parseJsonBody,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { deleteModel, updateModel } from '@/lib/model/service';
import { parseModelResourceId, parseUpdateModelPatch } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Updates a model's name, enabled flag or capability metadata. */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/models/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const modelId = parseModelResourceId(id);
    const rawBody = await parseJsonBody(request, z.unknown());
    const patch = parseUpdateModelPatch(rawBody);
    const updated = await updateModel(session.user.id, modelId, patch);
    getLogger().info({
      event: 'model.update',
      msg: 'model updated',
      request_id: requestId,
      actor_user_id: session.user.id,
      model_id: updated.id,
      service_id: updated.service_id,
      changed_fields: Object.keys(patch),
    });
    return createJsonResponse({
      body: updated,
      requestId,
      setCookies: session.setCookies,
    });
  });
}

/** Soft-deletes an unreferenced model. */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/models/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const modelId = parseModelResourceId(id);
    await deleteModel(session.user.id, modelId);
    getLogger().info({
      event: 'model.delete',
      msg: 'model deleted',
      request_id: requestId,
      actor_user_id: session.user.id,
      model_id: modelId,
    });
    return createNoContentResponse({ requestId, setCookies: session.setCookies });
  });
}
