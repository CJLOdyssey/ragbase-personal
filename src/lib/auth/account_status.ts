import { eq } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import { auditLogs, sessions, users } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { normalizeEmail } from './crypto';
import type { DbUser } from './session';

export type UserStatusAction = 'suspend' | 'restore';

export interface UserStatusChangeResult {
  user: Pick<DbUser, 'id' | 'email' | 'status'>;
  previousStatus: 'active' | 'suspended';
  newStatus: 'active' | 'suspended';
  revokedSessions: number;
}

function validateReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length === 0 || trimmed.length > 500) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '必须提供不超过 500 个字符的操作原因',
      status: 400,
    });
  }
  return trimmed;
}

/**
 * Controlled admin/ops state transition for user accounts.
 *
 * `active -> suspended` revokes every active session in the same transaction;
 * `suspended -> active` restores login eligibility. Both transitions append an
 * `audit_logs` record with operator reason and before/after status.
 */
export async function setUserStatusWithDb(
  db: Database,
  input: {
    email: string;
    action: UserStatusAction;
    reason: string;
  },
): Promise<UserStatusChangeResult> {
  const email = normalizeEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError({ code: 'VALIDATION_FAILED', message: '邮箱格式不正确', status: 400 });
  }
  const reason = validateReason(input.reason);

  return db.transaction(async (tx) => {
    const [user] = await tx
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1)
      .for('update');
    if (!user) {
      throw new AppError({ code: 'RESOURCE_NOT_FOUND', message: '用户不存在', status: 404 });
    }
    if (user.status === 'deleted') {
      throw new AppError({
        code: 'CONFLICT',
        message: '已注销账号不可变更状态',
        status: 409,
      });
    }

    let previousStatus: 'active' | 'suspended';
    let newStatus: 'active' | 'suspended';
    let revokedSessions = 0;

    if (input.action === 'suspend') {
      if (user.status !== 'active') {
        throw new AppError({
          code: 'CONFLICT',
          message: '仅正常状态账号可执行停用',
          status: 409,
        });
      }
      previousStatus = 'active';
      newStatus = 'suspended';
      const revoked = await tx
        .delete(sessions)
        .where(eq(sessions.userId, user.id))
        .returning({ id: sessions.id });
      revokedSessions = revoked.length;
    } else {
      if (user.status !== 'suspended') {
        throw new AppError({
          code: 'CONFLICT',
          message: '仅停用状态账号可执行恢复',
          status: 409,
        });
      }
      previousStatus = 'suspended';
      newStatus = 'active';
    }

    const [updated] = await tx
      .update(users)
      .set({ status: newStatus })
      .where(eq(users.id, user.id))
      .returning({ id: users.id, email: users.email, status: users.status });
    if (!updated) {
      throw new Error('Failed to update user status');
    }

    await tx.insert(auditLogs).values({
      actorUserId: null,
      targetUserId: user.id,
      action: input.action === 'suspend' ? 'account.suspend' : 'account.restore',
      resourceType: 'user',
      resourceId: user.id,
      metadataJson: {
        actor: 'ops_script',
        reason,
        previous_status: previousStatus,
        new_status: newStatus,
        revoked_sessions: revokedSessions,
      },
    });

    return {
      user: updated,
      previousStatus,
      newStatus,
      revokedSessions,
    };
  });
}
