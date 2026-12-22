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
import { createModelService, listModelServices } from '@/lib/model/service';
import { parseCreateModelService } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

/** Lists the current user's non-deleted model services with masked key tails. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/model-services', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const items = await listModelServices(session.user.id);
    return createJsonResponse({ body: items, requestId, setCookies: session.setCookies });
  });
}

/** Creates an encrypted model service owned by the current user. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/model-services', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateModelService(rawBody);
    const ipHash = hashClientIp(resolveClientIp(request));
    const created = await createModelService(session.user.id, input, { ipHash });
    getLogger().info({
      event: 'model.service_create',
      msg: 'model service created',
      request_id: requestId,
      actor_user_id: session.user.id,
      service_id: created.id,
      provider_key: created.provider_key,
    });
    return createJsonResponse({
      body: created,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
