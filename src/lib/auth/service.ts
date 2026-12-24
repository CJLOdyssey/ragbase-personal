import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { auditLogs, memorySettings, userSettings, users, verifications } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { initializeDefaultModelsForNewUser } from '@/lib/model/initialization';
import { constantTimeEqualHex, hmacSha256Hex, normalizeEmail } from './crypto';
import type { DbUser } from './session';

export const LOGIN_OTP_IDENTIFIER_PREFIX = 'sign-in-otp-';
const LOGIN_OTP_MAX_ATTEMPTS = 5;

export function loginOtpIdentifier(email: string): string {
  return `${LOGIN_OTP_IDENTIFIER_PREFIX}${normalizeEmail(email)}`;
}

/** Removes a stored login code when SMTP delivery failed. */
export async function cleanupLoginOtp(email: string): Promise<void> {
  await getDb()
    .delete(verifications)
    .where(eq(verifications.identifier, loginOtpIdentifier(email)));
}

function loginCodeError(code: 'AUTH_CODE_INVALID' | 'AUTH_CODE_EXPIRED', message: string) {
  return new AppError({ code, message, status: 400 });
}

/**
 * Verifies a login code for an existing suspended account without creating a
 * session. This preserves the documented order: validate the code first, then
 * report `ACCOUNT_SUSPENDED`. Active/new users use Better Auth's consuming
 * sign-in path instead.
 */
export async function verifyLoginCodeForSuspendedAccount(
  email: string,
  code: string,
): Promise<void> {
  const now = new Date();
  const secret = getServerConfig().sessionSecret;
  const identifier = loginOtpIdentifier(email);
  const db = getDb();

  const outcome = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(verifications)
      .where(eq(verifications.identifier, identifier))
      .limit(1)
      .for('update');
    if (!row) {
      return { result: 'invalid' as const };
    }
    if (row.expiresAt.getTime() <= now.getTime()) {
      return { result: 'expired' as const };
    }
    const divider = row.value.lastIndexOf(':');
    const storedHash = divider >= 0 ? row.value.slice(0, divider) : row.value;
    const attempts = divider >= 0 ? Number(row.value.slice(divider + 1)) : 0;
    if (Number.isFinite(attempts) && attempts >= LOGIN_OTP_MAX_ATTEMPTS) {
      return { result: 'exhausted' as const };
    }
    const providedHash = hmacSha256Hex(code, secret);
    if (!constantTimeEqualHex(storedHash, providedHash)) {
      const nextAttempts = (Number.isFinite(attempts) ? attempts : 0) + 1;
      await tx
        .update(verifications)
        .set({ value: `${storedHash}:${nextAttempts}` })
        .where(eq(verifications.id, row.id));
      return {
        result:
          nextAttempts >= LOGIN_OTP_MAX_ATTEMPTS ? ('exhausted' as const) : ('invalid' as const),
      };
    }
    return { result: 'ok' as const };
  });

  if (outcome.result === 'expired') {
    throw loginCodeError('AUTH_CODE_EXPIRED', '验证码已过期，请重新获取');
  }
  if (outcome.result === 'exhausted') {
    throw loginCodeError('AUTH_CODE_INVALID', '验证码错误次数过多，请重新获取');
  }
  if (outcome.result !== 'ok') {
    throw loginCodeError('AUTH_CODE_INVALID', '验证码不正确或已失效，请重新获取');
  }
}

export async function findUserByEmail(email: string): Promise<DbUser | null> {
  const [row] = await getDb()
    .select()
    .from(users)
    .where(eq(users.email, normalizeEmail(email)))
    .limit(1);
  return row ?? null;
}

export interface AuditLogInput {
  actorUserId?: string | null;
  targetUserId?: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipHash?: string | null;
}

/** Writes an audit event; audit failures are logged without exposing request data. */
export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  try {
    await getDb()
      .insert(auditLogs)
      .values({
        actorUserId: input.actorUserId ?? null,
        targetUserId: input.targetUserId ?? null,
        action: input.action,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        metadataJson: input.metadata ?? {},
        ipHash: input.ipHash ?? null,
      });
  } catch {
    try {
      getLogger().error({
        event: 'audit.write_failed',
        msg: 'failed to write audit log',
        action: input.action,
      });
    } catch {
      // Logging failure must not mask the original authentication flow.
    }
  }
}

/**
 * Completes first/subsequent login side effects atomically:
 * - syncs admin role from `ADMIN_EMAILS`
 * - records verified timestamps and last activity
 * - initializes default user and memory settings exactly once
 * - appends the login audit event
 */
export async function finalizeLoginUser(input: {
  userId: string;
  email: string;
  ipHash: string | null;
  method?: 'otp' | 'password' | 'register';
  now?: Date;
}): Promise<DbUser> {
  const now = input.now ?? new Date();
  const config = getServerConfig();
  const normalizedEmail = normalizeEmail(input.email);
  const role = config.adminEmails.includes(normalizedEmail) ? 'admin' : 'user';
  const db = getDb();

  const finalized = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: users.id, emailVerifiedAt: users.emailVerifiedAt })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1)
      .for('update');
    if (!existing) {
      throw new Error('Failed to finalize authenticated user');
    }
    // Password registration marks the email verified before auto-login, so the
    // one-time register completion is treated as first login explicitly.
    const wasFirstLogin = existing.emailVerifiedAt === null || input.method === 'register';
    const [updated] = await tx
      .update(users)
      .set({
        role,
        emailVerified: true,
        emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())`,
        lastActiveAt: now,
      })
      .where(eq(users.id, input.userId))
      .returning();
    if (!updated) {
      throw new Error('Failed to finalize authenticated user');
    }
    await tx.insert(userSettings).values({ userId: input.userId }).onConflictDoNothing();
    await tx.insert(memorySettings).values({ userId: input.userId }).onConflictDoNothing();
    await tx.insert(auditLogs).values({
      actorUserId: input.userId,
      targetUserId: input.userId,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: input.userId,
      metadataJson: { result: 'success', method: input.method ?? 'otp' },
      ipHash: input.ipHash,
    });
    return { updated, wasFirstLogin };
  });

  if (finalized.wasFirstLogin) {
    try {
      await initializeDefaultModelsForNewUser(input.userId, { ipHash: input.ipHash });
    } catch (error) {
      try {
        getLogger().error({
          event: 'model.preset_init',
          msg: 'default model preset initialization failed',
          status: 'failed',
          user_id: input.userId,
          error_code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
        });
      } catch {
        // Logging failure must never block an otherwise successful login.
      }
    }
  }

  return finalized.updated;
}

/**
 * Releases an email that still points at a soft-deleted user row.
 *
 * Account deletion normally anonymizes the email; this defensive step keeps
 * the documented "deleted email is treated as a new registration" rule true
 * even for rows created before that flow existed.
 */
export async function releaseDeletedEmailIfNeeded(email: string): Promise<void> {
  const normalizedEmail = normalizeEmail(email);
  const db = getDb();
  const [deleted] = await db
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);
  if (!deleted || deleted.status !== 'deleted') {
    return;
  }
  await db
    .update(users)
    .set({
      email: `deleted+${deleted.id}@deleted.invalid`,
      displayName: null,
      image: null,
      deletedAt: sql`coalesce(${users.deletedAt}, now())`,
    })
    .where(eq(users.id, deleted.id));
}
