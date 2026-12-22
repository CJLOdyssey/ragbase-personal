import { z } from 'zod';
import { assertWriteOrigin, createNoContentResponse, parseJsonBody } from '@/lib/auth/http';
import { verifyAccountDeletionCode } from '@/lib/auth/account_deletion_codes';
import { resolveClientIp, hashClientIp } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { deleteAccountPermanently } from '@/lib/account/deletion';
import { runApiRoute } from '@/lib/http/api_route';

export const dynamic = 'force-dynamic';

const deleteAccountBodySchema = z
  .object({
    code: z
      .string()
      .regex(/^\d{6}$/)
      .transform((value) => value.trim()),
  })
  .strict();

/** Permanently deletes the current account after verifying its dedicated code. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/account/delete', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const body = await parseJsonBody(request, deleteAccountBodySchema);
    await verifyAccountDeletionCode({
      userId: session.user.id,
      email: session.user.email,
      code: body.code,
    });
    const ipHash = hashClientIp(resolveClientIp(request));
    await deleteAccountPermanently({
      userId: session.user.id,
      email: session.user.email,
      ipHash,
    });
    return createNoContentResponse({
      requestId,
      setCookies: [
        'session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
        '__Secure-session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
      ],
    });
  });
}
