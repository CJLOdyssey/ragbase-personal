import 'server-only';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import { passwordPolicyErrorDetails, validatePasswordPolicy } from '@/lib/auth/password_policy';
import type { DbUser } from '@/lib/auth/session';
import { getDb } from '@/lib/db/client';
import { accounts, users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';

/** Maximum decoded avatar payload accepted from the resized client image (matches prototype 5 MB source cap). */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** Maximum stored data-URL length (base64 expansion plus header). */
export const AVATAR_MAX_DATA_URL_LENGTH = Math.ceil((AVATAR_MAX_BYTES * 4) / 3) + 64;

export const DISPLAY_NAME_MAX_LENGTH = 40;

export interface AccountProfileDto {
  display_name: string;
  email: string;
  avatar: string | null;
  has_password: boolean;
}

export type AvatarInput = string | null;

export type ProfileUpdateInput = {
  display_name?: unknown;
  avatar?: unknown;
};

const AVATAR_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function profileName(user: Pick<DbUser, 'displayName' | 'email'>): string {
  const stored = user.displayName?.trim();
  if (stored) {
    return stored;
  }
  return user.email.split('@')[0] ?? '用户';
}

function validationError(field: string, message: string): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues: [{ field, message }] },
  });
}

function hasValidMagicBytes(mime: string, bytes: Buffer): boolean {
  if (mime === 'jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  return (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  );
}

/**
 * Validates a client-resized avatar data URL before it is stored on `users.image`.
 * Accepts `null` (remove avatar) or PNG/JPEG/WebP base64 payloads within the 5 MB limit.
 */
export function normalizeAvatarInput(value: unknown): AvatarInput {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw validationError('avatar', '头像格式不正确');
  }
  const trimmed = value.trim();
  if (trimmed.length > AVATAR_MAX_DATA_URL_LENGTH) {
    throw validationError('avatar', '头像大小不能超过 5 MB');
  }
  const matched = AVATAR_DATA_URL_PATTERN.exec(trimmed);
  if (!matched) {
    throw validationError('avatar', '头像格式不正确');
  }
  const mime = matched[1] ?? '';
  const base64 = matched[2] ?? '';
  let bytes: Buffer;
  try {
    bytes = Buffer.from(base64, 'base64');
  } catch {
    throw validationError('avatar', '头像格式不正确');
  }
  if (bytes.length === 0 || bytes.length > AVATAR_MAX_BYTES) {
    throw validationError('avatar', '头像大小不能超过 5 MB');
  }
  if (!hasValidMagicBytes(mime, bytes)) {
    throw validationError('avatar', '头像格式不正确');
  }
  return trimmed;
}

/** Validates a profile display name with prototype length rules (trimmed, 1–40 chars). */
export function normalizeDisplayNameInput(value: unknown): string {
  if (typeof value !== 'string') {
    throw validationError('display_name', '用户名不能为空');
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw validationError('display_name', '用户名不能为空');
  }
  if (trimmed.length > DISPLAY_NAME_MAX_LENGTH) {
    throw validationError('display_name', `用户名不能超过 ${DISPLAY_NAME_MAX_LENGTH} 个字符`);
  }
  return trimmed;
}

async function hasCredentialPassword(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ password: accounts.password })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')))
    .limit(1);
  return Boolean(row?.password);
}

/** Returns the authenticated account page profile data from real persisted state. */
export async function getAccountProfile(user: DbUser): Promise<AccountProfileDto> {
  return {
    display_name: profileName(user),
    email: user.email,
    avatar: user.image ?? null,
    has_password: await hasCredentialPassword(user.id),
  };
}

/**
 * Persists profile display name and/or avatar for the current user.
 * Unknown or invalid fields are rejected before any write; failure leaves the row untouched.
 */
export async function updateAccountProfile(
  user: DbUser,
  input: ProfileUpdateInput,
): Promise<AccountProfileDto> {
  const updates: Partial<typeof users.$inferInsert> = {};
  if (input.display_name !== undefined) {
    updates.displayName = normalizeDisplayNameInput(input.display_name);
  }
  if (input.avatar !== undefined) {
    updates.image = normalizeAvatarInput(input.avatar);
  }
  if (Object.keys(updates).length === 0) {
    throw validationError('', '至少需要提供一个可更新字段');
  }
  updates.updatedAt = new Date();

  const [updated] = await getDb()
    .update(users)
    .set(updates)
    .where(eq(users.id, user.id))
    .returning();
  if (!updated) {
    throw new Error('Profile update returned no row');
  }
  getLogger().info({
    event: 'settings.profile_updated',
    msg: 'account profile updated',
    user_id: user.id,
    fields: Object.keys(input).sort(),
  });
  return getAccountProfile(updated);
}

/**
 * Sets or changes the account password.
 *
 * Accounts with an existing credential password must provide the current password;
 * OTP-only accounts can set a first password without one. The new password follows
 * the shared auth policy and the credential write is atomic.
 */
export async function changeAccountPassword(input: {
  userId: string;
  email: string;
  currentPassword: string | null;
  newPassword: string;
}): Promise<void> {
  const policy = validatePasswordPolicy(input.newPassword, input.email);
  if (!policy.ok) {
    throw new AppError({
      code: 'PASSWORD_POLICY_VIOLATION',
      message: policy.message,
      status: 400,
      details: passwordPolicyErrorDetails(policy.reason),
    });
  }

  const db = getDb();
  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();
  await db.transaction(async (tx) => {
    const [credential] = await tx
      .select({ id: accounts.id, password: accounts.password })
      .from(accounts)
      .where(and(eq(accounts.userId, input.userId), eq(accounts.providerId, 'credential')))
      .limit(1)
      .for('update');

    if (credential?.password) {
      if (!input.currentPassword) {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          message: '请输入原密码',
          status: 400,
          details: { issues: [{ field: 'current_password', message: '请输入原密码' }] },
        });
      }
      const valid = await verifyPassword({
        hash: credential.password,
        password: input.currentPassword,
      });
      if (!valid) {
        throw new AppError({
          code: 'AUTH_INVALID_CREDENTIALS',
          message: '原密码不正确',
          status: 401,
        });
      }
      await tx
        .update(accounts)
        .set({ password: passwordHash, updatedAt: now })
        .where(eq(accounts.id, credential.id));
    } else if (credential) {
      await tx
        .update(accounts)
        .set({ password: passwordHash, updatedAt: now })
        .where(eq(accounts.id, credential.id));
    } else {
      await tx.insert(accounts).values({
        userId: input.userId,
        accountId: input.userId,
        providerId: 'credential',
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  getLogger().info({
    event: 'settings.password_updated',
    msg: 'account password updated',
    user_id: input.userId,
  });
}
