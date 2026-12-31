import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { changeAccountPassword } from '@/lib/settings/account';

export const dynamic = 'force-dynamic';

const passwordChangeSchema = z
  .object({
    current_password: z.string().max(1024).optional(),
    new_password: z.string().min(1).max(1024),
  })
  .strict();

/** Sets or changes the current user's login password after verifying the old one when present. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/auth/password', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const body = await parseJsonBody(request, passwordChangeSchema);
    await changeAccountPassword({
      userId: session.user.id,
      email: session.user.email,
      currentPassword: body.current_password ?? null,
      newPassword: body.new_password,
    });
    return createJsonResponse({
      body: { has_password: true },
      requestId,
      setCookies: session.setCookies,
    });
  });
}
