import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerConfig } from '@/lib/config/schema';
import { AppError } from '@/lib/errors/app_error';
import {
  assertSafeObjectKey,
  buildUserDocumentObjectKey,
  createLocalPrivateObjectStorage,
  createOssPrivateObjectStorage,
  createPrivateObjectStorage,
} from '@/lib/ingestion/storage';

const OSS_CONFIG: ServerConfig['oss'] = {
  region: 'oss-cn-guangzhou',
  endpoint: 'https://oss-cn-guangzhou.aliyuncs.com',
  bucket: 'ragbase-private-test',
  accessKeyId: 'test-access-key',
  accessKeySecret: 'test-secret',
  prefix: 'ragbase/',
  configured: true,
};

async function expectStorageUnavailable(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
}

describe('object storage safety and local adapter', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('builds user-scoped randomized keys and rejects unsafe paths', async () => {
    const key = buildUserDocumentObjectKey({
      prefix: '/ragbase/',
      userId: '11111111-1111-4111-8111-111111111111',
      extension: 'pdf',
    });
    expect(key).toMatch(
      /^ragbase\/users\/11111111-1111-4111-8111-111111111111\/documents\/[0-9a-f-]{36}\.pdf$/,
    );
    expect(
      buildUserDocumentObjectKey({
        prefix: '',
        userId: '11111111-1111-4111-8111-111111111111',
        extension: 'md',
      }).startsWith('users/'),
    ).toBe(true);

    for (const unsafe of [
      '',
      '/abs',
      'users/../secret',
      'users/./x',
      'users//x',
      'site/logo.png',
      'users\\x',
    ]) {
      expect(() => assertSafeObjectKey(unsafe)).toThrow(
        /Unsafe object storage key|public site prefix/,
      );
    }

    const root = await mkdtemp(join(tmpdir(), 'ragbase-object-storage-'));
    tempDirs.push(root);
    const storage = createLocalPrivateObjectStorage(root);
    const body = Buffer.from('private document content');
    await storage.putObject({ key, body, contentType: 'text/plain' });
    expect(await readFile(join(root, key))).toEqual(body);
    expect(await storage.getObject(key)).toEqual(body);
    await storage.deleteObject(key);
    await expectStorageUnavailable(storage.getObject(key));
    await expect(
      storage.putObject({ key, body, contentType: 'text/plain' }),
    ).resolves.toBeUndefined();
    await expect(storage.putObject({ key, body, contentType: 'text/plain' })).rejects.toMatchObject(
      {
        code: 'SERVICE_UNAVAILABLE',
        status: 503,
      },
    );
  });

  it('selects local storage outside production and fails in production without OSS', async () => {
    const local = createPrivateObjectStorage({
      oss: OSS_CONFIG,
      nodeEnv: 'test',
    } as ServerConfig);
    expect(local).toBeDefined();
    expect(() =>
      createPrivateObjectStorage({
        oss: { ...OSS_CONFIG, configured: false },
        nodeEnv: 'production',
      } as ServerConfig),
    ).toThrow(AppError);
    expect(() =>
      createPrivateObjectStorage({
        oss: { ...OSS_CONFIG, configured: false },
        nodeEnv: 'test',
      } as ServerConfig),
    ).not.toThrow();
  });
});

describe('Aliyun OSS private adapter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('signs PUT/GET/DELETE over HTTPS without public-read ACL and maps failures', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T00:00:00.000Z'));
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (init?.method === 'GET') {
        return new Response('stored bytes', { status: 200 });
      }
      return new Response(null, { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const storage = createOssPrivateObjectStorage(OSS_CONFIG);
    const key = 'ragbase/users/u1/documents/file.pdf';

    await storage.putObject({
      key,
      body: Buffer.from('pdf bytes'),
      contentType: 'application/pdf',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [putUrl, putInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(putUrl).toBe(
      'https://ragbase-private-test.oss-cn-guangzhou.aliyuncs.com/ragbase/users/u1/documents/file.pdf',
    );
    expect(putInit.method).toBe('PUT');
    const putHeaders = putInit.headers as Record<string, string>;
    expect(putHeaders['Content-Type']).toBe('application/pdf');
    expect(putHeaders.Date).toBe('Tue, 22 Dec 2026 00:00:00 GMT');
    const expectedPutSignature = createHmac('sha1', 'test-secret')
      .update(`PUT\n\napplication/pdf\n${putHeaders.Date}\n/ragbase-private-test/${key}`)
      .digest('base64');
    expect(putHeaders.Authorization).toBe(`OSS test-access-key:${expectedPutSignature}`);
    expect(putHeaders['x-oss-object-acl']).toBeUndefined();
    expect(Object.values(putHeaders).join(' ').toLowerCase()).not.toContain('public-read');
    expect(Buffer.from((putInit.body as Uint8Array) ?? []).toString()).toBe('pdf bytes');
    expect(putInit.signal).toBeInstanceOf(AbortSignal);

    const fetched = await storage.getObject(key);
    expect(fetched.toString()).toBe('stored bytes');
    const [getUrl, getInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(getUrl).toBe(putUrl);
    expect(getInit.method).toBe('GET');
    const expectedGetSignature = createHmac('sha1', 'test-secret')
      .update(`GET\n\n\n${putHeaders.Date}\n/ragbase-private-test/${key}`)
      .digest('base64');
    expect((getInit.headers as Record<string, string>).Authorization).toBe(
      `OSS test-access-key:${expectedGetSignature}`,
    );

    await storage.deleteObject(key);
    const [, deleteInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(deleteInit.method).toBe('DELETE');
    const expectedDeleteSignature = createHmac('sha1', 'test-secret')
      .update(`DELETE\n\n\n${putHeaders.Date}\n/ragbase-private-test/${key}`)
      .digest('base64');
    expect((deleteInit.headers as Record<string, string>).Authorization).toBe(
      `OSS test-access-key:${expectedDeleteSignature}`,
    );

    fetchMock.mockResolvedValueOnce(new Response('denied', { status: 403 }));
    await expectStorageUnavailable(
      storage.putObject({ key, body: Buffer.from('x'), contentType: 'text/plain' }),
    );
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    await expectStorageUnavailable(storage.getObject(key));
  });
});
