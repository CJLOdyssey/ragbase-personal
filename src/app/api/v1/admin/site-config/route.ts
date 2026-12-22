import { z } from 'zod';
import {
  createJsonResponse,
  hashClientIp,
  parseJsonBody,
  resolveClientIp,
  assertWriteOrigin,
} from '@/lib/auth/http';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import { requireAdminSession } from '@/lib/site_config/admin';
import { updateSiteConfig } from '@/lib/site_config/service';
import { parseSiteConfigPatch } from '@/lib/site_config/validation';

export const dynamic = 'force-dynamic';

/** Patches site configuration; requires authenticated admin and CSRF origin. */
export async function PATCH(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/admin/site-config', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAdminSession(request, {
      route: '/api/v1/admin/site-config',
      requestId,
    });
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const patch = parseSiteConfigPatch(rawBody);
    const result = await updateSiteConfig({
      patch,
      actorUserId: session.user.id,
      ipHash: hashClientIp(resolveClientIp(request)),
    });
    getLogger().info({
      event: 'site_config.update',
      msg: 'site configuration updated',
      request_id: requestId,
      actor_user_id: session.user.id,
      source: 'patch',
      changed_fields: result.changedFields,
    });
    return createJsonResponse({
      body: result.config,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
