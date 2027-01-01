import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { checkModelServiceKey } from '@/lib/model/service';
import { parseModelResourceId } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; keyId: string }>;
}

/** Checks one key against the default chat endpoint without persisting any result. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/model-services/{id}/keys/{keyId}/check',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id, keyId } = await context.params;
      const serviceId = parseModelResourceId(id);
      const parsedKeyId = parseModelResourceId(keyId);
      const result = await checkModelServiceKey(session.user.id, serviceId, parsedKeyId, {
        signal: request.signal,
      });
      const logPayload = {
        event: 'model.service_key_check',
        msg: 'model service key check completed',
        request_id: requestId,
        actor_user_id: session.user.id,
        service_id: serviceId,
        key_id: parsedKeyId,
        ok: result.ok,
        latency_ms: result.latency_ms,
        error_code: result.error_code,
      };
      if (result.ok) {
        getLogger().info(logPayload);
      } else {
        getLogger().warn(logPayload);
      }
      return createJsonResponse({
        body: result,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
