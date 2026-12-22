import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  createNoContentResponse,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { deleteModelService, updateModelService } from '@/lib/model/service';
import { parseModelResourceId, parseUpdateModelServicePatch } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Updates a model service; key material is never returned or logged. */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/model-services/{id}', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const serviceId = parseModelResourceId(id);
    const rawBody = await parseJsonBody(request, z.unknown());
    const patch = parseUpdateModelServicePatch(rawBody);
    const ipHash = hashClientIp(resolveClientIp(request));
    const updated = await updateModelService(session.user.id, serviceId, patch, { ipHash });
    getLogger().info({
      event: 'model.service_update',
      msg: 'model service updated',
      request_id: requestId,
      actor_user_id: session.user.id,
      service_id: updated.id,
      provider_key: updated.provider_key,
      changed_fields: Object.keys(patch),
    });
    return createJsonResponse({
      body: updated,
      requestId,
      setCookies: session.setCookies,
    });
  });
}

/** Soft-deletes an unreferenced model service and its models. */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/model-services/{id}', 'DELETE', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const serviceId = parseModelResourceId(id);
    await deleteModelService(session.user.id, serviceId);
    getLogger().info({
      event: 'model.service_delete',
      msg: 'model service deleted',
      request_id: requestId,
      actor_user_id: session.user.id,
      service_id: serviceId,
    });
    return createNoContentResponse({ requestId, setCookies: session.setCookies });
  });
}
