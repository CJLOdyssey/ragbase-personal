import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { updateAccountProfile } from '@/lib/settings/account';

export const dynamic = 'force-dynamic';

const profileUpdateSchema = z
  .object({
    display_name: z.unknown().optional(),
    avatar: z.unknown().optional(),
  })
  .strict();

/** Updates the current user's display name and/or avatar and returns the saved profile. */
export async function PATCH(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/settings/profile', 'PATCH', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const body = await parseJsonBody(request, profileUpdateSchema);
    const profile = await updateAccountProfile(session.user, body);
    return createJsonResponse({ body: profile, requestId, setCookies: session.setCookies });
  });
}
