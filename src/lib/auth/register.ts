import 'server-only';
import { hashPassword } from 'better-auth/crypto';
import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { accounts, users } from '@/lib/db/schema';
import { isUniqueConstraintViolation } from '@/lib/db/errors';
import { AppError } from '@/lib/errors/app_error';
import { defaultDisplayName, normalizeEmail } from './crypto';
import { consumeRegisterCodeInTx } from './email_codes';
import {
  passwordPolicyErrorDetails,
  validatePasswordPolicy,
  type PasswordPolicyReason,
} from './password_policy';
import type { DbUser } from './session';

function passwordPolicyViolation(message: string, reason: PasswordPolicyReason): AppError {
  return new AppError({
    code: 'PASSWORD_POLICY_VIOLATION',
    message,
    status: 400,
    details: passwordPolicyErrorDetails(reason),
  });
}

function emailAlreadyRegisteredError(): AppError {
  return new AppError({
    code: 'EMAIL_ALREADY_REGISTERED',
    message: '该邮箱已注册，请直接登录或找回密码',
    status: 409,
  });
}

/**
 * Creates a password account only after verifying a register-purpose email
 * code. Users, credential account and code consumption share one transaction:
 * any failure leaves no partially registered account.
 */
export async function registerWithEmailCode(input: {
  email: string;
  password: string;
  code: string;
  now?: Date;
}): Promise<DbUser> {
  const email = normalizeEmail(input.email);
  const policy = validatePasswordPolicy(input.password, email);
  if (!policy.ok) {
    throw passwordPolicyViolation(policy.message, policy.reason);
  }
  const now = input.now ?? new Date();
  const passwordHash = await hashPassword(input.password);
  const db = getDb();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.email, email))
        .limit(1)
        .for('update');
      if (existing?.status === 'deleted') {
        await tx
          .update(users)
          .set({
            email: `deleted+${existing.id}@deleted.invalid`,
            displayName: null,
            image: null,
            deletedAt: sql`coalesce(${users.deletedAt}, now())`,
          })
          .where(eq(users.id, existing.id));
      } else if (existing) {
        throw emailAlreadyRegisteredError();
      }

      const [inserted] = await tx
        .insert(users)
        .values({
          email,
          displayName: defaultDisplayName(email),
          role: 'user',
          status: 'active',
          emailVerified: true,
          emailVerifiedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!inserted) {
        throw new Error('Failed to create user');
      }
      await tx.insert(accounts).values({
        userId: inserted.id,
        accountId: inserted.id,
        providerId: 'credential',
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
      await consumeRegisterCodeInTx(tx, { email, code: input.code, now });
      return inserted;
    });
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isUniqueConstraintViolation(error, ['users_email_lower_unique'])) {
      throw emailAlreadyRegisteredError();
    }
    throw error;
  }
}
