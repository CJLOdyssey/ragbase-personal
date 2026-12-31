import { execFile } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as publicSiteConfigRoute } from '@/app/api/v1/site-config/route';
import { PATCH as adminSiteConfigRoute } from '@/app/api/v1/admin/site-config/route';
import { POST as adminLogoRoute } from '@/app/api/v1/admin/site-config/logo/route';
import { GET as assetRoute } from '@/app/assets/[...slug]/route';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { GET as meRoute } from '@/app/api/v1/auth/me/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { setUserStatusWithDb } from '@/lib/auth/account_status';
import { closeDb, getDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { closeRedis, getRedis } from '@/lib/redis/client';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { clearAiPresetEnvForTests } from '../support/env_fixture';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';

const execFileAsync = promisify(execFile);
const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.20';
const ADMIN_EMAIL = 'admin@example.test';
const MEMBER_EMAIL = 'member@example.test';

let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';
let testRedisUrl = '';
let initialSiteFiles = new Set<string>();
const uploadedFiles: string[] = [];

function sessionCookiePair(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((item) => item.startsWith('session=') || item.startsWith('__Secure-session='));
  if (!cookie) {
    throw new Error('Response did not set a session cookie');
  }
  return cookie.split(';')[0] as string;
}

function jsonRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    origin?: string | null;
    ip?: string;
  } = {},
): Request {
  const headers = new Headers();
  headers.set('x-real-ip', options.ip ?? TEST_IP);
  if (options.cookie) {
    headers.set('cookie', options.cookie);
  }
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

async function flushRedis(): Promise<void> {
  const redis = await getRedis();
  await redis.flushdb();
}

async function login(
  email: string,
): Promise<{ cookie: string; user: { id: string; email: string; role: string } }> {
  await flushRedis();
  sink.clear();
  await ensureRegisteredTestUser(pool, email);
  const sendResponse = await sendEmailCodeRoute(
    jsonRequest('/api/v1/auth/email-code', {
      method: 'POST',
      body: { email, purpose: 'login' },
    }),
  );
  expect(sendResponse.status).toBe(204);
  const code = sink.lastCode();
  const verifyResponse = await verifyEmailCodeRoute(
    jsonRequest('/api/v1/auth/verify', {
      method: 'POST',
      body: { email, code },
    }),
  );
  expect(verifyResponse.status).toBe(200);
  const body = (await verifyResponse.json()) as {
    user: { id: string; email: string; role: string };
  };
  return { cookie: sessionCookiePair(verifyResponse), user: body.user };
}

async function getPublicConfig(): Promise<Response> {
  return publicSiteConfigRoute(jsonRequest('/api/v1/site-config', { method: 'GET', origin: null }));
}

async function patchConfig(
  body: unknown,
  options: { cookie?: string; origin?: string | null } = {},
): Promise<Response> {
  return adminSiteConfigRoute(
    jsonRequest('/api/v1/admin/site-config', {
      method: 'PATCH',
      body,
      cookie: options.cookie,
      origin: options.origin,
    }),
  );
}

async function uploadLogo(
  file: File,
  options: { cookie?: string; origin?: string | null; kind?: string } = {},
): Promise<Response> {
  const form = new FormData();
  form.set('file', file);
  if (options.kind !== undefined) {
    form.set('kind', options.kind);
  }
  const headers = new Headers();
  headers.set('x-real-ip', TEST_IP);
  if (options.cookie) {
    headers.set('cookie', options.cookie);
  }
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  return adminLogoRoute(
    new Request(`${ORIGIN}/api/v1/admin/site-config/logo`, {
      method: 'POST',
      headers,
      body: form,
    }),
  );
}

async function fetchAsset(slug: string[]): Promise<Response> {
  return assetRoute(new Request(`${ORIGIN}/assets/${slug.join('/')}`, { method: 'GET' }), {
    params: Promise.resolve({ slug }),
  });
}

function fileFrom(bytes: Uint8Array, name: string, type?: string): File {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new File([copy], name, type ? { type } : undefined);
}

function makePng(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

beforeAll(async () => {
  process.loadEnvFile('config/.env.local');
  testDatabaseUrl = process.env.TEST_DATABASE_URL ?? '';
  if (!testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL must be set for integration tests');
  }
  const localRedisUrl = process.env.REDIS_URL;
  if (!localRedisUrl) {
    throw new Error('REDIS_URL is required for integration tests');
  }
  const parsedRedis = new URL(localRedisUrl);
  parsedRedis.pathname = '/15';
  testRedisUrl = parsedRedis.toString();

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = testRedisUrl;
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 站点测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.ADMIN_EMAILS = ADMIN_EMAIL;
  process.env.SITE_LOGO_URL = '/assets/logo/default_logo.svg';
  process.env.SITE_FAVICON_URL = '/assets/logo/default_favicon.svg';
  process.env.ALIYUN_SMTP_HOST = '127.0.0.1';
  process.env.ALIYUN_SMTP_PORT = String(sink.port);
  process.env.ALIYUN_SMTP_SECURE = 'false';
  process.env.ALIYUN_SMTP_USER = 'test-user';
  process.env.ALIYUN_SMTP_PASSWORD = 'test-smtp-password';
  process.env.MAIL_FROM = 'RagBase <no-reply@example.test>';
  delete process.env.ALIYUN_OSS_REGION;
  delete process.env.ALIYUN_OSS_ENDPOINT;
  delete process.env.ALIYUN_OSS_BUCKET;
  delete process.env.ALIYUN_OSS_ACCESS_KEY_ID;
  delete process.env.ALIYUN_OSS_ACCESS_KEY_SECRET;

  clearAiPresetEnvForTests();
  resetServerConfigCacheForTests();
  resetAuthForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl });
  try {
    initialSiteFiles = new Set(await readdir(resolve(process.cwd(), 'assets/site')));
  } catch {
    initialSiteFiles = new Set();
  }
});

afterAll(async () => {
  await pool?.end();
  await sink?.close();
  await closeRedis();
  await closeDb();
  resetAuthForTests();
  resetServerConfigCacheForTests();
  for (const url of uploadedFiles) {
    await rm(resolve(process.cwd(), 'assets', url.replace(/^\/assets\//, '')), { force: true });
  }
  try {
    const remaining = await readdir(resolve(process.cwd(), 'assets/site'));
    for (const filename of remaining) {
      if (!initialSiteFiles.has(filename)) {
        await rm(resolve(process.cwd(), 'assets/site', filename), { force: true });
      }
    }
  } catch {
    // assets/site is optional when no local upload occurred
  }
});

beforeEach(async () => {
  await pool.query(
    'TRUNCATE users, verifications, sessions, site_config, audit_logs RESTART IDENTITY CASCADE',
  );
  await flushRedis();
  sink.clear();
  process.env.ADMIN_EMAILS = ADMIN_EMAIL;
  resetServerConfigCacheForTests();
});

describe('site configuration and admin operations', () => {
  it('initializes documented defaults, persists admin PATCH atomically and serves updates immediately', async () => {
    const initialResponse = await getPublicConfig();
    expect(initialResponse.status).toBe(200);
    expect(initialResponse.headers.get('cache-control')).toBe('no-store');
    expect(await initialResponse.json()).toEqual({
      site_name: 'RagBase 站点测试',
      logo_url: '/assets/logo/default_logo.svg',
      favicon_url: '/assets/logo/default_favicon.svg',
      icp_number: null,
      privacy_policy_url: null,
      terms_url: null,
      announcement: null,
    });
    const seeded = await pool.query<{ id: number; updated_by: string | null }>(
      'SELECT id, updated_by FROM site_config',
    );
    expect(seeded.rows).toEqual([{ id: 1, updated_by: null }]);

    const admin = await login(ADMIN_EMAIL);
    const missingOrigin = await patchConfig(
      { site_name: '不应生效' },
      { cookie: admin.cookie, origin: null },
    );
    expect(missingOrigin.status).toBe(403);
    expect((await getPublicConfig().then((r) => r.json())) as { site_name: string }).toMatchObject({
      site_name: 'RagBase 站点测试',
    });

    const patch = {
      site_name: 'RagBase 公开站',
      logo_url: 'https://cdn.example.test/site/logo.png',
      favicon_url: '/assets/logo/default_favicon.svg',
      icp_number: '粤ICP备12345678号-1',
      privacy_policy_url: '#/privacy',
      terms_url: 'https://example.test/terms',
      announcement: '今晚 23:00 进行维护',
    };
    const response = await patchConfig(patch, { cookie: admin.cookie });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(patch);

    const publicAfter = await getPublicConfig();
    expect(await publicAfter.json()).toEqual(patch);
    const row = await pool.query<{
      site_name: string;
      updated_by: string;
      announcement: string;
    }>('SELECT site_name, updated_by, announcement FROM site_config WHERE id = 1');
    expect(row.rows[0]).toEqual({
      site_name: 'RagBase 公开站',
      updated_by: admin.user.id,
      announcement: '今晚 23:00 进行维护',
    });
    const audit = await pool.query<{
      actor_user_id: string;
      action: string;
      resource_type: string;
      resource_id: string;
      metadata_json: {
        source: string;
        changed_fields: string[];
        before: Record<string, unknown>;
        after: Record<string, unknown>;
      };
    }>(
      "SELECT actor_user_id, action, resource_type, resource_id, metadata_json FROM audit_logs WHERE action = 'site_config.update'",
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      actor_user_id: admin.user.id,
      action: 'site_config.update',
      resource_type: 'site_config',
      resource_id: '1',
    });
    expect(audit.rows[0]?.metadata_json.source).toBe('patch');
    expect(audit.rows[0]?.metadata_json.changed_fields).toEqual(
      expect.arrayContaining([
        'site_name',
        'logo_url',
        'icp_number',
        'privacy_policy_url',
        'terms_url',
        'announcement',
      ]),
    );
    expect(audit.rows[0]?.metadata_json.before.site_name).toBe('RagBase 站点测试');
    expect(audit.rows[0]?.metadata_json.after.site_name).toBe('RagBase 公开站');
  });

  it('rejects dangerous URLs and invalid config without changing persisted values or audit', async () => {
    await getPublicConfig();
    const admin = await login(ADMIN_EMAIL);
    const invalidBodies: unknown[] = [
      { logo_url: 'javascript:alert(1)' },
      { logo_url: 'data:image/svg+xml,<svg/>' },
      { logo_url: 'file:///etc/passwd' },
      { logo_url: '/assets/../secret.svg' },
      { favicon_url: 'http://example.test/favicon.ico' },
      { privacy_policy_url: 'javascript:alert(1)' },
      { terms_url: '#/../admin' },
      { site_name: '   ' },
      { announcement: 'a'.repeat(501) },
      { unknown_field: 'x' },
    ];
    for (const body of invalidBodies) {
      const response = await patchConfig(body, { cookie: admin.cookie });
      expect(response.status).toBe(400);
      const payload = (await response.json()) as { error: { code: string } };
      expect(payload.error.code).toBe('SITE_CONFIG_INVALID');
    }
    const row = await pool.query<{ site_name: string; logo_url: string }>(
      'SELECT site_name, logo_url FROM site_config WHERE id = 1',
    );
    expect(row.rows[0]).toEqual({
      site_name: 'RagBase 站点测试',
      logo_url: '/assets/logo/default_logo.svg',
    });
    const audits = await pool.query<{ count: string }>(
      "SELECT count(*) FROM audit_logs WHERE action = 'site_config.update'",
    );
    expect(audits.rows[0]?.count).toBe('0');
  });

  it('enforces role plus current ADMIN_EMAILS allowlist on every admin request', async () => {
    const member = await login(MEMBER_EMAIL);
    const anonymous = await patchConfig({ site_name: '匿名修改' }, { origin: ORIGIN });
    expect(anonymous.status).toBe(401);
    expect(((await anonymous.json()) as { error: { code: string } }).error.code).toBe(
      'UNAUTHENTICATED',
    );

    const forbidden = await patchConfig({ site_name: '普通用户修改' }, { cookie: member.cookie });
    expect(forbidden.status).toBe(403);
    expect(((await forbidden.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

    const admin = await login(ADMIN_EMAIL);
    process.env.ADMIN_EMAILS = 'other@example.test';
    resetServerConfigCacheForTests();
    const removed = await patchConfig({ site_name: '已移出名单修改' }, { cookie: admin.cookie });
    expect(removed.status).toBe(403);
    expect(((await removed.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

    process.env.ADMIN_EMAILS = ADMIN_EMAIL;
    resetServerConfigCacheForTests();
    await pool.query("UPDATE users SET role = 'admin' WHERE email = $1", [MEMBER_EMAIL]);
    const roleWithoutAllowlist = await patchConfig(
      { site_name: '角色不符修改' },
      { cookie: member.cookie },
    );
    expect(roleWithoutAllowlist.status).toBe(403);

    const allowed = await patchConfig({ site_name: '管理员修改' }, { cookie: admin.cookie });
    expect(allowed.status).toBe(200);
    const deniedAudits = await pool.query<{ count: string }>(
      "SELECT count(*) FROM audit_logs WHERE action = 'admin.access_denied'",
    );
    expect(Number(deniedAudits.rows[0]?.count)).toBeGreaterThanOrEqual(3);
  });

  it('uploads validated logos, serves them at public URLs and rejects unsafe files', async () => {
    const admin = await login(ADMIN_EMAIL);
    const member = await login(MEMBER_EMAIL);
    const png = makePng(64, 96);
    const upload = await uploadLogo(fileFrom(png, 'logo.png', 'image/png'), {
      cookie: admin.cookie,
    });
    expect(upload.status).toBe(200);
    const uploadBody = (await upload.json()) as {
      logo_url: string;
      site_config: { logo_url: string; site_name: string };
    };
    expect(uploadBody.logo_url).toMatch(/^\/assets\/site\/logo-[0-9a-f-]+\.png$/);
    expect(uploadBody.site_config.logo_url).toBe(uploadBody.logo_url);
    uploadedFiles.push(uploadBody.logo_url);

    const row = await pool.query<{ logo_url: string; updated_by: string }>(
      'SELECT logo_url, updated_by FROM site_config WHERE id = 1',
    );
    expect(row.rows[0]).toEqual({ logo_url: uploadBody.logo_url, updated_by: admin.user.id });
    const audit = await pool.query<{
      metadata_json: { source: string; upload: Record<string, unknown> };
    }>("SELECT metadata_json FROM audit_logs WHERE action = 'site_config.update'");
    expect(audit.rows[0]?.metadata_json).toMatchObject({
      source: 'logo_upload',
      upload: { format: 'png', width: 64, height: 96, size: 24 },
    });

    const filename = uploadBody.logo_url.split('/').pop() as string;
    const asset = await fetchAsset(['site', filename]);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toBe('image/png');
    expect(asset.headers.get('cache-control')).toContain('public');
    expect(Buffer.from(await asset.arrayBuffer())).toEqual(png);

    const publicConfig = (await (await getPublicConfig()).json()) as { logo_url: string };
    expect(publicConfig.logo_url).toBe(uploadBody.logo_url);

    const defaultAsset = await fetchAsset(['logo', 'default_logo.svg']);
    expect(defaultAsset.status).toBe(200);
    expect(defaultAsset.headers.get('content-type')).toBe('image/svg+xml');
    expect(defaultAsset.headers.get('content-security-policy')).toContain("default-src 'none'");

    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><!-- remove --><rect width="64" height="64" fill="#1f6feb"/></svg>',
    );
    const svgUpload = await uploadLogo(fileFrom(svg, 'logo.svg', 'image/svg+xml'), {
      cookie: admin.cookie,
    });
    expect(svgUpload.status).toBe(200);
    const svgBody = (await svgUpload.json()) as { logo_url: string };
    uploadedFiles.push(svgBody.logo_url);
    const svgAsset = await fetchAsset(['site', svgBody.logo_url.split('/').pop() as string]);
    expect(svgAsset.headers.get('content-type')).toBe('image/svg+xml');
    expect(await svgAsset.text()).not.toContain('<!--');

    const faviconPng = makePng(40, 40);
    const faviconUpload = await uploadLogo(fileFrom(faviconPng, 'favicon.png', 'image/png'), {
      cookie: admin.cookie,
      kind: 'favicon',
    });
    expect(faviconUpload.status).toBe(200);
    const faviconBody = (await faviconUpload.json()) as {
      favicon_url: string;
      site_config: { favicon_url: string; logo_url: string };
    };
    expect(faviconBody.favicon_url).toMatch(/^\/assets\/site\/favicon-[0-9a-f-]+\.png$/);
    expect(faviconBody.site_config.favicon_url).toBe(faviconBody.favicon_url);
    expect(faviconBody.site_config.logo_url).toBe(svgBody.logo_url);
    uploadedFiles.push(faviconBody.favicon_url);
    const faviconRow = await pool.query<{ favicon_url: string; logo_url: string }>(
      'SELECT favicon_url, logo_url FROM site_config WHERE id = 1',
    );
    expect(faviconRow.rows[0]).toEqual({
      favicon_url: faviconBody.favicon_url,
      logo_url: svgBody.logo_url,
    });
    const faviconAudit = await pool.query<{
      metadata_json: { source: string; changed_fields: string[]; upload: Record<string, unknown> };
    }>(
      "SELECT metadata_json FROM audit_logs WHERE action = 'site_config.update' AND metadata_json->>'source' = 'favicon_upload'",
    );
    expect(faviconAudit.rows).toHaveLength(1);
    expect(faviconAudit.rows[0]?.metadata_json).toMatchObject({
      source: 'favicon_upload',
      changed_fields: ['favicon_url'],
      upload: { format: 'png', width: 40, height: 40, size: 24 },
    });
    const faviconAsset = await fetchAsset([
      'site',
      faviconBody.favicon_url.split('/').pop() as string,
    ]);
    expect(faviconAsset.status).toBe(200);
    expect(Buffer.from(await faviconAsset.arrayBuffer())).toEqual(faviconPng);
    const publicConfigAfterFavicon = (await (await getPublicConfig()).json()) as {
      favicon_url: string;
    };
    expect(publicConfigAfterFavicon.favicon_url).toBe(faviconBody.favicon_url);

    const invalidKindUpload = await uploadLogo(fileFrom(faviconPng, 'favicon.png', 'image/png'), {
      cookie: admin.cookie,
      kind: 'avatar',
    });
    expect(invalidKindUpload.status).toBe(400);
    expect(((await invalidKindUpload.json()) as { error: { code: string } }).error.code).toBe(
      'VALIDATION_FAILED',
    );

    const beforeInvalid = await pool.query<{ logo_url: string; favicon_url: string }>(
      'SELECT logo_url, favicon_url FROM site_config WHERE id = 1',
    );
    const invalidUploads: { file: File; code: string; status: number }[] = [
      {
        file: new File(
          [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
          'x.svg',
        ),
        code: 'SITE_CONFIG_INVALID',
        status: 400,
      },
      {
        file: fileFrom(makePng(31, 64), 'small.png'),
        code: 'LOGO_DIMENSIONS_INVALID',
        status: 400,
      },
      {
        file: fileFrom(Buffer.from('not an image'), 'x.txt'),
        code: 'LOGO_TYPE_UNSUPPORTED',
        status: 415,
      },
      {
        file: fileFrom(Buffer.alloc(2 * 1024 * 1024 + 1), 'huge.png'),
        code: 'LOGO_TOO_LARGE',
        status: 413,
      },
    ];
    for (const item of invalidUploads) {
      const response = await uploadLogo(item.file, { cookie: admin.cookie });
      expect(response.status).toBe(item.status);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(item.code);
    }
    const afterInvalid = await pool.query<{ logo_url: string; favicon_url: string }>(
      'SELECT logo_url, favicon_url FROM site_config WHERE id = 1',
    );
    expect(afterInvalid.rows[0]).toEqual(beforeInvalid.rows[0]);

    const memberUpload = await uploadLogo(fileFrom(png, 'logo.png'), { cookie: member.cookie });
    expect(memberUpload.status).toBe(403);
    const memberFaviconUpload = await uploadLogo(fileFrom(faviconPng, 'favicon.png'), {
      cookie: member.cookie,
      kind: 'favicon',
    });
    expect(memberFaviconUpload.status).toBe(403);
    const noOriginUpload = await uploadLogo(fileFrom(png, 'logo.png'), {
      cookie: admin.cookie,
      origin: null,
    });
    expect(noOriginUpload.status).toBe(403);
  });

  it('suspends and restores users with session revocation, audit and controlled CLI entry', async () => {
    const firstLogin = await login(MEMBER_EMAIL);
    await login(MEMBER_EMAIL);
    const sessionCountBefore = await pool.query<{ count: string }>(
      'SELECT count(*) FROM sessions WHERE user_id = $1',
      [firstLogin.user.id],
    );
    expect(sessionCountBefore.rows[0]?.count).toBe('2');

    const suspended = await setUserStatusWithDb(getDb(), {
      email: MEMBER_EMAIL,
      action: 'suspend',
      reason: '违规使用测试',
    });
    expect(suspended).toMatchObject({
      previousStatus: 'active',
      newStatus: 'suspended',
      revokedSessions: 2,
    });
    const sessionsAfter = await pool.query<{ count: string }>(
      'SELECT count(*) FROM sessions WHERE user_id = $1',
      [firstLogin.user.id],
    );
    expect(sessionsAfter.rows[0]?.count).toBe('0');
    const meAfterSuspend = await meRoute(
      jsonRequest('/api/v1/auth/me', { method: 'GET', cookie: firstLogin.cookie, origin: null }),
    );
    expect(meAfterSuspend.status).toBe(401);
    const suspendAudit = await pool.query<{
      target_user_id: string;
      metadata_json: Record<string, unknown>;
    }>("SELECT target_user_id, metadata_json FROM audit_logs WHERE action = 'account.suspend'");
    expect(suspendAudit.rows[0]).toMatchObject({ target_user_id: firstLogin.user.id });
    expect(suspendAudit.rows[0]?.metadata_json).toMatchObject({
      actor: 'ops_script',
      reason: '违规使用测试',
      previous_status: 'active',
      new_status: 'suspended',
      revoked_sessions: 2,
    });

    const env = {
      ...process.env,
      CONFIG_ENV_FILE: '/dev/null',
      NODE_ENV: 'test' as const,
      DATABASE_URL: testDatabaseUrl,
      REDIS_URL: testRedisUrl,
      PUBLIC_BASE_URL: ORIGIN,
    };
    const cli = await execFileAsync(
      'npm',
      ['run', '--silent', 'user:status', '--', 'restore', MEMBER_EMAIL, '复核恢复'],
      { cwd: process.cwd(), env, timeout: 30_000 },
    );
    expect(cli.stdout).toContain(`${MEMBER_EMAIL}: suspended -> active (revoked_sessions=0)`);
    const restoreAudit = await pool.query<{ metadata_json: Record<string, unknown> }>(
      "SELECT metadata_json FROM audit_logs WHERE action = 'account.restore'",
    );
    expect(restoreAudit.rows[0]?.metadata_json).toMatchObject({
      reason: '复核恢复',
      previous_status: 'suspended',
      new_status: 'active',
    });

    const restoredLogin = await login(MEMBER_EMAIL);
    expect(restoredLogin.user.email).toBe(MEMBER_EMAIL);
    await expect(
      setUserStatusWithDb(getDb(), {
        email: 'missing@example.test',
        action: 'suspend',
        reason: 'x',
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    await expect(
      setUserStatusWithDb(getDb(), { email: MEMBER_EMAIL, action: 'restore', reason: 'x' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
  });
});
