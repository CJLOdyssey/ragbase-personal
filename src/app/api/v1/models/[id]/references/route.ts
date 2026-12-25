import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getModelReferences } from '@/lib/model/service';
import { parseModelResourceId } from '@/lib/model/validation';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Returns what pins one model: default bindings and knowledge bases. The model
 * table uses it to explain a blocked 删除 instead of only failing with a toast.
 */
export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return runApiRoute('/api/v1/models/{id}/references', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const modelId = parseModelResourceId(id);
    const references = await getModelReferences(session.user.id, modelId);
    return createJsonResponse({
      body: references,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
