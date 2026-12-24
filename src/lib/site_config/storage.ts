import 'server-only';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { ServerConfig } from '@/lib/config/schema';
import { signOssV4Request } from '@/lib/oss_v4_signer';
import { AppError } from '@/lib/errors/app_error';

export interface SiteAssetStorage {
  putSiteAsset(input: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<{ key: string; url: string }>;
  removeSiteAsset(key: string): Promise<void>;
}

const SAFE_SITE_KEY_PATTERN = /^site\/[a-z0-9][a-z0-9-]*\.(?:png|jpg|webp|svg)$/;

function assertSafeKey(key: string): void {
  if (!SAFE_SITE_KEY_PATTERN.test(key)) {
    throw new Error('Unsafe site asset storage key');
  }
}

/** Builds the public object URL for an Aliyun OSS endpoint and bucket. */
export function buildOssPublicUrl(endpoint: string, bucket: string, key: string): string {
  const parsed = new URL(endpoint);
  const host = parsed.hostname;
  const encodedKey = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const publicHost =
    host.startsWith(`${bucket}.`) || !host.endsWith('.aliyuncs.com') ? host : `${bucket}.${host}`;
  return `https://${publicHost}/${encodedKey}`;
}

/**
 * Creates the local development/test site asset adapter.
 *
 * Files are written under `assets/site/` and served by the `/assets/[...slug]`
 * route handler; this is a real filesystem write, not a fake success branch.
 */
export function createLocalSiteAssetStorage(
  rootDir = resolve(process.cwd(), 'assets'),
): SiteAssetStorage {
  return {
    async putSiteAsset({ key, body }) {
      assertSafeKey(key);
      const target = resolve(rootDir, key);
      const siteRoot = resolve(rootDir, 'site');
      if (!target.startsWith(`${siteRoot}/`) && target !== siteRoot) {
        throw new Error('Unsafe site asset path');
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, body, { flag: 'wx' });
      return { key, url: `/assets/${key}` };
    },
    async removeSiteAsset(key) {
      assertSafeKey(key);
      const target = resolve(rootDir, key);
      const siteRoot = resolve(rootDir, 'site');
      if (!target.startsWith(`${siteRoot}/`) && target !== siteRoot) {
        return;
      }
      await rm(target, { force: true });
    },
  };
}

/**
 * Creates the Aliyun OSS adapter for the public `site/` prefix.
 *
 * Uses a signed HTTPS request directly (OSS V4 signature) instead of the
 * bundled SDK, avoiding optional proxy-agent resolution failures in the
 * Next.js production build. Any upload failure is surfaced as
 * `SERVICE_UNAVAILABLE`; callers must not update configuration on failure.
 */
export function createOssSiteAssetStorage(oss: ServerConfig['oss']): SiteAssetStorage {
  if (!oss.configured || !oss.endpoint || !oss.bucket || !oss.accessKeyId || !oss.accessKeySecret) {
    throw new AppError({
      code: 'SERVICE_UNAVAILABLE',
      message: '站点存储服务暂不可用，请稍后重试',
      status: 503,
    });
  }
  const endpoint = oss.endpoint;
  const bucket = oss.bucket;
  const accessKeyId = oss.accessKeyId;
  const accessKeySecret = oss.accessKeySecret;
  const region = oss.region;

  function storageFailure(cause: unknown): AppError {
    return new AppError({
      code: 'SERVICE_UNAVAILABLE',
      message: '站点存储服务暂不可用，请稍后重试',
      status: 503,
      cause,
    });
  }

  return {
    async putSiteAsset({ key, body, contentType }) {
      assertSafeKey(key);
      const url = buildOssPublicUrl(endpoint, bucket, key);
      const headers = signOssV4Request({
        method: 'PUT',
        region,
        bucket,
        key,
        accessKeyId,
        accessKeySecret,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=31536000',
          'x-oss-object-acl': 'public-read',
        },
      });
      const payload = new Uint8Array(body.length);
      payload.set(body);
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'PUT',
          headers,
          body: payload,
          signal: AbortSignal.timeout(10_000),
        });
      } catch (error) {
        throw storageFailure(error);
      }
      if (!response.ok) {
        throw storageFailure(new Error(`OSS upload failed with status ${response.status}`));
      }
      return { key, url };
    },
    async removeSiteAsset(key) {
      assertSafeKey(key);
      const url = buildOssPublicUrl(endpoint, bucket, key);
      const headers = signOssV4Request({
        method: 'DELETE',
        region,
        bucket,
        key,
        accessKeyId,
        accessKeySecret,
      });
      try {
        const response = await fetch(url, {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok && response.status !== 404) {
          throw new Error(`OSS delete failed with status ${response.status}`);
        }
      } catch {
        // Best-effort cleanup after a failed config update; swallow only here.
      }
    },
  };
}

/** Chooses OSS in production/configured environments and local storage in dev/test. */
export function createSiteAssetStorage(config: ServerConfig): SiteAssetStorage {
  if (config.oss.configured) {
    return createOssSiteAssetStorage(config.oss);
  }
  if (config.nodeEnv === 'production') {
    throw new AppError({
      code: 'SERVICE_UNAVAILABLE',
      message: '站点存储服务暂不可用，请稍后重试',
      status: 503,
    });
  }
  return createLocalSiteAssetStorage();
}
