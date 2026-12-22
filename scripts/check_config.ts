import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseServerEnv, ConfigValidationError } from '../src/lib/config/schema';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

try {
  parseServerEnv(process.env);
  process.stdout.write('config check passed\n');
} catch (error) {
  if (error instanceof ConfigValidationError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write('config check failed: unexpected validation error\n');
  }
  process.exitCode = 1;
}
