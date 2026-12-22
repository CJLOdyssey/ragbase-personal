import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getMemorySettings, updateMemorySettings } from '@/lib/memory/service';
import { parseMemorySettingsBody } from '@/lib/memory/validation';

export const dynamic = 'force-dynamic';

/** Returns the current user's long-term-memory master switch. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/memory-settings', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const settings = await getMemorySettings(session.user.id);
    return createJsonResponse({ body: settings, requestId, setCookies: session.setCookies });
  });
}

/** Updates the long-term-memory master switch for the current user. */
export async function PATCH(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/memory-settings', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseMemorySettingsBody(rawBody);
    const settings = await updateMemorySettings(session.user.id, input);
    return createJsonResponse({ body: settings, requestId, setCookies: session.setCookies });
  });
}
