import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { fetchProviderModels } from '@/lib/model/service';
import { parseModelResourceId } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Pulls the upstream model list and imports models not yet registered under the service. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/model-services/{id}/fetch-models',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id } = await context.params;
      const serviceId = parseModelResourceId(id);
      const outcome = await fetchProviderModels(session.user.id, serviceId);
      getLogger().info({
        event: 'model.fetch_models',
        msg: 'provider models fetched',
        request_id: requestId,
        actor_user_id: session.user.id,
        service_id: serviceId,
        fetched_count: outcome.fetched_count,
        created_count: outcome.created_count,
      });
      return createJsonResponse({
        body: outcome,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
