import 'server-only';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { authEmailCodes, users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import {
  constantTimeEqualHex,
  generateSixDigitCode,
  hmacSha256Hex,
  normalizeEmail,
  sha256Hex,
} from './crypto';

export const EMAIL_CODE_TTL_SECONDS = 600;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;
export const RESET_TICKET_TTL_SECONDS = 600;
export const AUTH_EMAIL_CODE_RETENTION_DAYS = 30;

export type AuthEmailCodePurpose = 'register' | 'reset_password';

type DbTransaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

function codeKey(secret: string): string {
  return hmacSha256Hex('auth_email_codes:v1', secret);
}

export function hashEmailCode(input: {
  email: string;
  purpose: AuthEmailCodePurpose;
  code: string;
  secret?: string;
}): string {
  const secret = input.secret ?? getServerConfig().sessionSecret;
  return hmacSha256Hex(
    `${input.purpose}:${normalizeEmail(input.email)}:${input.code}`,
    codeKey(secret),
  );
}

export function hashResetTicket(ticket: string): string {
  return sha256Hex(ticket);
}

function invalidCodeError(message = '验证码不正确或已失效，请重新获取'): AppError {
  return new AppError({ code: 'AUTH_CODE_INVALID', message, status: 400 });
}

function expiredCodeError(): AppError {
  return new AppError({
    code: 'AUTH_CODE_EXPIRED',
    message: '验证码已过期，请重新获取',
    status: 400,
  });
}

async function revokeActiveRows(
  tx: DbTransaction,
  email: string,
  purpose: AuthEmailCodePurpose,
): Promise<void> {
  await tx
    .update(authEmailCodes)
    .set({ status: 'revoked' })
    .where(
      and(
        eq(authEmailCodes.email, email),
        eq(authEmailCodes.purpose, purpose),
        inArray(authEmailCodes.status, ['pending', 'verified']),
      ),
    );
}

/** Issues a purpose-bound code and revokes any pending/verified code for the same scope. */
export async function issueAuthEmailCode(input: {
  email: string;
  purpose: AuthEmailCodePurpose;
  ipHash: string | null;
  now?: Date;
}): Promise<{ id: string; code: string }> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const code = generateSixDigitCode();
  const codeHash = hashEmailCode({ email, purpose: input.purpose, code });
  const expiresAt = new Date(now.getTime() + EMAIL_CODE_TTL_SECONDS * 1000);
  const retentionCutoff = new Date(
    now.getTime() - AUTH_EMAIL_CODE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  const db = getDb();

  const row = await db.transaction(async (tx) => {
    await tx
      .delete(authEmailCodes)
      .where(and(eq(authEmailCodes.email, email), lt(authEmailCodes.createdAt, retentionCutoff)));
    await revokeActiveRows(tx, email, input.purpose);
    const [inserted] = await tx
      .insert(authEmailCodes)
      .values({
        email,
        purpose: input.purpose,
        codeHash,
        expiresAt,
        attempts: 0,
        status: 'pending',
        ipHash: input.ipHash,
        createdAt: now,
      })
      .returning({ id: authEmailCodes.id });
    if (!inserted) {
      throw new Error('Failed to persist email verification code');
    }
    return inserted;
  });

  return { id: row.id, code };
}

/** Revokes an unsent code after SMTP delivery failure. */
export async function revokeAuthEmailCode(id: string): Promise<void> {
  await getDb()
    .update(authEmailCodes)
    .set({ status: 'revoked' })
    .where(and(eq(authEmailCodes.id, id), eq(authEmailCodes.status, 'pending')));
}

/**
 * Atomically verifies and consumes a registration code inside the caller's
 * registration transaction. Any thrown error rolls back the surrounding user
 * and credential inserts as well.
 */
export async function consumeRegisterCodeInTx(
  tx: DbTransaction,
  input: { email: string; code: string; now?: Date; secret?: string },
): Promise<void> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const [row] = await tx
    .select()
    .from(authEmailCodes)
    .where(
      and(
        eq(authEmailCodes.email, email),
        eq(authEmailCodes.purpose, 'register'),
        eq(authEmailCodes.status, 'pending'),
      ),
    )
    .orderBy(desc(authEmailCodes.createdAt))
    .limit(1)
    .for('update');

  if (!row) {
    throw invalidCodeError();
  }
  if (row.expiresAt.getTime() <= now.getTime()) {
    await tx.update(authEmailCodes).set({ status: 'expired' }).where(eq(authEmailCodes.id, row.id));
    throw expiredCodeError();
  }
  if (row.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
    await tx.update(authEmailCodes).set({ status: 'revoked' }).where(eq(authEmailCodes.id, row.id));
    throw invalidCodeError('验证码错误次数过多，请重新获取');
  }
  const providedHash = hashEmailCode({
    email,
    purpose: 'register',
    code: input.code,
    secret: input.secret,
  });
  if (!constantTimeEqualHex(row.codeHash, providedHash)) {
    const nextAttempts = row.attempts + 1;
    await tx
      .update(authEmailCodes)
      .set({
        attempts: nextAttempts,
        status: nextAttempts >= EMAIL_CODE_MAX_ATTEMPTS ? 'revoked' : 'pending',
      })
      .where(eq(authEmailCodes.id, row.id));
    throw invalidCodeError();
  }
  await tx
    .update(authEmailCodes)
    .set({ status: 'used', consumedAt: now })
    .where(eq(authEmailCodes.id, row.id));
}

export interface VerifiedResetTicket {
  ticket: string;
  ticketExpiresAt: Date;
  userId: string;
}

/**
 * Verifies a reset code, binds it to the still-active account and issues a
 * one-time reset ticket whose SHA-256 hash is stored on the verified row.
 */
export async function verifyResetCodeAndIssueTicket(input: {
  email: string;
  code: string;
  now?: Date;
  secret?: string;
}): Promise<VerifiedResetTicket> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const secret = input.secret ?? getServerConfig().sessionSecret;
  const db = getDb();

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(authEmailCodes)
      .where(
        and(
          eq(authEmailCodes.email, email),
          eq(authEmailCodes.purpose, 'reset_password'),
          eq(authEmailCodes.status, 'pending'),
        ),
      )
      .orderBy(desc(authEmailCodes.createdAt))
      .limit(1)
      .for('update');
    if (!row) {
      throw invalidCodeError();
    }
    if (row.expiresAt.getTime() <= now.getTime()) {
      await tx
        .update(authEmailCodes)
        .set({ status: 'expired' })
        .where(eq(authEmailCodes.id, row.id));
      throw expiredCodeError();
    }
    if (row.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      await tx
        .update(authEmailCodes)
        .set({ status: 'revoked' })
        .where(eq(authEmailCodes.id, row.id));
      throw invalidCodeError('验证码错误次数过多，请重新获取');
    }
    const providedHash = hashEmailCode({
      email,
      purpose: 'reset_password',
      code: input.code,
      secret,
    });
    if (!constantTimeEqualHex(row.codeHash, providedHash)) {
      const nextAttempts = row.attempts + 1;
      await tx
        .update(authEmailCodes)
        .set({
          attempts: nextAttempts,
          status: nextAttempts >= EMAIL_CODE_MAX_ATTEMPTS ? 'revoked' : 'pending',
        })
        .where(eq(authEmailCodes.id, row.id));
      throw invalidCodeError();
    }

    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1)
      .for('update');
    if (!user || user.status !== 'active') {
      await tx
        .update(authEmailCodes)
        .set({ status: 'revoked' })
        .where(eq(authEmailCodes.id, row.id));
      throw invalidCodeError();
    }

    const ticket = randomBytes(32).toString('hex');
    const ticketHash = hashResetTicket(ticket);
    const ticketExpiresAt = new Date(now.getTime() + RESET_TICKET_TTL_SECONDS * 1000);
    await tx
      .update(authEmailCodes)
      .set({
        status: 'verified',
        userId: user.id,
        ticketHash,
        ticketExpiresAt,
        verifiedAt: now,
      })
      .where(eq(authEmailCodes.id, row.id));
    return { ticket, ticketExpiresAt, userId: user.id };
  });
}

/** Finds the email bound to a reset ticket for rate-limit scoping before consumption. */
export async function findResetTicketScope(
  ticket: string,
): Promise<{ email: string; userId: string | null; status: string } | null> {
  if (!ticket) {
    return null;
  }
  const [row] = await getDb()
    .select({
      email: authEmailCodes.email,
      userId: authEmailCodes.userId,
      status: authEmailCodes.status,
    })
    .from(authEmailCodes)
    .where(eq(authEmailCodes.ticketHash, hashResetTicket(ticket)))
    .limit(1);
  return row ?? null;
}

/** Deletes verification-code rows past the 30-day retention window. */
export async function purgeOldAuthEmailCodes(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - AUTH_EMAIL_CODE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const deleted = await getDb()
    .delete(authEmailCodes)
    .where(lt(authEmailCodes.createdAt, cutoff))
    .returning({ id: authEmailCodes.id });
  return deleted.length;
}
