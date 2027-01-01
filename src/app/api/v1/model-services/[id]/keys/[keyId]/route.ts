import { z } from 'zod';
import {
  assertWriteOrigin,
  createJsonResponse,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { deleteModelServiceKey, updateModelServiceKey } from '@/lib/model/service';
import { parseModelResourceId, parseUpdateModelServiceKeyPatch } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; keyId: string }>;
}

/** Edits one API key (enable/disable, label, and/or key value). */
export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/model-services/{id}/keys/{keyId}',
    'PATCH',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id, keyId } = await context.params;
      const serviceId = parseModelResourceId(id);
      const parsedKeyId = parseModelResourceId(keyId);
      const rawBody = await parseJsonBody(request, z.unknown());
      const patch = parseUpdateModelServiceKeyPatch(rawBody);
      const ipHash = hashClientIp(resolveClientIp(request));
      const updated = await updateModelServiceKey(session.user.id, serviceId, parsedKeyId, patch, {
        ipHash,
      });
      getLogger().info({
        event: 'model.service_key_update',
        msg: 'model service key updated',
        request_id: requestId,
        actor_user_id: session.user.id,
        service_id: updated.id,
        key_id: parsedKeyId,
        changed_fields: [
          patch.enabled !== undefined ? 'enabled' : null,
          patch.label !== undefined ? 'label' : null,
          patch.api_key !== undefined ? 'api_key' : null,
        ].filter((field): field is string => field !== null),
      });
      return createJsonResponse({
        body: updated,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}

/** Deletes one API key (the last enabled key cannot be deleted). */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/model-services/{id}/keys/{keyId}',
    'DELETE',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id, keyId } = await context.params;
      const serviceId = parseModelResourceId(id);
      const parsedKeyId = parseModelResourceId(keyId);
      const updated = await deleteModelServiceKey(session.user.id, serviceId, parsedKeyId);
      getLogger().info({
        event: 'model.service_key_delete',
        msg: 'model service key deleted',
        request_id: requestId,
        actor_user_id: session.user.id,
        service_id: updated.id,
        key_id: parsedKeyId,
      });
      return createJsonResponse({
        body: updated,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
