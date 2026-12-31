import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import {
  getRetrievalSettings,
  parseUpdateRetrievalSettingsBody,
  updateRetrievalSettings,
} from '@/lib/settings/retrieval';

export const dynamic = 'force-dynamic';

/**
 * Backend retrieval-settings API only. The locked prototype has no settings
 * retrieval page, so this route must not be paired with a frontend page.
 */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/settings/retrieval', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const settings = await getRetrievalSettings(session.user.id);
    return createJsonResponse({ body: settings, requestId, setCookies: session.setCookies });
  });
}

/** Atomically updates one or more application-level retrieval settings. */
export async function PATCH(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/settings/retrieval', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseUpdateRetrievalSettingsBody(rawBody);
    const settings = await updateRetrievalSettings(session.user.id, input);
    return createJsonResponse({ body: settings, requestId, setCookies: session.setCookies });
  });
}
