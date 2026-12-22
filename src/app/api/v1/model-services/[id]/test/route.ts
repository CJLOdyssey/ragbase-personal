import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { testModelConnection } from '@/lib/model/service';
import { parseModelResourceId, parseTestConnectionInput } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Tests one model on a service against its provider and persists the outcome. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/model-services/{id}/test', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const serviceId = parseModelResourceId(id);
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseTestConnectionInput(rawBody);
    const outcome = await testModelConnection(session.user.id, serviceId, input, {
      signal: request.signal,
    });
    const logPayload = {
      event: 'model.connection_test',
      msg: 'model connection test completed',
      request_id: requestId,
      actor_user_id: session.user.id,
      service_id: outcome.context.service_id,
      model_id: outcome.context.model_id,
      model_type: outcome.context.model_type,
      provider_key: outcome.context.provider_key,
      ok: outcome.result.ok,
      latency_ms: outcome.result.latency_ms,
      error_code: outcome.result.error_code,
    };
    if (outcome.result.ok) {
      getLogger().info(logPayload);
    } else {
      getLogger().warn(logPayload);
    }
    return createJsonResponse({
      body: outcome.result,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
