import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ConfigValidationError, parseServerEnv } from '../src/lib/config/schema';
import { DatabaseMigrationError, runMigrations } from '../src/lib/db/migrate';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

try {
  const config = parseServerEnv(process.env);
  const result = await runMigrations(config.databaseUrl);
  process.stdout.write(
    `database migrations complete: ${result.appliedMigrations}/${result.totalMigrations} applied\n`,
  );
} catch (error) {
  if (error instanceof ConfigValidationError || error instanceof DatabaseMigrationError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write('database migration failed: unexpected error\n');
  }
  process.exitCode = 1;
}
