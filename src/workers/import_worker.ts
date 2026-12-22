import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getLogger } from '@/lib/logger';
import { createImportWorker } from '@/lib/ingestion/import_worker';
import { closeImportQueue } from '@/lib/ingestion/queue';
import { closeDb } from '@/lib/db/client';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const handle = await createImportWorker({ startRecovery: true });
getLogger().info({
  event: 'import.worker_started',
  msg: 'document import worker started',
});

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  getLogger().info({
    event: 'import.worker_stopping',
    msg: 'document import worker stopping',
    signal,
  });
  await handle.close();
  await closeImportQueue();
  await closeDb();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
