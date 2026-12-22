import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getTrashOverview } from '@/lib/trash/service';

export const dynamic = 'force-dynamic';

/** Returns the current user's top-level recycle bin entries and counts. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/trash', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const overview = await getTrashOverview(session.user.id);
    return createJsonResponse({
      body: overview,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
