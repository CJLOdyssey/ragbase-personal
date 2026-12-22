import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { createModel, listModels } from '@/lib/model/service';
import { parseCreateModel } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

/** Lists all non-deleted models owned by the current user. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/models', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const items = await listModels(session.user.id);
    return createJsonResponse({ body: items, requestId, setCookies: session.setCookies });
  });
}

/** Creates a model under an owned model service. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/models', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateModel(rawBody);
    const created = await createModel(session.user.id, input);
    getLogger().info({
      event: 'model.create',
      msg: 'model created',
      request_id: requestId,
      actor_user_id: session.user.id,
      model_id: created.id,
      service_id: created.service_id,
      model_type: created.model_type,
    });
    return createJsonResponse({
      body: created,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
