import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import {
  getGeneralSettings,
  parseUpdateGeneralSettingsBody,
  updateGeneralSettings,
} from '@/lib/settings/general';

export const dynamic = 'force-dynamic';

/** Returns the current user's general interface settings with defaults applied. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/settings/general', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const settings = await getGeneralSettings(session.user.id);
    return createJsonResponse({ body: settings, requestId, setCookies: session.setCookies });
  });
}

/** Atomically updates one or more general settings for the current user. */
export async function PATCH(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/settings/general', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseUpdateGeneralSettingsBody(rawBody);
    const settings = await updateGeneralSettings(session.user.id, input);
    return createJsonResponse({ body: settings, requestId, setCookies: session.setCookies });
  });
}
