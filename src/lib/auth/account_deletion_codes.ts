import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { accountDeletionCodes } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import {
  constantTimeEqualHex,
  generateSixDigitCode,
  hmacSha256Hex,
  normalizeEmail,
} from './crypto';

export const VERIFICATION_CODE_TTL_SECONDS = 600;
export const VERIFICATION_CODE_MAX_ATTEMPTS = 5;

export function hashAccountDeletionCode(code: string, secret: string): string {
  return hmacSha256Hex(code, secret);
}

export interface IssuedAccountDeletionCode {
  id: string;
  code: string;
}

/**
 * Issues a purpose-isolated account-deletion code for the current user.
 *
 * Existing pending codes for the same user are revoked in the same transaction
 * so only the newest code can be verified.
 */
export async function issueAccountDeletionCode(input: {
  userId: string;
  email: string;
  ipHash: string | null;
  now?: Date;
}): Promise<IssuedAccountDeletionCode> {
  const now = input.now ?? new Date();
  const code = generateSixDigitCode();
  const secret = getServerConfig().sessionSecret;
  const codeHash = hashAccountDeletionCode(code, secret);
  const expiresAt = new Date(now.getTime() + VERIFICATION_CODE_TTL_SECONDS * 1000);
  const email = normalizeEmail(input.email);
  const db = getDb();

  const inserted = await db.transaction(async (tx) => {
    await tx
      .update(accountDeletionCodes)
      .set({ status: 'revoked' })
      .where(
        and(
          eq(accountDeletionCodes.userId, input.userId),
          eq(accountDeletionCodes.status, 'pending'),
        ),
      );
    const [row] = await tx
      .insert(accountDeletionCodes)
      .values({
        userId: input.userId,
        email,
        codeHash,
        expiresAt,
        attempts: 0,
        status: 'pending',
        ipHash: input.ipHash,
        createdAt: now,
      })
      .returning({ id: accountDeletionCodes.id });
    if (!row) {
      throw new Error('Failed to persist account deletion code');
    }
    return row;
  });

  return { id: inserted.id, code };
}

/** Revokes an unsent code when SMTP delivery fails. */
export async function revokeAccountDeletionCode(id: string): Promise<void> {
  await getDb()
    .update(accountDeletionCodes)
    .set({ status: 'revoked' })
    .where(and(eq(accountDeletionCodes.id, id), eq(accountDeletionCodes.status, 'pending')));
}

export type DeletionCodeVerificationResult = { codeId: string };

function invalidDeletionCode(message = '验证码无效或已过期，请重新获取'): AppError {
  return new AppError({
    code: 'ACCOUNT_DELETE_CONFIRMATION_INVALID',
    message,
    status: 400,
  });
}

/**
 * Verifies and consumes a delete-account code bound to the current user.
 *
 * Login OTP records live in a different table and can never satisfy this
 * function. Wrong guesses increment attempts atomically; the fifth failed
 * guess permanently revokes the code.
 */
export async function verifyAccountDeletionCode(input: {
  userId: string;
  email: string;
  code: string;
  now?: Date;
}): Promise<DeletionCodeVerificationResult> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const secret = getServerConfig().sessionSecret;
  const providedHash = hashAccountDeletionCode(input.code, secret);
  const db = getDb();

  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(accountDeletionCodes)
      .where(
        and(
          eq(accountDeletionCodes.userId, input.userId),
          eq(accountDeletionCodes.email, email),
          eq(accountDeletionCodes.status, 'pending'),
        ),
      )
      .orderBy(desc(accountDeletionCodes.createdAt))
      .limit(1)
      .for('update');

    if (!row) {
      return { result: 'invalid' as const };
    }
    if (row.expiresAt.getTime() <= now.getTime()) {
      await tx
        .update(accountDeletionCodes)
        .set({ status: 'expired' })
        .where(eq(accountDeletionCodes.id, row.id));
      return { result: 'invalid' as const };
    }
    if (row.attempts >= VERIFICATION_CODE_MAX_ATTEMPTS) {
      await tx
        .update(accountDeletionCodes)
        .set({ status: 'revoked' })
        .where(eq(accountDeletionCodes.id, row.id));
      return { result: 'exhausted' as const };
    }
    if (!constantTimeEqualHex(row.codeHash, providedHash)) {
      const nextAttempts = row.attempts + 1;
      const exhausted = nextAttempts >= VERIFICATION_CODE_MAX_ATTEMPTS;
      await tx
        .update(accountDeletionCodes)
        .set({ attempts: nextAttempts, status: exhausted ? 'revoked' : 'pending' })
        .where(eq(accountDeletionCodes.id, row.id));
      return { result: exhausted ? ('exhausted' as const) : ('invalid' as const) };
    }
    await tx
      .update(accountDeletionCodes)
      .set({ status: 'used', attempts: row.attempts })
      .where(eq(accountDeletionCodes.id, row.id));
    return { result: 'ok' as const, codeId: row.id };
  });

  if (outcome.result === 'exhausted') {
    throw invalidDeletionCode('验证码错误次数过多，请重新获取');
  }
  if (outcome.result !== 'ok') {
    throw invalidDeletionCode();
  }
  return { codeId: outcome.codeId };
}
