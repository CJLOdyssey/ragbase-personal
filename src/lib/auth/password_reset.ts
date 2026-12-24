import 'server-only';
import { hashPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { accounts, authEmailCodes, sessions, users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { hashResetTicket } from './email_codes';
import { passwordPolicyErrorDetails, validatePasswordPolicy } from './password_policy';

export function resetTicketInvalidError(): AppError {
  return new AppError({
    code: 'RESET_TICKET_INVALID',
    message: '重置会话已失效，请重新验证邮箱',
    status: 400,
  });
}

/**
 * Consumes a verified reset ticket and sets a new password atomically:
 * ticket state check, binding user check, credential upsert, session revocation
 * and ticket consumption commit or roll back together.
 */
export async function resetPasswordWithTicket(input: {
  ticket: string | null;
  password: string;
  now?: Date;
}): Promise<{ userId: string; email: string }> {
  if (!input.ticket) {
    throw resetTicketInvalidError();
  }
  const now = input.now ?? new Date();
  const ticketHash = hashResetTicket(input.ticket);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(authEmailCodes)
      .where(eq(authEmailCodes.ticketHash, ticketHash))
      .limit(1)
      .for('update');
    if (
      !row ||
      row.status !== 'verified' ||
      !row.userId ||
      !row.ticketExpiresAt ||
      row.ticketExpiresAt.getTime() <= now.getTime()
    ) {
      throw resetTicketInvalidError();
    }

    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.id, row.userId))
      .limit(1)
      .for('update');
    if (!user || user.status !== 'active') {
      throw resetTicketInvalidError();
    }

    const policy = validatePasswordPolicy(input.password, user.email);
    if (!policy.ok) {
      throw new AppError({
        code: 'PASSWORD_POLICY_VIOLATION',
        message: policy.message,
        status: 400,
        details: passwordPolicyErrorDetails(policy.reason),
      });
    }
    const passwordHash = await hashPassword(input.password);

    const [credential] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, 'credential')))
      .limit(1)
      .for('update');
    if (credential) {
      await tx
        .update(accounts)
        .set({ password: passwordHash, updatedAt: now })
        .where(eq(accounts.id, credential.id));
    } else {
      await tx.insert(accounts).values({
        userId: user.id,
        accountId: user.id,
        providerId: 'credential',
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
    }

    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await tx
      .update(authEmailCodes)
      .set({ status: 'used', consumedAt: now })
      .where(eq(authEmailCodes.id, row.id));

    return { userId: user.id, email: user.email };
  });
}
