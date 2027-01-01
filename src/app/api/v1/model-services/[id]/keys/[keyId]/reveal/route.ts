import {
  assertWriteOrigin,
  createJsonResponse,
  hashClientIp,
  resolveClientIp,
} from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { revealModelServiceKey } from '@/lib/model/service';
import { parseModelResourceId } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string; keyId: string }>;
}

/** Reveals one owned key's plaintext only after same-origin check; responses are never cached. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/model-services/{id}/keys/{keyId}/reveal',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id, keyId } = await context.params;
      const serviceId = parseModelResourceId(id);
      const parsedKeyId = parseModelResourceId(keyId);
      const ipHash = hashClientIp(resolveClientIp(request));
      const result = await revealModelServiceKey(session.user.id, serviceId, parsedKeyId, {
        ipHash,
      });
      getLogger().info({
        event: 'model.service_key_reveal',
        msg: 'model service key revealed',
        request_id: requestId,
        actor_user_id: session.user.id,
        service_id: serviceId,
        key_id: parsedKeyId,
      });
      return createJsonResponse({
        body: result,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
