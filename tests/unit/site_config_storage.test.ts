import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerConfig } from '@/lib/config/schema';
import {
  buildOssPublicUrl,
  createLocalSiteAssetStorage,
  createOssSiteAssetStorage,
} from '@/lib/site_config/storage';

const tempDirs: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('site asset storage helpers', () => {
  it('builds public OSS URLs for standard and custom endpoints', () => {
    expect(
      buildOssPublicUrl(
        'https://oss-cn-guangzhou.aliyuncs.com',
        'ragbase-public',
        'site/logo-abc.png',
      ),
    ).toBe('https://ragbase-public.oss-cn-guangzhou.aliyuncs.com/site/logo-abc.png');
    expect(buildOssPublicUrl('https://cdn.example.test', 'ignored', 'site/logo-abc.svg')).toBe(
      'https://cdn.example.test/site/logo-abc.svg',
    );
  });

  it('writes, reads back and removes local site assets without overwriting', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ragbase-site-storage-'));
    tempDirs.push(dir);
    const storage = createLocalSiteAssetStorage(dir);

    const stored = await storage.putSiteAsset({
      key: 'site/logo-test.png',
      body: Buffer.from('png-bytes'),
      contentType: 'image/png',
    });
    expect(stored).toEqual({ key: 'site/logo-test.png', url: '/assets/site/logo-test.png' });
    expect(await readFile(join(dir, 'site/logo-test.png'), 'utf8')).toBe('png-bytes');

    await expect(
      storage.putSiteAsset({
        key: 'site/logo-test.png',
        body: Buffer.from('other'),
        contentType: 'image/png',
      }),
    ).rejects.toThrow();

    await storage.removeSiteAsset('site/logo-test.png');
    await expect(readFile(join(dir, 'site/logo-test.png'))).rejects.toThrow();
  });

  it('rejects traversal or non-site keys', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ragbase-site-storage-'));
    tempDirs.push(dir);
    const storage = createLocalSiteAssetStorage(dir);
    for (const key of ['../secret.png', 'site/../secret.png', 'users/a.png', 'site/a.exe']) {
      await expect(
        storage.putSiteAsset({ key, body: Buffer.from('x'), contentType: 'image/png' }),
      ).rejects.toThrow('Unsafe site asset storage key');
    }
  });
});

describe('OSS site asset adapter', () => {
  const configured = {
    region: 'oss-cn-guangzhou',
    endpoint: 'https://oss-cn-guangzhou.aliyuncs.com',
    bucket: 'ragbase-public',
    accessKeyId: 'test-access-key-id',
    accessKeySecret: 'test-access-key-secret',
    prefix: 'ragbase/',
    configured: true,
  } satisfies ServerConfig['oss'];

  it('signs and sends PUT/DELETE requests without exposing the access secret', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const storage = createOssSiteAssetStorage(configured);
    const payload = Buffer.from('png-bytes');

    const stored = await storage.putSiteAsset({
      key: 'site/logo-test.png',
      body: payload,
      contentType: 'image/png',
    });
    expect(stored).toEqual({
      key: 'site/logo-test.png',
      url: 'https://ragbase-public.oss-cn-guangzhou.aliyuncs.com/site/logo-test.png',
    });
    expect(calls[0]?.url).toBe(stored.url);
    expect(calls[0]?.init?.method).toBe('PUT');
    const putHeaders = new Headers(calls[0]?.init?.headers);
    expect(putHeaders.get('content-type')).toBe('image/png');
    expect(putHeaders.get('x-oss-object-acl')).toBe('public-read');
    expect(putHeaders.get('x-oss-date')).toMatch(/^\d{8}T\d{6}Z$/);
    expect(putHeaders.get('x-oss-content-sha256')).toBe('UNSIGNED-PAYLOAD');
    expect(putHeaders.get('authorization')).toMatch(
      /^OSS4-HMAC-SHA256 Credential=test-access-key-id\/\d{8}\/cn-guangzhou\/oss\/aliyun_v4_request,Signature=[0-9a-f]{64}$/,
    );
    expect(putHeaders.get('authorization')).not.toContain('test-access-key-secret');
    expect(Buffer.from(calls[0]?.init?.body as Uint8Array)).toEqual(payload);

    await storage.removeSiteAsset('site/logo-test.png');
    expect(calls[1]?.init?.method).toBe('DELETE');
    expect(new Headers(calls[1]?.init?.headers).get('authorization')).toMatch(
      /^OSS4-HMAC-SHA256 Credential=test-access-key-id\//,
    );
  });

  it('maps OSS HTTP failure to SERVICE_UNAVAILABLE and rejects unconfigured adapter', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<Error/>', { status: 403 })),
    );
    const storage = createOssSiteAssetStorage(configured);
    await expect(
      storage.putSiteAsset({
        key: 'site/logo-test.png',
        body: Buffer.from('x'),
        contentType: 'image/png',
      }),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });

    expect(() => createOssSiteAssetStorage({ ...configured, configured: false })).toThrow(
      expect.objectContaining({ code: 'SERVICE_UNAVAILABLE', status: 503 }),
    );
  });
});
