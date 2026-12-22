import 'server-only';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { createHmac } from 'node:crypto';
import type { ServerConfig } from '@/lib/config/schema';
import { AppError } from '@/lib/errors/app_error';

/** Private object storage used for user-owned source files. */
export interface PrivateObjectStorage {
  putObject(input: { key: string; body: Buffer; contentType: string }): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

const SAFE_KEY_SEGMENT = /^[a-zA-Z0-9._-]+$/;
const MAX_OBJECT_KEY_LENGTH = 1024;

function storageUnavailable(cause?: unknown): AppError {
  return new AppError({
    code: 'SERVICE_UNAVAILABLE',
    message: '文件存储服务暂不可用，请稍后重试',
    status: 503,
    cause,
  });
}

/**
 * Rejects traversal, absolute paths and the public `site/` prefix.
 *
 * User objects are private and must always live below a user-specific path;
 * the public site asset adapter is a separate storage boundary.
 */
export function assertSafeObjectKey(key: string): void {
  if (
    key.length === 0 ||
    key.length > MAX_OBJECT_KEY_LENGTH ||
    key.startsWith('/') ||
    key.endsWith('/') ||
    key.includes('\\') ||
    key.includes('\0')
  ) {
    throw new Error('Unsafe object storage key');
  }
  const segments = key.split('/');
  if (segments[0] === 'site') {
    throw new Error('Private objects cannot use the public site prefix');
  }
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || !SAFE_KEY_SEGMENT.test(segment)) {
      throw new Error('Unsafe object storage key');
    }
  }
}

/** Builds a randomized, user-scoped object key below the configured OSS prefix. */
export function buildUserDocumentObjectKey(input: {
  prefix: string;
  userId: string;
  extension: string;
}): string {
  const normalizedPrefix = input.prefix.replace(/^\/+|\/+$/g, '');
  const filename = `${randomUUID()}.${input.extension}`;
  const key = `${normalizedPrefix ? `${normalizedPrefix}/` : ''}users/${input.userId}/documents/${filename}`;
  assertSafeObjectKey(key);
  return key;
}

/** Creates the real local-filesystem adapter for development and tests. */
export function createLocalPrivateObjectStorage(
  rootDir = resolve(process.cwd(), 'tmp/private_storage'),
): PrivateObjectStorage {
  const resolvedRoot = resolve(rootDir);

  function resolveTarget(key: string): string {
    assertSafeObjectKey(key);
    const target = resolve(resolvedRoot, key);
    if (!target.startsWith(`${resolvedRoot}${sep}`)) {
      throw new Error('Unsafe object storage path');
    }
    return target;
  }

  return {
    async putObject({ key, body }) {
      const target = resolveTarget(key);
      try {
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, body, { flag: 'wx' });
      } catch (error) {
        throw storageUnavailable(error);
      }
    },
    async getObject(key) {
      const target = resolveTarget(key);
      try {
        return await readFile(target);
      } catch (error) {
        throw storageUnavailable(error);
      }
    },
    async deleteObject(key) {
      const target = resolveTarget(key);
      try {
        await rm(target, { force: true });
      } catch (error) {
        throw storageUnavailable(error);
      }
    },
  };
}

function buildOssObjectUrl(endpoint: string, bucket: string, key: string): string {
  const parsed = new URL(endpoint);
  const host = parsed.hostname;
  const encodedKey = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const objectHost =
    host.startsWith(`${bucket}.`) || !host.endsWith('.aliyuncs.com') ? host : `${bucket}.${host}`;
  return `https://${objectHost}/${encodedKey}`;
}

function signOssHeader(input: {
  method: 'PUT' | 'GET' | 'DELETE';
  contentType: string;
  date: string;
  bucket: string;
  key: string;
  accessKeyId: string;
  accessKeySecret: string;
}): string {
  const stringToSign = `${input.method}\n\n${input.contentType}\n${input.date}\n/${input.bucket}/${input.key}`;
  const signature = createHmac('sha1', input.accessKeySecret).update(stringToSign).digest('base64');
  return `OSS ${input.accessKeyId}:${signature}`;
}

/**
 * Creates the Aliyun OSS private-bucket adapter.
 *
 * Requests use OSS V1 signatures over direct HTTPS with bounded timeouts. No
 * public-read ACL is applied; callers must fetch objects through the server or
 * a short-lived signed URL.
 */
export function createOssPrivateObjectStorage(oss: ServerConfig['oss']): PrivateObjectStorage {
  if (!oss.configured || !oss.endpoint || !oss.bucket || !oss.accessKeyId || !oss.accessKeySecret) {
    throw storageUnavailable();
  }
  const endpoint = oss.endpoint;
  const bucket = oss.bucket;
  const accessKeyId = oss.accessKeyId;
  const accessKeySecret = oss.accessKeySecret;

  async function sendSigned(
    method: 'PUT' | 'GET' | 'DELETE',
    key: string,
    options: { body?: Buffer; contentType?: string; timeoutMs: number },
  ): Promise<Response> {
    assertSafeObjectKey(key);
    const url = buildOssObjectUrl(endpoint, bucket, key);
    const date = new Date().toUTCString();
    const contentType = options.contentType ?? '';
    const headers: Record<string, string> = {
      Date: date,
      Authorization: signOssHeader({
        method,
        contentType,
        date,
        bucket,
        key,
        accessKeyId,
        accessKeySecret,
      }),
    };
    if (contentType) {
      headers['Content-Type'] = contentType;
    }
    let body: Uint8Array<ArrayBuffer> | undefined;
    if (options.body) {
      const copied = new Uint8Array(new ArrayBuffer(options.body.length));
      copied.set(options.body);
      body = copied;
    }
    try {
      return await fetch(url, {
        method,
        headers,
        ...(body ? { body } : {}),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      throw storageUnavailable(error);
    }
  }

  return {
    async putObject({ key, body, contentType }) {
      const response = await sendSigned('PUT', key, { body, contentType, timeoutMs: 30_000 });
      if (!response.ok) {
        throw storageUnavailable(new Error(`OSS upload failed with status ${response.status}`));
      }
    },
    async getObject(key) {
      const response = await sendSigned('GET', key, { timeoutMs: 60_000 });
      if (!response.ok) {
        throw storageUnavailable(new Error(`OSS download failed with status ${response.status}`));
      }
      try {
        return Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw storageUnavailable(error);
      }
    },
    async deleteObject(key) {
      const response = await sendSigned('DELETE', key, { timeoutMs: 10_000 });
      if (!response.ok && response.status !== 404) {
        throw storageUnavailable(new Error(`OSS delete failed with status ${response.status}`));
      }
    },
  };
}

/** Chooses OSS when configured, local filesystem in development/test, and fails in production. */
export function createPrivateObjectStorage(config: ServerConfig): PrivateObjectStorage {
  if (config.oss.configured) {
    return createOssPrivateObjectStorage(config.oss);
  }
  if (config.nodeEnv === 'production') {
    throw storageUnavailable();
  }
  return createLocalPrivateObjectStorage();
}
