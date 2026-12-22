import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../src/lib/db/schema';
import { ConfigValidationError, parseServerEnv } from '../src/lib/config/schema';
import { setUserStatusWithDb, type UserStatusAction } from '../src/lib/auth/account_status';
import { AppError } from '../src/lib/errors/app_error';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

function usage(): never {
  process.stderr.write(
    '用法: tsx scripts/manage_user_status.ts <suspend|restore> <email> "<reason>"\n',
  );
  process.exit(1);
}

const [actionArg, emailArg, ...reasonParts] = process.argv.slice(2);
if ((actionArg !== 'suspend' && actionArg !== 'restore') || !emailArg) {
  usage();
}
const reason = reasonParts.join(' ').trim();
if (!reason) {
  usage();
}

let pool: Pool | undefined;
try {
  const config = parseServerEnv(process.env);
  pool = new Pool({ connectionString: config.databaseUrl });
  const db = drizzle(pool, { schema });
  const result = await setUserStatusWithDb(db, {
    email: emailArg,
    action: actionArg as UserStatusAction,
    reason,
  });
  process.stdout.write(
    `${result.user.email}: ${result.previousStatus} -> ${result.newStatus} (revoked_sessions=${result.revokedSessions})\n`,
  );
} catch (error) {
  if (error instanceof AppError) {
    process.stderr.write(`操作失败 [${error.code}]: ${error.message}\n`);
  } else if (error instanceof ConfigValidationError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write('操作失败: 未预期错误\n');
  }
  process.exitCode = 1;
} finally {
  await pool?.end().catch(() => {});
}
