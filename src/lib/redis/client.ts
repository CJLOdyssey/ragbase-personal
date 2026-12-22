import 'server-only';
import Redis from 'ioredis';
import { getServerConfig } from '@/lib/config/server';

let client: Redis | undefined;
let connectPromise: Promise<Redis> | undefined;

function createRedisClient(url: string): Redis {
  const instance = new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    connectTimeout: 3_000,
    maxRetriesPerRequest: 1,
    retryStrategy: (times) => (times > 1 ? null : 100),
  });
  // Connection failures are surfaced by awaited commands; avoid unhandled
  // EventEmitter errors and never print the Redis URL (it contains a password).
  instance.on('error', () => {});
  return instance;
}

/**
 * Returns a connected Redis client backed by validated configuration.
 *
 * Connection errors propagate to the caller so security-sensitive callers
 * (rate limiting) can fail closed instead of silently bypassing limits.
 */
export async function getRedis(): Promise<Redis> {
  if (!client || client.status === 'end') {
    client = createRedisClient(getServerConfig().redisUrl);
  }
  const activeClient = client;
  if (activeClient.status === 'ready') {
    return activeClient;
  }
  if (!connectPromise) {
    connectPromise = (async () => {
      if (activeClient.status === 'wait') {
        await activeClient.connect();
      } else if (activeClient.status !== 'ready') {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            cleanup();
            reject(new Error('Redis connection timed out'));
          }, 3_000);
          const onReady = () => {
            cleanup();
            resolve();
          };
          const onEnd = () => {
            cleanup();
            reject(new Error('Redis connection closed'));
          };
          const cleanup = () => {
            clearTimeout(timeout);
            activeClient.off('ready', onReady);
            activeClient.off('end', onEnd);
          };
          activeClient.once('ready', onReady);
          activeClient.once('end', onEnd);
        });
      }
      return activeClient;
    })().finally(() => {
      connectPromise = undefined;
    });
  }
  return connectPromise;
}

/** Closes the shared Redis connection and clears cached state. */
export async function closeRedis(): Promise<void> {
  const current = client;
  client = undefined;
  if (current) {
    try {
      current.disconnect();
    } catch {
      // Already closed connections need no cleanup.
    }
  }
}
