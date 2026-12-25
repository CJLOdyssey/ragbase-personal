import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getModelServiceReferences } from '@/lib/model/service';
import { parseModelResourceId } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Returns what currently pins this service's models: default bindings and
 * knowledge bases. The page uses it to explain a blocked 停用 switch and link to
 * the exact place where the reference can be released.
 */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/model-services/{id}/references',
    'GET',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      const { id } = await context.params;
      const serviceId = parseModelResourceId(id);
      const references = await getModelServiceReferences(session.user.id, serviceId);
      return createJsonResponse({
        body: references,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
