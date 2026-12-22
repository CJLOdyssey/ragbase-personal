import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createBackupWorker } from '@/lib/backup/worker';
import { closeBackupQueue } from '@/lib/backup/queue';
import { closeDb } from '@/lib/db/client';
import { getLogger } from '@/lib/logger';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const handle = await createBackupWorker({ startRecovery: true });
getLogger().info({
  event: 'backup.worker_started',
  msg: 'backup worker started',
});

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  getLogger().info({
    event: 'backup.worker_stopping',
    msg: 'backup worker stopping',
    signal,
  });
  await handle.close();
  await closeBackupQueue();
  await closeDb();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
