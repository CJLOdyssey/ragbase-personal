import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { checkAllModelServiceKeys } from '@/lib/model/service';
import { parseModelResourceId } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Checks every key (including disabled ones) in list order without persisting results. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/model-services/{id}/keys/check-all',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id } = await context.params;
      const serviceId = parseModelResourceId(id);
      const result = await checkAllModelServiceKeys(session.user.id, serviceId, {
        signal: request.signal,
      });
      const passedCount = result.results.filter((item) => item.ok).length;
      const failedCount = result.results.length - passedCount;
      const logPayload = {
        event: 'model.service_key_check_all',
        msg: 'model service keys check completed',
        request_id: requestId,
        actor_user_id: session.user.id,
        service_id: serviceId,
        key_count: result.results.length,
        passed_count: passedCount,
        failed_count: failedCount,
      };
      if (failedCount === 0) {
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
