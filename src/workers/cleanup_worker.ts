import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getLogger } from '@/lib/logger';
import { createCleanupWorker } from '@/lib/trash/cleanup_worker';
import { closeCleanupQueue } from '@/lib/trash/cleanup_queue';
import { closeDb } from '@/lib/db/client';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const handle = await createCleanupWorker({ startRecovery: true });
getLogger().info({
  event: 'trash.cleanup_worker_started',
  msg: 'trash cleanup worker started',
});

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  getLogger().info({
    event: 'trash.cleanup_worker_stopping',
    msg: 'trash cleanup worker stopping',
    signal,
  });
  await handle.close();
  await closeCleanupQueue();
  await closeDb();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
