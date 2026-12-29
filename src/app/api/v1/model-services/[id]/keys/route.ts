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
import { createModelServiceKey, listModelServiceKeys } from '@/lib/model/service';
import { parseCreateModelServiceKey, parseModelResourceId } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Lists the masked API keys of one owned model service. */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/model-services/{id}/keys', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const serviceId = parseModelResourceId(id);
    const keys = await listModelServiceKeys(session.user.id, serviceId);
    return createJsonResponse({
      body: keys,
      requestId,
      setCookies: session.setCookies,
    });
  });
}

/** Adds an API key to the service key list; ciphertext never leaves the server. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/model-services/{id}/keys', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const serviceId = parseModelResourceId(id);
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateModelServiceKey(rawBody);
    const ipHash = hashClientIp(resolveClientIp(request));
    const updated = await createModelServiceKey(session.user.id, serviceId, input, { ipHash });
    getLogger().info({
      event: 'model.service_key_add',
      msg: 'model service key added',
      request_id: requestId,
      actor_user_id: session.user.id,
      service_id: updated.id,
      provider_key: updated.provider_key,
      key_count: updated.keys.length,
    });
    return createJsonResponse({
      body: updated,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
