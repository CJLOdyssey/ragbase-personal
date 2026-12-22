import { createJsonResponse } from '@/lib/auth/http';
import { runApiRoute } from '@/lib/http/api_route';
import { getPublicSiteConfig } from '@/lib/site_config/service';

export const dynamic = 'force-dynamic';

/** Public site settings; cache-control is no-store so admin changes apply immediately. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/site-config', 'GET', request, async ({ requestId }) => {
    const config = await getPublicSiteConfig();
    return createJsonResponse({ body: config, requestId });
  });
}
