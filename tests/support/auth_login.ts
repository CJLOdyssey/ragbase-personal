import type { Pool } from 'pg';

/**
 * Seeds an active, email-verified account so integration tests can exercise
 * code login. Code login no longer auto-creates unknown accounts.
 */
export async function ensureRegisteredTestUser(pool: Pool, email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, role, status, email_verified, email_verified_at)
     VALUES ($1, $2, 'user', 'active', true, now())
     ON CONFLICT (lower(email)) DO UPDATE SET
       status = 'active',
       deleted_at = NULL,
       email_verified = true,
       email_verified_at = COALESCE(users.email_verified_at, now()),
       updated_at = now()
     RETURNING id`,
    [normalized, normalized.split('@')[0]?.slice(0, 80) || 'tester'],
  );
  return result.rows[0]!.id;
}
