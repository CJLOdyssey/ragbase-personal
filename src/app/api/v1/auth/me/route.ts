import { createJsonResponse } from '@/lib/auth/http';
import { getSessionLookup, toPublicUser, unauthenticatedError } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/auth/me', 'GET', request, async ({ requestId }) => {
    const lookup = await getSessionLookup(request);
    if (!lookup.user) {
      throw unauthenticatedError();
    }
    return createJsonResponse({
      body: toPublicUser(lookup.user),
      requestId,
      setCookies: lookup.setCookies,
    });
  });
}
