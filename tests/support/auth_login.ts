import type { Pool } from 'pg';

export interface EnsureRegisteredTestUserOptions {
  /** Leave email_verified_at null to exercise first-login side effects. */
  firstLogin?: boolean;
}

/**
 * Seeds an active account so integration tests can exercise code login.
 * Code login no longer auto-creates unknown accounts.
 */
export async function ensureRegisteredTestUser(
  pool: Pool,
  email: string,
  options: EnsureRegisteredTestUserOptions = {},
): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const verified = !options.firstLogin;
  const result = await pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, role, status, email_verified, email_verified_at)
     VALUES ($1, $2, 'user', 'active', $3, CASE WHEN $3 THEN now() ELSE NULL END)
     ON CONFLICT (lower(email)) DO UPDATE SET
       status = 'active',
       deleted_at = NULL,
       email_verified = EXCLUDED.email_verified,
       email_verified_at = CASE
         WHEN EXCLUDED.email_verified THEN COALESCE(users.email_verified_at, now())
         ELSE NULL
       END,
       updated_at = now()
     RETURNING id`,
    [normalized, normalized.split('@')[0]?.slice(0, 80) || 'tester', verified],
  );
  return result.rows[0]!.id;
}
