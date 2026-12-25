import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getUsageReport, parseUsageReportRange } from '@/lib/usage/report';

export const dynamic = 'force-dynamic';

/** Returns the authenticated user's usage report for 30d / 90d / 1y. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/usage/report', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const range = parseUsageReportRange(new URL(request.url).searchParams);
    const report = await getUsageReport(session.user.id, range);
    return createJsonResponse({ body: report, requestId, setCookies: session.setCookies });
  });
}
