import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getUsageSummary, parseUsageWindow } from '@/lib/usage/summary';

export const dynamic = 'force-dynamic';

/** Returns the authenticated user's usage aggregation for 24h, 7d or 30d. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/usage/summary', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const window = parseUsageWindow(new URL(request.url).searchParams);
    const summary = await getUsageSummary(session.user.id, window);
    return createJsonResponse({ body: summary, requestId, setCookies: session.setCookies });
  });
}
