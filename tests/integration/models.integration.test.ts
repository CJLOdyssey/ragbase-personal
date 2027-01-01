import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { POST as sendEmailCodeRoute } from '@/app/api/v1/auth/email-code/route';
import { POST as verifyEmailCodeRoute } from '@/app/api/v1/auth/verify/route';
import { POST as createKbRoute } from '@/app/api/v1/knowledge-bases/route';
import { PATCH as patchKbRoute } from '@/app/api/v1/knowledge-bases/[id]/route';
import { resetAuthForTests } from '@/lib/auth/auth';
import { finalizeLoginUser } from '@/lib/auth/service';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { closeDb } from '@/lib/db/client';
import { runMigrations } from '@/lib/db/migrate';
import { decryptApiKey } from '@/lib/model/encryption';
import { resolveAutoSelectedModel, resolveRerankModel } from '@/lib/model/auto_select';
import { completeTextWithModel } from '@/lib/model/gateway';
import { resolveModelById } from '@/lib/model/service';
import { createLogger, resetLoggerForTests, setLoggerForTests } from '@/lib/logger';
import { closeRedis, getRedis } from '@/lib/redis/client';
import {
  GET as listServicesRoute,
  POST as createServiceRoute,
} from '@/app/api/v1/model-services/route';
import {
  DELETE as deleteServiceRoute,
  PATCH as patchServiceRoute,
} from '@/app/api/v1/model-services/[id]/route';
import { POST as testServiceRoute } from '@/app/api/v1/model-services/[id]/test/route';
import {
  GET as listServiceKeysRoute,
  POST as createServiceKeyRoute,
} from '@/app/api/v1/model-services/[id]/keys/route';
import {
  DELETE as deleteServiceKeyRoute,
  PATCH as patchServiceKeyRoute,
} from '@/app/api/v1/model-services/[id]/keys/[keyId]/route';
import { POST as revealServiceKeyRoute } from '@/app/api/v1/model-services/[id]/keys/[keyId]/reveal/route';
import { POST as checkServiceKeyRoute } from '@/app/api/v1/model-services/[id]/keys/[keyId]/check/route';
import { POST as checkAllServiceKeysRoute } from '@/app/api/v1/model-services/[id]/keys/check-all/route';
import { POST as fetchModelsRoute } from '@/app/api/v1/model-services/[id]/fetch-models/route';
import { GET as listModelsRoute, POST as createModelRoute } from '@/app/api/v1/models/route';
import {
  DELETE as deleteModelRoute,
  PATCH as patchModelRoute,
} from '@/app/api/v1/models/[id]/route';
import { GET as getModelReferencesRoute } from '@/app/api/v1/models/[id]/references/route';
import { GET as getModelServiceReferencesRoute } from '@/app/api/v1/model-services/[id]/references/route';
import { SmtpSink } from '../support/smtp_sink';
import { ensureRegisteredTestUser } from '../support/auth_login';
import { resetTestDatabase } from '../support/test_db_reset';

const ORIGIN = 'http://localhost:3000';
const TEST_IP = '203.0.113.80';
const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

const AI_PRESET_ENV_KEYS = [
  'AI_PRIMARY_PROVIDER',
  'AI_PRIMARY_BASE_URL',
  'AI_PRIMARY_CHAT_MODEL',
  'AI_PRIMARY_API_KEY',
  'AI_EMBEDDING_PROVIDER',
  'AI_EMBEDDING_BASE_URL',
  'AI_EMBEDDING_MODEL',
  'AI_EMBEDDING_API_KEY',
  'AI_FALLBACK_PROVIDER',
  'AI_FALLBACK_BASE_URL',
  'AI_FALLBACK_CHAT_MODEL',
  'AI_FALLBACK_API_KEY',
] as const;

let sink: SmtpSink;
let pool: Pool;
let testDatabaseUrl = '';

interface UserSession {
  cookie: string;
  user: { id: string; email: string; role: string };
}

interface ErrorBody {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

interface ServiceEndpointBody {
  id: string;
  type: string;
  base_url: string;
  is_default_chat: boolean;
  created_at: string;
  updated_at: string;
}

interface ServiceBody {
  id: string;
  provider_key: string;
  display_name: string;
  endpoints: ServiceEndpointBody[];
  api_key_last4: string;
  request_timeout_seconds: number | null;
  stream_enabled: boolean;
  custom_headers: Record<string, string>;
  keys?: Array<{ id: string; api_key_last4: string; label?: string | null; enabled: boolean }>;
  status: string;
  last_test_status: string;
  last_test_at: string | null;
  last_test_error: string | null;
  created_at: string;
  updated_at: string;
}

interface ModelBody {
  id: string;
  service_id: string;
  name: string;
  model_type: string;
  model_group?: string;
  display_name?: string;
  model_kinds?: string[];
  embedding_dimension?: number | null;
  embedding_dimensions_supported?: boolean | null;
  context_window?: number | null;
  max_output_tokens?: number | null;
  enabled: boolean;
  capabilities: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface ConnectionResultBody {
  ok: boolean;
  latency_ms: number;
  error_code: string | null;
  message: string;
}

function clearAiPresetEnv(): void {
  for (const key of AI_PRESET_ENV_KEYS) {
    delete process.env[key];
  }
  process.env.AI_FALLBACK_ENABLED = 'false';
  process.env.AI_EMBEDDING_DIMENSION = '2048';
}

function applySharedPresetEnv(overrides: Record<string, string> = {}): void {
  const env: Record<string, string> = {
    AI_PRIMARY_PROVIDER: 'amd',
    AI_PRIMARY_BASE_URL: 'https://amd.example.test/v1',
    AI_PRIMARY_CHAT_MODEL: 'preset-chat-model',
    AI_PRIMARY_API_KEY: 'synthetic_preset_shared_key_1111',
    AI_EMBEDDING_PROVIDER: 'amd',
    AI_EMBEDDING_BASE_URL: 'https://amd.example.test/v1/',
    AI_EMBEDDING_MODEL: 'preset-embedding-model',
    AI_EMBEDDING_API_KEY: 'synthetic_preset_shared_key_1111',
    AI_FALLBACK_ENABLED: 'true',
    AI_FALLBACK_PROVIDER: 'teleai',
    AI_FALLBACK_BASE_URL: 'https://teleai.example.test/v1',
    AI_FALLBACK_CHAT_MODEL: 'preset-fallback-model',
    AI_FALLBACK_API_KEY: 'synthetic_preset_fallback_key_2222',
    ...overrides,
  };
  for (const [key, value] of Object.entries(env)) {
    process.env[key] = value;
  }
  resetServerConfigCacheForTests();
}

function sessionCookiePair(response: Response): string {
  const cookie = response.headers
    .getSetCookie()
    .find((item) => item.startsWith('session=') || item.startsWith('__Secure-session='));
  if (!cookie) {
    throw new Error('Response did not set a session cookie');
  }
  return cookie.split(';')[0] as string;
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    rawBody?: string;
    cookie?: string;
    origin?: string | null;
  } = {},
): Request {
  const headers = new Headers();
  headers.set('x-real-ip', TEST_IP);
  if (options.cookie) {
    headers.set('cookie', options.cookie);
  }
  if (options.origin !== null) {
    headers.set('origin', options.origin ?? ORIGIN);
  }
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new Request(`${ORIGIN}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.rawBody !== undefined
      ? { body: options.rawBody }
      : options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
  });
}

async function flushRedis(): Promise<void> {
  const redis = await getRedis();
  await redis.flushdb();
}

async function login(email: string, options: { firstLogin?: boolean } = {}): Promise<UserSession> {
  await flushRedis();
  sink.clear();
  await ensureRegisteredTestUser(pool, email, options);
  const sendResponse = await sendEmailCodeRoute(
    makeRequest('/api/v1/auth/email-code', {
      method: 'POST',
      body: { email, purpose: 'login' },
      origin: null,
    }),
  );
  expect(sendResponse.status).toBe(204);
  const code = sink.lastCode();
  const verifyResponse = await verifyEmailCodeRoute(
    makeRequest('/api/v1/auth/verify', {
      method: 'POST',
      body: { email, code },
      origin: null,
    }),
  );
  expect(verifyResponse.status).toBe(200);
  const body = (await verifyResponse.json()) as UserSession['user'] & { user: UserSession['user'] };
  return { cookie: sessionCookiePair(verifyResponse), user: body.user };
}

function listServices(cookie?: string): Promise<Response> {
  return listServicesRoute(makeRequest('/api/v1/model-services', { cookie }));
}

function createService(
  cookie: string | undefined,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return createServiceRoute(
    makeRequest('/api/v1/model-services', {
      method: 'POST',
      cookie,
      body,
      origin: options.origin,
    }),
  );
}

function patchService(
  cookie: string | undefined,
  id: string,
  body: unknown,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return patchServiceRoute(
    makeRequest(`/api/v1/model-services/${id}`, {
      method: 'PATCH',
      cookie,
      body,
      origin: options.origin,
    }),
    { params: Promise.resolve({ id }) },
  );
}

function deleteService(cookie: string | undefined, id: string): Promise<Response> {
  return deleteServiceRoute(
    makeRequest(`/api/v1/model-services/${id}`, { method: 'DELETE', cookie }),
    { params: Promise.resolve({ id }) },
  );
}

function testService(cookie: string | undefined, id: string, body: unknown): Promise<Response> {
  return testServiceRoute(
    makeRequest(`/api/v1/model-services/${id}/test`, { method: 'POST', cookie, body }),
    { params: Promise.resolve({ id }) },
  );
}

function listServiceKeys(cookie: string, id: string): Promise<Response> {
  return listServiceKeysRoute(makeRequest(`/api/v1/model-services/${id}/keys`, { cookie }), {
    params: Promise.resolve({ id }),
  });
}

function createServiceKey(cookie: string, id: string, body: unknown): Promise<Response> {
  return createServiceKeyRoute(
    makeRequest(`/api/v1/model-services/${id}/keys`, {
      method: 'POST',
      cookie,
      body,
    }),
    { params: Promise.resolve({ id }) },
  );
}

function patchServiceKey(
  cookie: string,
  id: string,
  keyId: string,
  body: unknown,
): Promise<Response> {
  return patchServiceKeyRoute(
    makeRequest(`/api/v1/model-services/${id}/keys/${keyId}`, {
      method: 'PATCH',
      cookie,
      body,
    }),
    { params: Promise.resolve({ id, keyId }) },
  );
}

function deleteServiceKey(cookie: string, id: string, keyId: string): Promise<Response> {
  return deleteServiceKeyRoute(
    makeRequest(`/api/v1/model-services/${id}/keys/${keyId}`, { method: 'DELETE', cookie }),
    { params: Promise.resolve({ id, keyId }) },
  );
}

function revealServiceKey(
  cookie: string,
  id: string,
  keyId: string,
  options: { origin?: string | null } = {},
): Promise<Response> {
  return revealServiceKeyRoute(
    makeRequest(`/api/v1/model-services/${id}/keys/${keyId}/reveal`, {
      method: 'POST',
      cookie,
      origin: options.origin,
    }),
    { params: Promise.resolve({ id, keyId }) },
  );
}

function checkServiceKey(cookie: string, id: string, keyId: string): Promise<Response> {
  return checkServiceKeyRoute(
    makeRequest(`/api/v1/model-services/${id}/keys/${keyId}/check`, {
      method: 'POST',
      cookie,
    }),
    { params: Promise.resolve({ id, keyId }) },
  );
}

function checkAllServiceKeys(cookie: string, id: string): Promise<Response> {
  return checkAllServiceKeysRoute(
    makeRequest(`/api/v1/model-services/${id}/keys/check-all`, {
      method: 'POST',
      cookie,
    }),
    { params: Promise.resolve({ id }) },
  );
}

function fetchServiceModels(cookie: string, id: string): Promise<Response> {
  return fetchModelsRoute(
    makeRequest(`/api/v1/model-services/${id}/fetch-models`, { method: 'POST', cookie }),
    { params: Promise.resolve({ id }) },
  );
}

function listModels(cookie?: string): Promise<Response> {
  return listModelsRoute(makeRequest('/api/v1/models', { cookie }));
}

function createModel(cookie: string | undefined, body: unknown): Promise<Response> {
  return createModelRoute(makeRequest('/api/v1/models', { method: 'POST', cookie, body }));
}

function patchModel(cookie: string | undefined, id: string, body: unknown): Promise<Response> {
  return patchModelRoute(makeRequest(`/api/v1/models/${id}`, { method: 'PATCH', cookie, body }), {
    params: Promise.resolve({ id }),
  });
}

function deleteModel(cookie: string | undefined, id: string): Promise<Response> {
  return deleteModelRoute(makeRequest(`/api/v1/models/${id}`, { method: 'DELETE', cookie }), {
    params: Promise.resolve({ id }),
  });
}

function createKb(cookie: string, body: unknown): Promise<Response> {
  return createKbRoute(makeRequest('/api/v1/knowledge-bases', { method: 'POST', cookie, body }));
}

function patchKb(cookie: string, id: string, body: unknown): Promise<Response> {
  return patchKbRoute(
    makeRequest(`/api/v1/knowledge-bases/${id}`, { method: 'PATCH', cookie, body }),
    { params: Promise.resolve({ id }) },
  );
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<ErrorBody['error']> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as ErrorBody;
  expect(body.error.code).toBe(code);
  return body.error;
}

async function createServiceOk(
  cookie: string,
  body: Record<string, unknown>,
): Promise<ServiceBody> {
  const response = await createService(cookie, body);
  expect(response.status).toBe(201);
  return (await response.json()) as ServiceBody;
}

async function createModelOk(cookie: string, body: Record<string, unknown>): Promise<ModelBody> {
  const response = await createModel(cookie, body);
  expect(response.status).toBe(201);
  return (await response.json()) as ModelBody;
}

function captureLogs(): { text: () => string; restore: () => void } {
  const chunks: Buffer[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  setLoggerForTests(createLogger({ env: 'test', level: 'info', destination }));
  return {
    text: () => Buffer.concat(chunks).toString('utf8'),
    restore: () => resetLoggerForTests(),
  };
}

interface ProviderRequestRecord {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}

interface LocalProvider {
  origin: string;
  baseUrl: string;
  hits: () => number;
  requests: () => ProviderRequestRecord[];
  close: () => Promise<void>;
}

const providerServers: LocalProvider[] = [];

async function startProvider(): Promise<LocalProvider> {
  let hitCount = 0;
  const expectedKey = 'synthetic-provider-live-key-123456';
  const requests: ProviderRequestRecord[] = [];
  const sendJson = (res: ServerResponse, status: number, payload: unknown) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(payload));
  };
  const writeSse = (
    res: ServerResponse,
    events: Array<string | { event?: string; data: unknown }>,
  ) => {
    res.statusCode = 200;
    res.setHeader('content-type', 'text/event-stream');
    for (const item of events) {
      if (typeof item === 'string') {
        res.write(`data: ${item}\n\n`);
      } else {
        if (item.event) res.write(`event: ${item.event}\n`);
        res.write(`data: ${JSON.stringify(item.data)}\n\n`);
      }
    }
    res.end();
  };
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    hitCount += 1;
    const url = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    let body: Record<string, unknown> = {};
    try {
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    requests.push({ method: req.method, url, headers: req.headers, body });
    const bearerOk = req.headers.authorization === `Bearer ${expectedKey}`;
    const optionalApiKeyOk =
      req.headers['x-api-key'] === undefined || req.headers['x-api-key'] === expectedKey;
    const responsesAuthOk = bearerOk && req.headers['x-api-key'] === expectedKey;
    const anthropicAuthOk =
      req.headers['x-api-key'] === expectedKey &&
      req.headers['anthropic-version'] === '2023-06-01' &&
      req.headers.authorization === undefined;
    const geminiAuthOk =
      req.headers['x-goog-api-key'] === expectedKey && req.headers.authorization === undefined;
    const require = (ok: boolean): boolean => {
      if (ok) return true;
      sendJson(res, 401, { error: { message: 'unauthorized' } });
      return false;
    };

    if (req.method === 'GET' && url === '/v1/models') {
      if (!require(bearerOk && optionalApiKeyOk)) return;
      sendJson(res, 200, { data: [{ id: 'provider-live-chat' }, { id: 'provider-live-embed' }] });
      return;
    }
    if (req.method === 'GET' && url === '/v1/models?limit=1000') {
      if (!require(anthropicAuthOk)) return;
      sendJson(res, 200, { data: [{ id: 'claude-live-chat' }] });
      return;
    }
    if (req.method === 'GET' && url === '/v1beta/models') {
      if (!require(geminiAuthOk)) return;
      sendJson(res, 200, { models: [{ name: 'models/gemini-live-chat' }] });
      return;
    }
    if (req.method === 'POST' && url === '/v1/chat/completions') {
      if (!require(bearerOk && optionalApiKeyOk)) return;
      if (body.stream === true) {
        writeSse(res, [
          { data: { choices: [{ delta: { content: 'OK' } }] } },
          {
            data: {
              choices: [],
              usage: { prompt_tokens: 2, completion_tokens: 1, reasoning_tokens: 0 },
            },
          },
          '[DONE]',
        ]);
        return;
      }
      sendJson(res, 200, { choices: [{ message: { role: 'assistant', content: 'OK' } }] });
      return;
    }
    if (req.method === 'POST' && url === '/v1/responses') {
      if (!require(responsesAuthOk)) return;
      if (body.stream === true) {
        writeSse(res, [
          { data: { type: 'response.output_text.delta', delta: 'OK' } },
          {
            data: {
              type: 'response.completed',
              response: { status: 'completed', usage: { input_tokens: 2, output_tokens: 1 } },
            },
          },
        ]);
        return;
      }
      sendJson(res, 200, {
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }],
        usage: { input_tokens: 2, output_tokens: 1 },
      });
      return;
    }
    if (req.method === 'POST' && url === '/v1/messages') {
      if (!require(anthropicAuthOk)) return;
      if (body.stream === true) {
        writeSse(res, [
          {
            event: 'message_start',
            data: { type: 'message_start', message: { usage: { input_tokens: 2 } } },
          },
          {
            event: 'content_block_delta',
            data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'OK' } },
          },
          {
            event: 'message_delta',
            data: { type: 'message_delta', usage: { output_tokens: 1 } },
          },
          { event: 'message_stop', data: { type: 'message_stop' } },
        ]);
        return;
      }
      sendJson(res, 200, { content: [{ type: 'text', text: 'OK' }] });
      return;
    }
    if (
      req.method === 'POST' &&
      url.startsWith('/v1beta/models/') &&
      url.includes(':generateContent')
    ) {
      if (!require(geminiAuthOk)) return;
      sendJson(res, 200, { candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
      return;
    }
    if (
      req.method === 'POST' &&
      url.startsWith('/v1beta/models/') &&
      url.includes(':streamGenerateContent')
    ) {
      if (!require(geminiAuthOk)) return;
      writeSse(res, [
        {
          data: {
            candidates: [{ content: { parts: [{ text: 'OK' }] } }],
            usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1 },
          },
        },
      ]);
      return;
    }
    if (req.method === 'POST' && url === '/v1/embeddings' && body.dimensions === 2048) {
      if (!require(bearerOk && optionalApiKeyOk)) return;
      sendJson(res, 200, {
        data: [{ embedding: Array.from({ length: 2048 }, (_, index) => index / 2048) }],
      });
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const handle: LocalProvider = {
    origin: `http://127.0.0.1:${address.port}`,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    hits: () => hitCount,
    requests: () => requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
  providerServers.push(handle);
  return handle;
}

/**
 * Minimal OpenAI-compatible provider that only accepts the given keys (401 for
 * any other key) and records every request so multi-key rotation order can be
 * asserted end to end.
 */
async function startMultiKeyProvider(validKeys: string[]): Promise<LocalProvider> {
  let hitCount = 0;
  const requests: ProviderRequestRecord[] = [];
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    hitCount += 1;
    const url = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    let body: Record<string, unknown> = {};
    try {
      const raw = Buffer.concat(chunks).toString('utf8');
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    requests.push({ method: req.method, url, headers: req.headers, body });
    const rawAuth = req.headers.authorization ?? '';
    const bearer = rawAuth.startsWith('Bearer ') ? rawAuth.slice('Bearer '.length) : '';
    if (!validKeys.includes(bearer)) {
      res.statusCode = 401;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
      return;
    }
    if (req.method === 'GET' && url === '/v1/models') {
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'multi-key-chat' }] }));
      return;
    }
    if (req.method === 'POST' && url === '/v1/chat/completions') {
      if (body.stream === true) {
        res.statusCode = 200;
        res.setHeader('content-type', 'text/event-stream');
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'OK' } }] })}\n\n`);
        res.write(
          `data: ${JSON.stringify({
            choices: [],
            usage: { prompt_tokens: 2, completion_tokens: 1, reasoning_tokens: 0 },
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'OK' } }] }));
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const handle: LocalProvider = {
    origin: `http://127.0.0.1:${address.port}`,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    hits: () => hitCount,
    requests: () => requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
  providerServers.push(handle);
  return handle;
}

const PROVIDER_API_KEY = 'synthetic-provider-live-key-123456';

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

  sink = new SmtpSink();
  await sink.start();

  Object.assign(process.env, { NODE_ENV: 'test' });
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.REDIS_URL = parsedRedis.toString();
  process.env.PUBLIC_BASE_URL = ORIGIN;
  process.env.APP_NAME = 'RagBase 模型测试';
  process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789abcdef';
  process.env.APP_ENCRYPTION_KEY = MASTER_KEY;
  process.env.ADMIN_EMAILS = 'admin@example.test';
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
  clearAiPresetEnv();

  resetServerConfigCacheForTests();
  resetAuthForTests();
  await closeRedis();
  await closeDb();
  await runMigrations(testDatabaseUrl);
  pool = new Pool({ connectionString: testDatabaseUrl });
});

afterAll(async () => {
  while (providerServers.length > 0) {
    await providerServers.pop()?.close();
  }
  await pool?.end();
  await sink?.close();
  await closeRedis();
  await closeDb();
  resetAuthForTests();
  resetLoggerForTests();
  resetServerConfigCacheForTests();
});

beforeEach(async () => {
  await resetTestDatabase(pool);
  clearAiPresetEnv();
  resetLoggerForTests();
  resetServerConfigCacheForTests();
  await flushRedis();
  sink.clear();
});

describe('model services, models and reference protection APIs', () => {
  it('requires authentication and origin, validates services and masks keys in responses, DB and logs', async () => {
    const logs = captureLogs();
    try {
      await expectError(await listServices(), 401, 'UNAUTHENTICATED');
      await expectError(
        await createService(undefined, {
          provider_key: 'amd',
          display_name: 'AMD',
          base_url: 'https://amd.example.test/v1',
          api_key: 'synthetic_service_secret_9999',
        }),
        401,
        'UNAUTHENTICATED',
      );

      const user = await login('model-crud@example.test');
      await expectError(
        await createService(
          user.cookie,
          {
            provider_key: 'amd',
            display_name: 'AMD',
            base_url: 'https://amd.example.test/v1',
            api_key: 'synthetic_service_secret_9999',
          },
          { origin: null },
        ),
        403,
        'FORBIDDEN',
      );
      await expectError(
        await createService(user.cookie, {
          provider_key: 'amd',
          display_name: 'AMD',
          base_url: 'ftp://amd.example.test/v1',
          api_key: 'synthetic_service_secret_9999',
        }),
        400,
        'MODEL_CONFIG_INVALID',
      );
      expect(
        (await pool.query('SELECT count(*)::int AS count FROM model_services')).rows[0]?.count,
      ).toBe(0);

      const secret = 'synthetic_service_secret_9999';
      const created = await createServiceOk(user.cookie, {
        provider_key: ' AMD ',
        display_name: ' AMD 官方 ',
        base_url: 'https://amd.example.test/v1/',
        api_key: ` ${secret} `,
      });
      expect(created).toMatchObject({
        provider_key: 'amd',
        display_name: 'AMD 官方',
        endpoints: [
          expect.objectContaining({
            type: 'openai-chat',
            base_url: 'https://amd.example.test/v1',
            is_default_chat: true,
          }),
        ],
        api_key_last4: '9999',
        status: 'active',
        last_test_status: 'untested',
        last_test_at: null,
        last_test_error: null,
      });
      expect(Object.keys(created).sort()).toEqual(
        [
          'api_key_last4',
          'created_at',
          'display_name',
          'id',
          'custom_headers',
          'endpoints',
          'keys',
          'last_test_at',
          'last_test_error',
          'last_test_status',
          'provider_key',
          'request_timeout_seconds',
          'stream_enabled',
          'status',
          'updated_at',
        ].sort(),
      );
      expect(JSON.stringify(created)).not.toContain(secret);
      expect(JSON.stringify(created)).not.toContain('ciphertext');

      const dbRow = await pool.query<{ api_key_ciphertext: string; api_key_last4: string }>(
        'SELECT api_key_ciphertext, api_key_last4 FROM model_services WHERE id = $1',
        [created.id],
      );
      const ciphertext = dbRow.rows[0]?.api_key_ciphertext as string;
      expect(ciphertext).not.toContain(secret);
      expect(decryptApiKey(ciphertext)).toBe(secret);
      expect(dbRow.rows[0]?.api_key_last4).toBe('9999');

      const listResponse = await listServices(user.cookie);
      expect(listResponse.status).toBe(200);
      const listText = await listResponse.text();
      expect(listText).not.toContain(secret);
      expect(listText).not.toContain(ciphertext);

      const auditRows = await pool.query<{ action: string; operation: string; metadata: string }>(
        `SELECT action, metadata_json->>'operation' AS operation, metadata_json::text AS metadata
         FROM audit_logs
         WHERE resource_type = 'model_service' AND resource_id = $1`,
        [created.id],
      );
      expect(auditRows.rows).toHaveLength(1);
      expect(auditRows.rows[0]?.action).toBe('model.api_key_update');
      expect(auditRows.rows[0]?.operation).toBe('create');
      expect(auditRows.rows[0]?.metadata).not.toContain(secret);

      const rotatedSecret = 'synthetic_rotated_secret_4321';
      const patchResponse = await patchService(user.cookie, created.id, {
        display_name: 'AMD 最新',
        api_key: rotatedSecret,
      });
      expect(patchResponse.status).toBe(200);
      const patched = (await patchResponse.json()) as ServiceBody;
      expect(patched.display_name).toBe('AMD 最新');
      expect(patched.api_key_last4).toBe('4321');
      expect(patched.last_test_status).toBe('untested');
      expect(JSON.stringify(patched)).not.toContain(rotatedSecret);
      // 编辑服务商填 Key 只更新主密钥本身，不清空重建密钥列表（id 保持不变）。
      expect(patched.keys).toHaveLength(1);
      expect(patched.keys?.[0]?.id).toBe(created.keys?.[0]?.id);
      const rotatedKeyRow = await pool.query<{
        api_key_ciphertext: string;
        api_key_last4: string;
      }>('SELECT api_key_ciphertext, api_key_last4 FROM model_service_keys WHERE service_id = $1', [
        created.id,
      ]);
      expect(rotatedKeyRow.rows).toHaveLength(1);
      expect(rotatedKeyRow.rows[0]?.api_key_last4).toBe('4321');
      expect(decryptApiKey(rotatedKeyRow.rows[0]?.api_key_ciphertext as string)).toBe(
        rotatedSecret,
      );

      const rotatedRow = await pool.query<{ api_key_ciphertext: string }>(
        'SELECT api_key_ciphertext FROM model_services WHERE id = $1',
        [created.id],
      );
      expect(decryptApiKey(rotatedRow.rows[0]?.api_key_ciphertext as string)).toBe(rotatedSecret);
      const auditAfterRotate = await pool.query<{ operation: string; metadata: string }>(
        `SELECT metadata_json->>'operation' AS operation, metadata_json::text AS metadata
         FROM audit_logs
         WHERE action = 'model.api_key_update' AND resource_id = $1
         ORDER BY created_at ASC`,
        [created.id],
      );
      expect(auditAfterRotate.rows).toHaveLength(2);
      expect(auditAfterRotate.rows[1]?.operation).toBe('rotate');
      expect(auditAfterRotate.rows.map((row) => row.metadata).join(' ')).not.toContain(secret);
      expect(auditAfterRotate.rows.map((row) => row.metadata).join(' ')).not.toContain(
        rotatedSecret,
      );

      const logText = logs.text();
      expect(logText).toContain('model.service_create');
      expect(logText).toContain('model.service_update');
      expect(logText).not.toContain(secret);
      expect(logText).not.toContain(rotatedSecret);
      expect(logText).not.toContain(ciphertext);
    } finally {
      logs.restore();
    }
  });

  it('enforces ownership, uniqueness and soft deletion rules for services', async () => {
    const owner = await login('service-owner@example.test');
    const outsider = await login('service-outsider@example.test');

    const first = await createServiceOk(owner.cookie, {
      provider_key: 'amd',
      display_name: 'AMD One',
      base_url: 'https://amd.example.test/v1',
      api_key: 'synthetic_owner_key_1111',
    });
    await expectError(
      await createService(owner.cookie, {
        provider_key: 'amd',
        display_name: 'AMD Duplicate',
        base_url: 'https://amd.example.test/v1/',
        api_key: 'synthetic_owner_key_2222',
      }),
      409,
      'CONFLICT',
    );
    const second = await createServiceOk(owner.cookie, {
      provider_key: 'amd',
      display_name: 'AMD Two',
      base_url: 'https://amd2.example.test/v1',
      api_key: 'synthetic_owner_key_2222',
    });

    expect(((await (await listServices(outsider.cookie)).json()) as ServiceBody[]).length).toBe(0);
    await expectError(
      await patchService(outsider.cookie, first.id, { display_name: 'Hijack' }),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await deleteService(outsider.cookie, first.id),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await testService(outsider.cookie, first.id, { model_type: 'chat' }),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await createModel(outsider.cookie, {
        service_id: first.id,
        name: 'hijack-model',
        model_type: 'chat',
      }),
      404,
      'MODEL_SERVICE_NOT_FOUND',
    );
    await expectError(
      await patchService(owner.cookie, first.id, { display_name: 'No Origin' }, { origin: null }),
      403,
      'FORBIDDEN',
    );

    const deleteResponse = await deleteService(owner.cookie, second.id);
    expect(deleteResponse.status).toBe(204);
    const listAfterDelete = (await (await listServices(owner.cookie)).json()) as ServiceBody[];
    expect(listAfterDelete.map((item) => item.id)).toEqual([first.id]);
    const deletedRow = await pool.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM model_services WHERE id = $1',
      [second.id],
    );
    expect(deletedRow.rows[0]?.deleted_at).not.toBeNull();
    await expectError(await deleteService(owner.cookie, second.id), 404, 'MODEL_SERVICE_NOT_FOUND');

    const recreated = await createServiceOk(owner.cookie, {
      provider_key: 'amd',
      display_name: 'AMD Recreated',
      base_url: 'https://amd2.example.test/v1',
      api_key: 'synthetic_owner_key_3333',
    });
    expect(recreated.id).not.toBe(second.id);
  });

  it('manages models, validates capabilities and keeps model operations owner-scoped', async () => {
    const owner = await login('model-owner@example.test');
    const outsider = await login('model-outsider@example.test');
    const service = await createServiceOk(owner.cookie, {
      provider_key: 'custom',
      display_name: 'Custom Provider',
      base_url: 'https://custom.example.test/v1',
      api_key: 'synthetic_custom_key_1234',
    });

    await expectError(
      await createModel(owner.cookie, {
        service_id: service.id,
        name: 'bad-config',
        model_type: 'chat',
        capabilities: { nested: { nope: true } },
      }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await createModel(owner.cookie, {
        service_id: service.id,
        name: 'bad-shape',
        model_type: 'chat',
        unexpected: true,
      }),
      400,
      'VALIDATION_FAILED',
    );

    const chat = await createModelOk(owner.cookie, {
      service_id: service.id,
      name: 'chat-model',
      model_type: 'chat',
      capabilities: { streaming: true, thinking: true, note: 'fast', temperature: 0.7 },
    });
    expect(chat.capabilities).toEqual({
      streaming: true,
      thinking: true,
      note: 'fast',
      temperature: 0.7,
    });
    await expectError(
      await createModel(owner.cookie, {
        service_id: service.id,
        name: 'chat-model',
        model_type: 'chat',
      }),
      409,
      'CONFLICT',
    );
    await expectError(
      await createModel(owner.cookie, {
        service_id: service.id,
        name: 'chat-model',
        model_type: 'embedding',
      }),
      409,
      'CONFLICT',
    );
    const embedding = await createModelOk(owner.cookie, {
      service_id: service.id,
      name: 'embedding-model',
      model_type: 'embedding',
      embedding_dimension: 1536,
      embedding_dimensions_supported: false,
    });
    expect(embedding.capabilities).toEqual({});
    expect(embedding.embedding_dimension).toBe(1536);
    expect(embedding.embedding_dimensions_supported).toBe(false);

    const listResponse = await listModels(owner.cookie);
    expect(listResponse.status).toBe(200);
    const models = (await listResponse.json()) as ModelBody[];
    expect(models.map((item) => item.id).sort()).toEqual([chat.id, embedding.id].sort());
    expect(((await (await listModels(outsider.cookie)).json()) as ModelBody[]).length).toBe(0);

    await expectError(
      await patchModel(outsider.cookie, chat.id, { name: 'hijack' }),
      404,
      'MODEL_NOT_FOUND',
    );
    await expectError(await deleteModel(outsider.cookie, chat.id), 404, 'MODEL_NOT_FOUND');
    await expectError(
      await patchModel(owner.cookie, chat.id, { model_type: 'embedding' }),
      400,
      'VALIDATION_FAILED',
    );

    const patchResponse = await patchModel(owner.cookie, chat.id, {
      name: 'chat-model-renamed',
      enabled: false,
      capabilities: { streaming: true },
    });
    expect(patchResponse.status).toBe(200);
    const patched = (await patchResponse.json()) as ModelBody;
    expect(patched).toMatchObject({
      id: chat.id,
      name: 'chat-model-renamed',
      enabled: false,
      capabilities: { streaming: true },
    });

    const kindsPatchResponse = await patchModel(owner.cookie, chat.id, {
      model_kinds: ['embedding'],
    });
    expect(kindsPatchResponse.status).toBe(200);
    const kindsPatched = (await kindsPatchResponse.json()) as ModelBody;
    expect(kindsPatched.model_kinds).toEqual(['embedding']);
    expect(kindsPatched.model_type).toBe('embedding');
    await patchModel(owner.cookie, chat.id, { model_kinds: ['text'] });

    const deleteResponse = await deleteModel(owner.cookie, chat.id);
    expect(deleteResponse.status).toBe(204);
    const afterDelete = (await (await listModels(owner.cookie)).json()) as ModelBody[];
    expect(afterDelete.map((item) => item.id)).toEqual([embedding.id]);
    await expectError(await deleteModel(owner.cookie, chat.id), 404, 'MODEL_NOT_FOUND');
  });

  it('enforces service and model quotas before inserting', async () => {
    const user = await login('model-quota@example.test');
    const insertedServices = await pool.query<{ id: string }>(
      `INSERT INTO model_services
         (user_id, provider_key, display_name, base_url, api_key_ciphertext, api_key_last4)
       SELECT $1, 'quota-' || g, 'Quota ' || g, 'https://quota-' || g || '.example.test/v1',
              'synthetic-cipher', '1234'
       FROM generate_series(1, 20) AS g
       RETURNING id`,
      [user.user.id],
    );
    await expectError(
      await createService(user.cookie, {
        provider_key: 'overflow',
        display_name: 'Overflow',
        base_url: 'https://overflow.example.test/v1',
        api_key: 'synthetic_overflow_key_1234',
      }),
      409,
      'QUOTA_EXCEEDED',
    );
    const serviceCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM model_services WHERE user_id = $1',
      [user.user.id],
    );
    expect(serviceCount.rows[0]?.count).toBe(20);

    const seededServiceId = insertedServices.rows[0]?.id as string;
    await pool.query(
      `INSERT INTO models (user_id, service_id, name, model_type)
       SELECT $1, $2, 'quota-model-' || g, CASE WHEN g % 2 = 0 THEN 'chat' ELSE 'embedding' END
       FROM generate_series(1, 100) AS g`,
      [user.user.id, seededServiceId],
    );
    await expectError(
      await createModel(user.cookie, {
        service_id: seededServiceId,
        name: 'overflow-model',
        model_type: 'chat',
      }),
      409,
      'QUOTA_EXCEEDED',
    );
    const modelCount = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM models WHERE user_id = $1',
      [user.user.id],
    );
    expect(modelCount.rows[0]?.count).toBe(100);
  });

  it('auto-selects models deterministically and blocks disabling or deleting KB-referenced models and services', async () => {
    const user = await login('model-references@example.test');
    const chatService = await createServiceOk(user.cookie, {
      provider_key: 'amd',
      display_name: 'Chat Service',
      base_url: 'https://chat.example.test/v1',
      api_key: 'synthetic_chat_key_1234',
    });
    const embeddingService = await createServiceOk(user.cookie, {
      provider_key: 'amd',
      display_name: 'Embedding Service',
      base_url: 'https://embed.example.test/v1',
      api_key: 'synthetic_embed_key_5678',
    });
    await expect(resolveAutoSelectedModel(user.user.id, 'chat')).rejects.toMatchObject({
      code: 'MODEL_NOT_CONFIGURED',
      status: 503,
    });
    const chatOne = await createModelOk(user.cookie, {
      service_id: chatService.id,
      name: 'chat-one',
      model_type: 'chat',
    });
    const chatTwo = await createModelOk(user.cookie, {
      service_id: chatService.id,
      name: 'chat-two',
      model_type: 'chat',
      capabilities: { streaming: true },
    });
    const embedding = await createModelOk(user.cookie, {
      service_id: embeddingService.id,
      name: 'embed-one',
      model_type: 'embedding',
    });

    await expect(resolveAutoSelectedModel(user.user.id, 'chat')).resolves.toMatchObject({
      model_id: chatOne.id,
      model_name: 'chat-one',
      provider_key: 'amd',
    });
    await expect(resolveAutoSelectedModel(user.user.id, 'embedding')).resolves.toMatchObject({
      model_id: embedding.id,
      model_name: 'embed-one',
    });

    expect((await patchModel(user.cookie, chatOne.id, { enabled: false })).status).toBe(200);
    await expect(resolveAutoSelectedModel(user.user.id, 'chat')).resolves.toMatchObject({
      model_id: chatTwo.id,
      model_name: 'chat-two',
    });

    const kbResponse = await createKb(user.cookie, {
      name: 'Model Reference KB',
      embedding_model_id: embedding.id,
    });
    expect(kbResponse.status).toBe(201);
    const kb = (await kbResponse.json()) as { id: string; embedding_model_id: string };
    expect(kb.embedding_model_id).toBe(embedding.id);
    const patchKbText = await patchKb(user.cookie, kb.id, {
      settings: { dataset_text_model_id: chatTwo.id },
    });
    expect(patchKbText.status).toBe(200);

    const boundDisableModel = await patchModel(user.cookie, chatTwo.id, { enabled: false });
    const boundModelError = await expectError(boundDisableModel, 409, 'MODEL_IN_USE');
    expect(boundModelError.details).toMatchObject({
      knowledge_base_ids: [kb.id],
      knowledge_bases: [{ id: kb.id }],
    });
    await expectError(await deleteModel(user.cookie, chatTwo.id), 409, 'MODEL_IN_USE');
    const renameBound = await patchModel(user.cookie, chatTwo.id, {
      name: 'chat-two-renamed',
      capabilities: { streaming: true, context: 128000 },
    });
    expect(renameBound.status).toBe(200);

    const disableBoundService = await patchService(user.cookie, chatService.id, {
      status: 'disabled',
    });
    const boundServiceError = await expectError(disableBoundService, 409, 'MODEL_IN_USE');
    expect(boundServiceError.details).toMatchObject({
      knowledge_base_ids: [kb.id],
      knowledge_bases: [{ id: kb.id }],
    });
    await expectError(await deleteService(user.cookie, chatService.id), 409, 'MODEL_IN_USE');

    const disableEmbedding = await patchModel(user.cookie, embedding.id, { enabled: false });
    const embeddingModelError = await expectError(disableEmbedding, 409, 'MODEL_IN_USE');
    expect(embeddingModelError.details).toMatchObject({ knowledge_base_ids: [kb.id] });
    await expectError(await deleteModel(user.cookie, embedding.id), 409, 'MODEL_IN_USE');
    const disableEmbeddingService = await patchService(user.cookie, embeddingService.id, {
      status: 'disabled',
    });
    const embeddingServiceError = await expectError(disableEmbeddingService, 409, 'MODEL_IN_USE');
    expect(embeddingServiceError.details).toMatchObject({ knowledge_base_ids: [kb.id] });
    await expectError(await deleteService(user.cookie, embeddingService.id), 409, 'MODEL_IN_USE');

    const modelRefs = await getModelReferencesRoute(
      makeRequest(`/api/v1/models/${embedding.id}/references`, { cookie: user.cookie }),
      { params: Promise.resolve({ id: embedding.id }) },
    );
    expect(modelRefs.status).toBe(200);
    const modelRefsBody = (await modelRefs.json()) as Record<string, unknown>;
    expect(modelRefsBody).toEqual({
      knowledge_bases: [{ id: kb.id, name: 'Model Reference KB' }],
      retrieval_settings: { rerank_model: false, extension_model: false },
    });
    expect(modelRefsBody).not.toHaveProperty('binding_keys');
    const serviceRefs = await getModelServiceReferencesRoute(
      makeRequest(`/api/v1/model-services/${embeddingService.id}/references`, {
        cookie: user.cookie,
      }),
      { params: Promise.resolve({ id: embeddingService.id }) },
    );
    expect(serviceRefs.status).toBe(200);
    expect(await serviceRefs.json()).toEqual({
      knowledge_bases: [{ id: kb.id, name: 'Model Reference KB' }],
      retrieval_settings: { rerank_model: false, extension_model: false },
    });

    expect((await patchKb(user.cookie, kb.id, { settings: {} })).status).toBe(200);
    expect((await deleteModel(user.cookie, chatTwo.id)).status).toBe(204);
    expect((await deleteService(user.cookie, chatService.id)).status).toBe(204);

    await expectError(
      await patchKb(user.cookie, kb.id, { embedding_model_id: null }),
      400,
      'VALIDATION_FAILED',
    );
    const embeddingTwo = await createModelOk(user.cookie, {
      service_id: embeddingService.id,
      name: 'embed-two',
      model_type: 'embedding',
    });
    expect(
      (await patchKb(user.cookie, kb.id, { embedding_model_id: embeddingTwo.id })).status,
    ).toBe(200);
    expect((await deleteModel(user.cookie, embedding.id)).status).toBe(204);
    await expectError(
      await patchModel(user.cookie, embeddingTwo.id, { enabled: false }),
      409,
      'MODEL_IN_USE',
    );
    await expectError(await deleteService(user.cookie, embeddingService.id), 409, 'MODEL_IN_USE');
  });

  it('creates rerank models and resolves the first enabled rerank model in service order', async () => {
    const user = await login('model-rerank@example.test');
    await expect(resolveRerankModel(user.user.id, null)).resolves.toBeNull();
    const firstService = await createServiceOk(user.cookie, {
      provider_key: 'amd',
      display_name: 'Rerank Service One',
      base_url: 'https://rerank1.example.test/v1',
      api_key: 'synthetic_rerank_key_1111',
    });
    const secondService = await createServiceOk(user.cookie, {
      provider_key: 'amd',
      display_name: 'Rerank Service Two',
      base_url: 'https://rerank2.example.test/v1',
      api_key: 'synthetic_rerank_key_2222',
    });
    const first = await createModelOk(user.cookie, {
      service_id: firstService.id,
      name: 'bge-reranker',
      model_type: 'rerank',
    });
    expect(first).toMatchObject({ model_type: 'rerank', model_kinds: ['rerank'] });
    await expect(resolveRerankModel(user.user.id, null)).resolves.toMatchObject({
      model_id: first.id,
      model_type: 'rerank',
    });
    const second = await createModelOk(user.cookie, {
      service_id: secondService.id,
      name: 'jina-reranker',
      model_type: 'rerank',
    });
    await expect(resolveRerankModel(user.user.id, second.id)).resolves.toMatchObject({
      model_id: second.id,
      model_name: 'jina-reranker',
    });
    expect((await patchModel(user.cookie, first.id, { enabled: false })).status).toBe(200);
    await expect(resolveRerankModel(user.user.id, null)).resolves.toMatchObject({
      model_id: second.id,
    });
    expect((await patchModel(user.cookie, second.id, { enabled: false })).status).toBe(200);
    await expect(resolveRerankModel(user.user.id, null)).resolves.toBeNull();
  });

  it('runs connection tests against a real local provider server and persists sanitized results', async () => {
    const provider = await startProvider();
    const user = await login('model-test@example.test');
    const outsider = await login('model-test-outsider@example.test');
    const logs = captureLogs();
    try {
      const service = await createServiceOk(user.cookie, {
        provider_key: 'amd',
        display_name: 'Local Provider',
        base_url: provider.baseUrl,
        api_key: PROVIDER_API_KEY,
      });
      const chat = await createModelOk(user.cookie, {
        service_id: service.id,
        name: 'local-chat',
        model_type: 'chat',
      });
      const embedding = await createModelOk(user.cookie, {
        service_id: service.id,
        name: 'local-embedding',
        model_type: 'embedding',
      });

      const chatTestResponse = await testService(user.cookie, service.id, {
        model_type: 'chat',
      });
      expect(chatTestResponse.status).toBe(200);
      const chatTest = (await chatTestResponse.json()) as ConnectionResultBody;
      expect(chatTest).toMatchObject({ ok: true, error_code: null, message: '连接成功' });
      expect(JSON.stringify(chatTest)).not.toContain(PROVIDER_API_KEY);
      const chatTestHits = provider.hits();
      expect(chatTestHits).toBeGreaterThanOrEqual(1);

      const testRows = await pool.query<{
        last_test_status: string;
        last_test_at: Date | null;
        last_test_error: string | null;
      }>(
        'SELECT last_test_status, last_test_at, last_test_error FROM model_services WHERE id = $1',
        [service.id],
      );
      expect(testRows.rows[0]?.last_test_status).toBe('ok');
      expect(testRows.rows[0]?.last_test_at).not.toBeNull();
      expect(testRows.rows[0]?.last_test_error).toBeNull();

      const embeddingTestResponse = await testService(user.cookie, service.id, {
        model_id: embedding.id,
      });
      expect(embeddingTestResponse.status).toBe(200);
      expect((await embeddingTestResponse.json()) as ConnectionResultBody).toMatchObject({
        ok: true,
        error_code: null,
      });
      expect(provider.hits()).toBeGreaterThan(chatTestHits);

      const hitsBeforeMismatch = provider.hits();
      await expectError(
        await testService(user.cookie, service.id, {
          model_id: chat.id,
          model_type: 'embedding',
        }),
        400,
        'MODEL_CONFIG_INVALID',
      );
      expect(provider.hits()).toBe(hitsBeforeMismatch);
      await expectError(
        await testService(user.cookie, service.id, { model_id: randomUUID() }),
        404,
        'MODEL_NOT_FOUND',
      );
      await expectError(
        await testService(outsider.cookie, service.id, { model_type: 'chat' }),
        404,
        'MODEL_SERVICE_NOT_FOUND',
      );

      const wrongKeyService = await createServiceOk(user.cookie, {
        provider_key: 'custom',
        display_name: 'Wrong Key Provider',
        base_url: provider.baseUrl,
        api_key: 'synthetic_wrong_provider_key_0000',
      });
      await createModelOk(user.cookie, {
        service_id: wrongKeyService.id,
        name: 'local-chat-fail',
        model_type: 'chat',
      });
      const failureResponse = await testService(user.cookie, wrongKeyService.id, {
        model_type: 'chat',
      });
      expect(failureResponse.status).toBe(200);
      const failure = (await failureResponse.json()) as ConnectionResultBody;
      expect(failure.ok).toBe(false);
      expect(failure.error_code).toBe('MODEL_CONFIG_INVALID');
      expect(failure.message).not.toContain('synthetic_wrong_provider_key_0000');
      expect(JSON.stringify(failure)).not.toContain(PROVIDER_API_KEY);
      const failedRow = await pool.query<{
        last_test_status: string;
        last_test_error: string | null;
      }>('SELECT last_test_status, last_test_error FROM model_services WHERE id = $1', [
        wrongKeyService.id,
      ]);
      expect(failedRow.rows[0]?.last_test_status).toBe('failed');
      expect(failedRow.rows[0]?.last_test_error).not.toContain('synthetic_wrong_provider_key_0000');

      await pool.query('UPDATE model_services SET api_key_ciphertext = $2 WHERE id = $1', [
        wrongKeyService.id,
        'v1.invalid.invalid.invalid',
      ]);
      // 运行时按启用密钥行解密，损坏的密文需要同时覆盖缓存列与密钥行。
      await pool.query(
        'UPDATE model_service_keys SET api_key_ciphertext = $2 WHERE service_id = $1',
        [wrongKeyService.id, 'v1.invalid.invalid.invalid'],
      );
      const corruptResponse = await testService(user.cookie, wrongKeyService.id, {
        model_type: 'chat',
      });
      expect(corruptResponse.status).toBe(200);
      expect((await corruptResponse.json()) as ConnectionResultBody).toMatchObject({
        ok: false,
        error_code: 'ENCRYPTION_FAILED',
      });

      const rotated = await patchService(user.cookie, service.id, {
        api_key: 'synthetic_rotated_provider_key_5555',
      });
      expect(rotated.status).toBe(200);
      const resetRow = await pool.query<{
        last_test_status: string;
        last_test_at: Date | null;
        last_test_error: string | null;
      }>(
        'SELECT last_test_status, last_test_at, last_test_error FROM model_services WHERE id = $1',
        [service.id],
      );
      expect(resetRow.rows[0]).toEqual({
        last_test_status: 'untested',
        last_test_at: null,
        last_test_error: null,
      });

      const disabledService = await createServiceOk(user.cookie, {
        provider_key: 'local-disabled',
        display_name: 'Disabled Model Provider',
        base_url: provider.baseUrl,
        api_key: PROVIDER_API_KEY,
      });
      const disabledModel = await createModelOk(user.cookie, {
        service_id: disabledService.id,
        name: 'disabled-chat',
        model_type: 'chat',
      });
      expect((await patchModel(user.cookie, disabledModel.id, { enabled: false })).status).toBe(
        200,
      );
      await expectError(
        await testService(user.cookie, disabledService.id, { model_type: 'chat' }),
        404,
        'MODEL_NOT_FOUND',
      );
      const explicitDisabled = await testService(user.cookie, disabledService.id, {
        model_id: disabledModel.id,
      });
      expect(explicitDisabled.status).toBe(200);
      expect((await explicitDisabled.json()) as ConnectionResultBody).toMatchObject({ ok: true });

      const logText = logs.text();
      expect(logText).toContain('model.connection_test');
      expect(logText).not.toContain(PROVIDER_API_KEY);
      expect(logText).not.toContain('synthetic_wrong_provider_key_0000');
      expect(logText).not.toContain('synthetic_rotated_provider_key_5555');
      expect(logText).not.toContain('local-chat');
    } finally {
      logs.restore();
    }
  });

  it('never auto-provisions shared presets on first login', async () => {
    applySharedPresetEnv();
    const firstUser = await login('preset-first@example.test', { firstLogin: true });

    const servicesResponse = await listServices(firstUser.cookie);
    expect(servicesResponse.status).toBe(200);
    const servicesText = await servicesResponse.text();
    expect(JSON.parse(servicesText) as ServiceBody[]).toEqual([]);
    expect(servicesText).not.toContain('synthetic_preset_shared_key_1111');
    expect((await (await listModels(firstUser.cookie)).json()) as ModelBody[]).toEqual([]);

    const created = await createServiceOk(firstUser.cookie, {
      provider_key: 'manual',
      display_name: 'Manual Service',
      base_url: 'https://manual.example.test/v1',
      api_key: 'synthetic_manual_key_3333',
    });
    expect((await (await listServices(firstUser.cookie)).json()) as ServiceBody[]).toHaveLength(1);
    expect((await deleteService(firstUser.cookie, created.id)).status).toBe(204);

    const secondLogin = await login('preset-first@example.test');
    expect((await (await listServices(secondLogin.cookie)).json()) as ServiceBody[]).toEqual([]);
    const counts = await pool.query<{ services: number; models: number }>(
      `SELECT
         (SELECT count(*)::int FROM model_services
          WHERE user_id = $1 AND deleted_at IS NULL) AS services,
         (SELECT count(*)::int FROM models
          WHERE user_id = $1 AND deleted_at IS NULL) AS models`,
      [firstUser.user.id],
    );
    expect(counts.rows[0]).toEqual({ services: 0, models: 0 });
  });

  it('ignores incomplete or disabled preset configuration at login', async () => {
    applySharedPresetEnv({ AI_FALLBACK_ENABLED: 'false' });
    const noFallbackUser = await login('preset-no-fallback@example.test', { firstLogin: true });
    expect((await (await listServices(noFallbackUser.cookie)).json()) as ServiceBody[]).toEqual([]);

    clearAiPresetEnv();
    process.env.AI_PRIMARY_PROVIDER = 'amd';
    process.env.AI_PRIMARY_BASE_URL = 'https://amd.example.test/v1';
    process.env.AI_PRIMARY_CHAT_MODEL = 'partial-chat';
    resetServerConfigCacheForTests();
    const partialUser = await login('preset-partial@example.test', { firstLogin: true });
    expect((await (await listServices(partialUser.cookie)).json()) as ServiceBody[]).toEqual([]);
  });

  it('does not create preset services when a registered user completes auto-login', async () => {
    applySharedPresetEnv();
    try {
      const email = 'preset-register@example.test';
      const userId = await ensureRegisteredTestUser(pool, email);
      await finalizeLoginUser({ userId, email, ipHash: null, method: 'register' });

      const services = await pool.query<{ provider_key: string }>(
        `SELECT provider_key FROM model_services WHERE user_id = $1 AND deleted_at IS NULL`,
        [userId],
      );
      expect(services.rows).toEqual([]);
    } finally {
      clearAiPresetEnv();
      resetServerConfigCacheForTests();
    }
  });

  it('manages multi-endpoint CRUD and routes fetch/test calls by selected endpoint', async () => {
    const provider = await startProvider();
    const user = await login('model-endpoints@example.test', { firstLogin: true });
    const created = await createServiceOk(user.cookie, {
      provider_key: 'multi',
      display_name: 'Multi Endpoint Provider',
      api_key: PROVIDER_API_KEY,
      endpoints: [
        { type: 'openai-chat', base_url: `${provider.baseUrl}/`, is_default_chat: true },
        { type: 'anthropic', base_url: provider.origin },
      ],
    });
    expect(created.endpoints).toHaveLength(2);
    expect(created.endpoints[0]).toMatchObject({
      type: 'openai-chat',
      base_url: provider.baseUrl,
      is_default_chat: true,
    });
    expect(created.endpoints[1]).toMatchObject({
      type: 'anthropic',
      base_url: provider.origin,
      is_default_chat: false,
    });
    const [openaiEndpoint, anthropicEndpoint] = created.endpoints;
    expect(openaiEndpoint?.id).toBeTruthy();
    expect(anthropicEndpoint?.id).toBeTruthy();

    const chat = await createModelOk(user.cookie, {
      service_id: created.id,
      name: 'multi-chat',
      model_type: 'chat',
    });
    const embedding = await createModelOk(user.cookie, {
      service_id: created.id,
      name: 'multi-embedding',
      model_type: 'embedding',
    });

    // 默认对话端点为 openai-chat：对话测试与拉取模型走它。
    const chatOkResponse = await testService(user.cookie, created.id, { model_id: chat.id });
    expect(chatOkResponse.status).toBe(200);
    expect((await chatOkResponse.json()) as ConnectionResultBody).toMatchObject({
      ok: true,
      error_code: null,
    });
    const fetchOk = await fetchServiceModels(user.cookie, created.id);
    expect(fetchOk.status).toBe(200);
    expect(((await fetchOk.json()) as { fetched_count: number }).fetched_count).toBe(2);

    // 全量替换端点：把 anthropic 设为默认对话端点（携带现有 id 原地更新，不新增行）。
    const switchedResponse = await patchService(user.cookie, created.id, {
      endpoints: [
        {
          id: openaiEndpoint?.id,
          type: 'openai-chat',
          base_url: provider.baseUrl,
          is_default_chat: false,
        },
        {
          id: anthropicEndpoint?.id,
          type: 'anthropic',
          base_url: `${provider.origin}/v1`,
          is_default_chat: true,
        },
      ],
    });
    expect(switchedResponse.status).toBe(200);
    const switched = (await switchedResponse.json()) as ServiceBody;
    expect(switched.endpoints).toHaveLength(2);
    expect(switched.endpoints.find((item) => item.type === 'anthropic')).toMatchObject({
      id: anthropicEndpoint?.id,
      base_url: `${provider.origin}/v1`,
      is_default_chat: true,
    });
    expect(switched.endpoints.find((item) => item.type === 'openai-chat')).toMatchObject({
      id: openaiEndpoint?.id,
      is_default_chat: false,
    });
    const rowsAfterSwitch = await pool.query<{
      type: string;
      base_url: string;
      is_default_chat: boolean;
    }>(
      'SELECT type, base_url, is_default_chat FROM model_service_endpoints WHERE service_id = $1 ORDER BY created_at, id',
      [created.id],
    );
    expect(rowsAfterSwitch.rows).toHaveLength(2);

    // 对话测试按默认对话端点路由到 Anthropic Messages：真实 POST /v1/messages（x-api-key 鉴权）。
    const hitsBeforeAnthropic = provider.hits();
    const anthropicTestResponse = await testService(user.cookie, created.id, {
      model_id: chat.id,
    });
    expect(anthropicTestResponse.status).toBe(200);
    const anthropicTest = (await anthropicTestResponse.json()) as ConnectionResultBody;
    expect(anthropicTest).toMatchObject({ ok: true, error_code: null });
    expect(provider.hits()).toBeGreaterThan(hitsBeforeAnthropic);
    const anthropicProbeRequest = provider.requests().at(-1);
    expect(anthropicProbeRequest?.url).toBe('/v1/messages');
    expect(anthropicProbeRequest?.headers['x-api-key']).toBe(PROVIDER_API_KEY);
    expect(anthropicProbeRequest?.headers['anthropic-version']).toBe('2023-06-01');
    expect(anthropicProbeRequest?.headers.authorization).toBeUndefined();
    expect(anthropicProbeRequest?.body).toMatchObject({
      model: 'multi-chat',
      max_tokens: 16,
      stream: false,
    });

    // 对话调用（网关流式路径）同样走 Anthropic 端点并解析 SSE。
    const resolvedAnthropic = await resolveModelById(user.user.id, chat.id, 'chat');
    expect(resolvedAnthropic.endpoint_type).toBe('anthropic');
    expect(
      await completeTextWithModel(user.user.id, resolvedAnthropic, [
        { role: 'user', content: 'hi' },
      ]),
    ).toBe('OK');
    expect(provider.requests().at(-1)?.url).toBe('/v1/messages');
    expect(provider.requests().at(-1)?.body.stream).toBe(true);

    // 嵌入模型仍走 OpenAI Chat 端点（不受默认对话端点切换影响）。
    const embeddingTestResponse = await testService(user.cookie, created.id, {
      model_id: embedding.id,
    });
    expect(embeddingTestResponse.status).toBe(200);
    expect((await embeddingTestResponse.json()) as ConnectionResultBody).toMatchObject({
      ok: true,
      error_code: null,
    });
    expect(provider.requests().at(-1)?.url).toBe('/v1/embeddings');
    // 拉取模型按默认对话端点（Anthropic）走 GET /v1/models?limit=1000。
    const fetchAnthropic = await fetchServiceModels(user.cookie, created.id);
    expect(fetchAnthropic.status).toBe(200);
    expect(((await fetchAnthropic.json()) as { fetched_count: number }).fetched_count).toBe(1);
    expect(provider.requests().at(-1)?.url).toBe('/v1/models?limit=1000');

    // 非法输入：未知端点 id、重复类型、多默认、空列表与 base_url+endpoints 同时出现都拒绝。
    await expectError(
      await patchService(user.cookie, created.id, {
        endpoints: [{ id: randomUUID(), type: 'openai-chat', base_url: provider.baseUrl }],
      }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await patchService(user.cookie, created.id, {
        endpoints: [
          { type: 'openai-chat', base_url: provider.baseUrl },
          { type: 'openai-chat', base_url: 'https://other.example.test/v1' },
        ],
      }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await patchService(user.cookie, created.id, {
        endpoints: [
          { type: 'openai-chat', base_url: provider.baseUrl, is_default_chat: true },
          { type: 'anthropic', base_url: 'https://anthropic.example.test', is_default_chat: true },
        ],
      }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await patchService(user.cookie, created.id, { endpoints: [] }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    await expectError(
      await patchService(user.cookie, created.id, {
        base_url: provider.baseUrl,
        endpoints: [{ type: 'openai-chat', base_url: provider.baseUrl }],
      }),
      400,
      'MODEL_CONFIG_INVALID',
    );

    // 删除端点：仅保留 anthropic 时，嵌入测试缺少 OpenAI Chat 端点；拉取模型仍可走 Anthropic 协议。
    const deleteEndpointResponse = await patchService(user.cookie, created.id, {
      endpoints: [
        {
          id: anthropicEndpoint?.id,
          type: 'anthropic',
          base_url: `${provider.origin}/v1`,
          is_default_chat: true,
        },
      ],
    });
    expect(deleteEndpointResponse.status).toBe(200);
    const singleEndpoint = (await deleteEndpointResponse.json()) as ServiceBody;
    expect(singleEndpoint.endpoints.map((item) => item.type)).toEqual(['anthropic']);
    const rowsAfterDelete = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM model_service_endpoints WHERE service_id = $1',
      [created.id],
    );
    expect(rowsAfterDelete.rows[0]?.count).toBe(1);

    const hitsBeforeMissingOpenAi = provider.hits();
    const embedMissingResponse = await testService(user.cookie, created.id, {
      model_id: embedding.id,
    });
    expect(embedMissingResponse.status).toBe(200);
    const embedMissing = (await embedMissingResponse.json()) as ConnectionResultBody;
    expect(embedMissing).toMatchObject({ ok: false, error_code: 'MODEL_CONFIG_INVALID' });
    expect(embedMissing.message).toContain('尚未配置 OpenAI Chat 端点');
    expect(provider.hits()).toBe(hitsBeforeMissingOpenAi);
    const fetchAnthropicOnly = await fetchServiceModels(user.cookie, created.id);
    expect(fetchAnthropicOnly.status).toBe(200);
    expect(provider.requests().at(-1)?.url).toBe('/v1/models?limit=1000');

    // 旧客户端 PATCH base_url：等价于更新当前默认对话端点地址。
    const legacyPatch = await patchService(user.cookie, created.id, {
      base_url: provider.baseUrl,
    });
    expect(legacyPatch.status).toBe(200);
    const afterLegacy = (await legacyPatch.json()) as ServiceBody;
    expect(afterLegacy.endpoints).toHaveLength(1);
    expect(afterLegacy.endpoints[0]).toMatchObject({
      id: anthropicEndpoint?.id,
      type: 'anthropic',
      base_url: provider.baseUrl,
      is_default_chat: true,
    });

    // 新增端点（不带 id）与旧 base_url 镜像保持同步。
    const addResponse = await patchService(user.cookie, created.id, {
      endpoints: [
        {
          id: anthropicEndpoint?.id,
          type: 'anthropic',
          base_url: provider.baseUrl,
          is_default_chat: false,
        },
        { type: 'openai-chat', base_url: provider.baseUrl, is_default_chat: true },
        { type: 'gemini', base_url: 'https://gemini.example.test' },
      ],
    });
    expect(addResponse.status).toBe(200);
    const added = (await addResponse.json()) as ServiceBody;
    expect(added.endpoints.map((item) => item.type).sort()).toEqual([
      'anthropic',
      'gemini',
      'openai-chat',
    ]);
    expect(added.endpoints.find((item) => item.type === 'openai-chat')).toMatchObject({
      base_url: provider.baseUrl,
      is_default_chat: true,
    });
    expect(added.endpoints.find((item) => item.type === 'anthropic')).toMatchObject({
      id: anthropicEndpoint?.id,
      base_url: provider.baseUrl,
      is_default_chat: false,
    });
    const mirror = await pool.query<{ base_url: string }>(
      'SELECT base_url FROM model_services WHERE id = $1',
      [created.id],
    );
    expect(mirror.rows[0]?.base_url).toBe(provider.baseUrl);
  });

  it('routes OpenAI Responses and Gemini endpoints through real probe, list and gateway calls', async () => {
    const provider = await startProvider();
    const user = await login('model-protocols@example.test', { firstLogin: true });
    const created = await createServiceOk(user.cookie, {
      provider_key: 'multi-protocol',
      display_name: 'Multi Protocol Provider',
      api_key: PROVIDER_API_KEY,
      endpoints: [
        {
          type: 'openai-responses',
          base_url: `${provider.origin}/v1`,
          is_default_chat: true,
        },
        { type: 'gemini', base_url: `${provider.origin}/v1beta` },
      ],
    });
    const responsesEndpoint = created.endpoints.find((item) => item.type === 'openai-responses');
    const geminiEndpoint = created.endpoints.find((item) => item.type === 'gemini');
    expect(responsesEndpoint).toMatchObject({
      base_url: `${provider.origin}/v1`,
      is_default_chat: true,
    });
    expect(geminiEndpoint).toMatchObject({
      base_url: `${provider.origin}/v1beta`,
      is_default_chat: false,
    });
    const chat = await createModelOk(user.cookie, {
      service_id: created.id,
      name: 'proto-chat',
      model_type: 'chat',
    });

    // 默认对话端点 = openai-responses：检测 POST /v1/responses，拉取 GET /v1/models。
    const responsesTestResponse = await testService(user.cookie, created.id, {
      model_id: chat.id,
    });
    expect(responsesTestResponse.status).toBe(200);
    expect((await responsesTestResponse.json()) as ConnectionResultBody).toMatchObject({
      ok: true,
      error_code: null,
    });
    const responsesProbe = provider.requests().at(-1);
    expect(responsesProbe?.url).toBe('/v1/responses');
    expect(responsesProbe?.headers.authorization).toBe(`Bearer ${PROVIDER_API_KEY}`);
    expect(responsesProbe?.headers['x-api-key']).toBe(PROVIDER_API_KEY);
    expect(responsesProbe?.body).toMatchObject({ model: 'proto-chat', max_output_tokens: 16 });
    expect(responsesProbe?.body).not.toHaveProperty('messages');

    const responsesFetch = await fetchServiceModels(user.cookie, created.id);
    expect(responsesFetch.status).toBe(200);
    expect(((await responsesFetch.json()) as { fetched_count: number }).fetched_count).toBe(2);
    expect(provider.requests().at(-1)?.url).toBe('/v1/models');

    const resolvedResponses = await resolveModelById(user.user.id, chat.id, 'chat');
    expect(resolvedResponses.endpoint_type).toBe('openai-responses');
    expect(
      await completeTextWithModel(user.user.id, resolvedResponses, [
        { role: 'user', content: 'hi' },
      ]),
    ).toBe('OK');
    expect(provider.requests().at(-1)?.url).toBe('/v1/responses');
    expect(provider.requests().at(-1)?.body.stream).toBe(true);

    // 切换默认对话端点为 gemini：检测与拉取均走 Gemini 原生协议。
    const switchedResponse = await patchService(user.cookie, created.id, {
      endpoints: [
        {
          id: responsesEndpoint?.id,
          type: 'openai-responses',
          base_url: `${provider.origin}/v1`,
          is_default_chat: false,
        },
        {
          id: geminiEndpoint?.id,
          type: 'gemini',
          base_url: `${provider.origin}/v1beta`,
          is_default_chat: true,
        },
      ],
    });
    expect(switchedResponse.status).toBe(200);

    const geminiTestResponse = await testService(user.cookie, created.id, {
      model_id: chat.id,
    });
    expect(geminiTestResponse.status).toBe(200);
    expect((await geminiTestResponse.json()) as ConnectionResultBody).toMatchObject({
      ok: true,
      error_code: null,
    });
    const geminiProbe = provider.requests().at(-1);
    expect(geminiProbe?.url).toBe('/v1beta/models/proto-chat:generateContent');
    expect(geminiProbe?.headers['x-goog-api-key']).toBe(PROVIDER_API_KEY);
    expect(geminiProbe?.headers.authorization).toBeUndefined();
    expect(geminiProbe?.body).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
      generationConfig: { maxOutputTokens: 16 },
    });

    const geminiFetch = await fetchServiceModels(user.cookie, created.id);
    expect(geminiFetch.status).toBe(200);
    expect(((await geminiFetch.json()) as { fetched_count: number }).fetched_count).toBe(1);
    expect(provider.requests().at(-1)?.url).toBe('/v1beta/models');

    const resolvedGemini = await resolveModelById(user.user.id, chat.id, 'chat');
    expect(resolvedGemini.endpoint_type).toBe('gemini');
    expect(
      await completeTextWithModel(user.user.id, resolvedGemini, [{ role: 'user', content: 'hi' }]),
    ).toBe('OK');
    expect(provider.requests().at(-1)?.url).toBe(
      '/v1beta/models/proto-chat:streamGenerateContent?alt=sse',
    );
    expect(provider.requests().at(-1)?.headers['x-goog-api-key']).toBe(PROVIDER_API_KEY);
  });

  it('manages service keys, api options and fetched model lists through real endpoints', async () => {
    const provider = await startProvider();
    const user = await login('model-cherry-options@example.test', { firstLogin: true });
    const created = await createServiceOk(user.cookie, {
      provider_key: 'live',
      display_name: 'Live Provider',
      endpoints: [{ type: 'openai-chat', base_url: provider.baseUrl, is_default_chat: true }],
      request_timeout_seconds: 45,
      stream_enabled: false,
      custom_headers: { 'X-Trace': 'ragbase' },
    });
    expect(created).toMatchObject({
      endpoints: [
        expect.objectContaining({
          type: 'openai-chat',
          base_url: provider.baseUrl,
          is_default_chat: true,
        }),
      ],
      request_timeout_seconds: 45,
      stream_enabled: false,
      custom_headers: { 'X-Trace': 'ragbase' },
      api_key_last4: '',
      keys: [],
    });
    // 未配置密钥时无法拉取模型，返回明确配置错误
    await expectError(
      await fetchServiceModels(user.cookie, created.id),
      400,
      'MODEL_CONFIG_INVALID',
    );

    const patched = await patchService(user.cookie, created.id, {
      request_timeout_seconds: 30,
      stream_enabled: true,
      custom_headers: { 'X-Trace': 'next' },
    });
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()) as ServiceBody;
    expect(patchedBody).toMatchObject({
      request_timeout_seconds: 30,
      stream_enabled: true,
      custom_headers: { 'X-Trace': 'next' },
    });

    const firstKey = await createServiceKey(user.cookie, created.id, { api_key: PROVIDER_API_KEY });
    expect(firstKey.status).toBe(201);
    const withFirst = (await firstKey.json()) as ServiceBody;
    expect(withFirst.api_key_last4).toBe('3456');
    expect(withFirst.keys).toHaveLength(1);
    expect(withFirst.keys?.[0]?.enabled).toBe(true);
    const firstKeyId = withFirst.keys?.[0]?.id ?? '';
    const maskedKeys = await listServiceKeys(user.cookie, created.id);
    const maskedKeysText = await maskedKeys.text();
    expect(maskedKeysText).toContain('3456');
    expect(maskedKeysText).not.toContain(PROVIDER_API_KEY);

    const secondKey = await createServiceKey(user.cookie, created.id, {
      api_key: 'synthetic-second-key-9999',
    });
    expect(secondKey.status).toBe(201);
    const withSecond = (await secondKey.json()) as ServiceBody;
    expect(withSecond.keys).toHaveLength(2);
    expect(withSecond.api_key_last4).toBe('3456');
    const secondKeyId = withSecond.keys?.find((key) => key.id !== firstKeyId)?.id ?? '';

    // 停用主密钥后主密钥切换到下一个启用密钥
    const disabledFirst = await patchServiceKey(user.cookie, created.id, firstKeyId, {
      enabled: false,
    });
    expect(disabledFirst.status).toBe(200);
    const afterDisable = (await disabledFirst.json()) as ServiceBody;
    expect(afterDisable.api_key_last4).toBe('9999');
    // 最后一个启用密钥不允许停用/删除，提示语与前端禁用开关 title / 原型 toast 保持一致
    const lastKeyDisableError = await expectError(
      await patchServiceKey(user.cookie, created.id, secondKeyId, { enabled: false }),
      400,
      'MODEL_CONFIG_INVALID',
    );
    expect(lastKeyDisableError.message).toContain('至少保留一把启用的密钥');
    const lastKeyDeleteError = await expectError(
      await deleteServiceKey(user.cookie, created.id, secondKeyId),
      400,
      'MODEL_CONFIG_INVALID',
    );
    expect(lastKeyDeleteError.message).toContain('至少保留一把启用的密钥');
    // 重新启用第一把，删除第二把后主密钥回到第一把
    expect(
      (await patchServiceKey(user.cookie, created.id, firstKeyId, { enabled: true })).status,
    ).toBe(200);
    const deletedSecond = await deleteServiceKey(user.cookie, created.id, secondKeyId);
    expect(deletedSecond.status).toBe(200);
    const afterDelete = (await deletedSecond.json()) as ServiceBody;
    expect(afterDelete.keys).toHaveLength(1);
    expect(afterDelete.api_key_last4).toBe('3456');

    const fetched = await fetchServiceModels(user.cookie, created.id);
    expect(fetched.status).toBe(200);
    const outcome = (await fetched.json()) as {
      fetched_count: number;
      created_count: number;
      total_models: number;
    };
    expect(outcome).toMatchObject({ fetched_count: 2, created_count: 2, total_models: 2 });
    const again = await fetchServiceModels(user.cookie, created.id);
    expect(((await again.json()) as { created_count: number }).created_count).toBe(0);

    const models = (await (await listModels(user.cookie)).json()) as ModelBody[];
    expect(models.map((item) => item.name).sort()).toEqual([
      'provider-live-chat',
      'provider-live-embed',
    ]);
    expect(models[0]).toMatchObject({ model_group: 'provider', model_kinds: ['text'] });

    const modelCreated = await createModelOk(user.cookie, {
      service_id: created.id,
      name: 'custom-multi',
      model_type: 'image',
      display_name: '多模态模型',
      model_group: 'vision',
      model_kinds: ['text', 'image'],
      context_window: 131072,
      max_output_tokens: 8192,
      capabilities: { caps: ['vision', 'reasoning'] },
      input_price_per_million: 2,
      output_price_per_million: 8,
    });
    expect(modelCreated).toMatchObject({
      display_name: '多模态模型',
      model_group: 'vision',
      model_kinds: ['text', 'image'],
      context_window: 131072,
      max_output_tokens: 8192,
      capabilities: { caps: ['vision', 'reasoning'] },
    });
    const editedModel = await patchModel(user.cookie, modelCreated.id, {
      display_name: '多模态模型 2',
      model_group: 'vision-pro',
      model_kinds: ['text', 'image', 'video'],
      context_window: 65536,
      max_output_tokens: 4096,
      capabilities: { caps: ['tools'] },
    });
    expect(editedModel.status).toBe(200);
    expect(await editedModel.json()).toMatchObject({
      display_name: '多模态模型 2',
      model_group: 'vision-pro',
      model_kinds: ['text', 'image', 'video'],
      context_window: 65536,
      max_output_tokens: 4096,
      capabilities: { caps: ['tools'] },
    });
  });

  it('rotates runtime calls across enabled keys on 401 in enabled order and keeps other keys on edit', async () => {
    const goodOne = 'synthetic-good-key-3333';
    const goodTwo = 'synthetic-good-key-4444';
    const provider = await startMultiKeyProvider([goodOne, goodTwo]);
    const user = await login('model-multi-key-rotation@example.test', { firstLogin: true });
    const keyByLast4: Record<string, string> = {
      '1111': 'synthetic-bad-key-1111',
      '2222': 'synthetic-bad-key-2222',
      '3333': goodOne,
      '4444': goodTwo,
      '5555': 'synthetic-bad-key-5555',
      '6666': 'synthetic-bad-key-6666',
    };
    const created = await createServiceOk(user.cookie, {
      provider_key: 'multi',
      display_name: 'Multi Key Provider',
      endpoints: [{ type: 'openai-chat', base_url: provider.baseUrl, is_default_chat: true }],
      api_key: keyByLast4['1111'],
    });
    expect(created.keys).toHaveLength(1);
    for (const key of [keyByLast4['2222'], goodOne]) {
      const added = await createServiceKey(user.cookie, created.id, { api_key: key });
      expect(added.status).toBe(201);
    }
    const orderedKeys = (await (await listServiceKeys(user.cookie, created.id)).json()) as Array<{
      id: string;
      api_key_last4: string;
      enabled: boolean;
    }>;
    expect(orderedKeys).toHaveLength(3);
    const orderedSecrets = orderedKeys.map((key) => keyByLast4[key.api_key_last4] as string);
    const expectedAttempts = orderedSecrets.slice(0, orderedSecrets.indexOf(goodOne) + 1);
    expect(expectedAttempts.length).toBeGreaterThan(1);

    // 拉取模型：按启用顺序切换，直到遇到有效密钥。
    const fetchResponse = await fetchServiceModels(user.cookie, created.id);
    expect(fetchResponse.status).toBe(200);
    expect(provider.requests().map((item) => item.headers.authorization)).toEqual(
      expectedAttempts.map((secret) => `Bearer ${secret}`),
    );

    const chatModel = await createModelOk(user.cookie, {
      service_id: created.id,
      name: 'rotation-chat',
      model_type: 'chat',
    });

    // 连接测试同样按顺序轮换。
    const beforeTest = provider.requests().length;
    const testResponse = await testService(user.cookie, created.id, { model_id: chatModel.id });
    expect(testResponse.status).toBe(200);
    expect(await testResponse.json()).toMatchObject({ ok: true, error_code: null });
    expect(
      provider
        .requests()
        .slice(beforeTest)
        .map((item) => item.headers.authorization),
    ).toEqual(expectedAttempts.map((secret) => `Bearer ${secret}`));

    // 运行时解析出全部启用密钥，chat 调用在 401 后切到下一把。
    const resolved = await resolveModelById(user.user.id, chatModel.id, 'chat');
    expect(resolved.api_key).toBe(orderedSecrets[0]);
    expect(resolved.api_keys).toEqual(orderedSecrets);
    const beforeChat = provider.requests().length;
    const answer = await completeTextWithModel(user.user.id, resolved, [
      { role: 'user', content: 'ping' },
    ]);
    expect(answer).toBe('OK');
    expect(
      provider
        .requests()
        .slice(beforeChat)
        .map((item) => item.headers.authorization),
    ).toEqual(expectedAttempts.map((secret) => `Bearer ${secret}`));

    // 编辑服务商提交 api_key：只更新主密钥，不清空其它密钥。
    const editedResponse = await patchService(user.cookie, created.id, { api_key: goodTwo });
    expect(editedResponse.status).toBe(200);
    const edited = (await editedResponse.json()) as ServiceBody;
    expect(edited.keys).toHaveLength(3);
    expect(edited.keys?.map((key) => key.id).sort()).toEqual(
      orderedKeys.map((key) => key.id).sort(),
    );
    expect(edited.api_key_last4).toBe('4444');
    const beforeRefetch = provider.requests().length;
    expect((await fetchServiceModels(user.cookie, created.id)).status).toBe(200);
    expect(
      provider
        .requests()
        .slice(beforeRefetch)
        .map((item) => item.headers.authorization),
    ).toEqual([`Bearer ${goodTwo}`]);

    // 全部密钥都 401：返回原错误，不再继续重试。
    const failing = await createServiceOk(user.cookie, {
      provider_key: 'multi-fail',
      display_name: 'Multi Key Failing',
      endpoints: [{ type: 'openai-chat', base_url: provider.baseUrl, is_default_chat: true }],
      api_key: keyByLast4['5555'],
    });
    expect(
      (await createServiceKey(user.cookie, failing.id, { api_key: keyByLast4['6666'] })).status,
    ).toBe(201);
    const failingKeys = (await (await listServiceKeys(user.cookie, failing.id)).json()) as Array<{
      api_key_last4: string;
    }>;
    const failingModel = await createModelOk(user.cookie, {
      service_id: failing.id,
      name: 'multi-key-fail-chat',
      model_type: 'chat',
    });
    const beforeFail = provider.requests().length;
    const failedResponse = await testService(user.cookie, failing.id, {
      model_id: failingModel.id,
    });
    expect(failedResponse.status).toBe(200);
    const failedBody = (await failedResponse.json()) as ConnectionResultBody;
    expect(failedBody).toMatchObject({ ok: false, error_code: 'MODEL_CONFIG_INVALID' });
    expect(failedBody.message).toContain('HTTP 401');
    expect(
      provider
        .requests()
        .slice(beforeFail)
        .map((item) => item.headers.authorization),
    ).toEqual(failingKeys.map((key) => `Bearer ${keyByLast4[key.api_key_last4] as string}`));
  });

  it('supports key labels, in-place value edit, explicit reveal, key checks and last-key guard', async () => {
    const logs = captureLogs();
    try {
      const goodOne = 'synthetic-label-key-1111';
      const goodTwo = 'synthetic-label-key-2222';
      const rotatedKey = 'synthetic-label-key-3333';
      const badKey = 'synthetic-label-key-5555';
      const provider = await startMultiKeyProvider([goodOne, goodTwo, rotatedKey]);
      const user = await login('model-key-label-t93@example.test', { firstLogin: true });
      const created = await createServiceOk(user.cookie, {
        provider_key: 'multi-label',
        display_name: 'Key Label Provider',
        endpoints: [{ type: 'openai-chat', base_url: provider.baseUrl, is_default_chat: true }],
      });
      expect(created.keys).toEqual([]);
      expect(await (await listServiceKeys(user.cookie, created.id)).json()).toEqual([]);
      await expectError(
        await checkAllServiceKeys(user.cookie, created.id),
        400,
        'MODEL_CONFIG_INVALID',
      );

      const createFirst = await createServiceKey(user.cookie, created.id, {
        api_key: goodOne,
        label: '  主账号  ',
      });
      expect(createFirst.status).toBe(201);
      const firstText = await createFirst.text();
      expect(firstText).not.toContain(goodOne);
      const firstBody = JSON.parse(firstText) as ServiceBody;
      expect(firstBody.api_key_last4).toBe('1111');
      expect(firstBody.keys).toHaveLength(1);
      expect(firstBody.keys?.[0]).toMatchObject({ label: '主账号', enabled: true });
      const firstKeyId = firstBody.keys?.[0]?.id ?? '';

      const duplicateCreate = await expectError(
        await createServiceKey(user.cookie, created.id, { api_key: goodOne, label: '重复密钥' }),
        409,
        'CONFLICT',
      );
      expect(duplicateCreate.message).toBe('该密钥已存在');
      await expectError(
        await createServiceKey(user.cookie, created.id, {
          api_key: goodTwo,
          label: 'x'.repeat(65),
        }),
        400,
        'VALIDATION_FAILED',
      );
      const afterRejected = (await (
        await listServiceKeys(user.cookie, created.id)
      ).json()) as Array<{ id: string }>;
      expect(afterRejected.map((key) => key.id)).toEqual([firstKeyId]);

      const createSecond = await createServiceKey(user.cookie, created.id, {
        api_key: goodTwo,
        label: '   ',
      });
      expect(createSecond.status).toBe(201);
      const secondBody = (await createSecond.json()) as ServiceBody;
      expect(secondBody.keys).toHaveLength(2);
      const secondKey = secondBody.keys?.find((key) => key.id !== firstKeyId);
      expect(secondKey).toMatchObject({ api_key_last4: '2222', label: null, enabled: true });
      const secondKeyId = secondKey?.id ?? '';

      await createModelOk(user.cookie, {
        service_id: created.id,
        name: 'label-key-chat',
        model_type: 'chat',
      });

      const relabeled = await patchServiceKey(user.cookie, created.id, firstKeyId, {
        label: '  备用主账号  ',
      });
      expect(relabeled.status).toBe(200);
      const relabeledBody = (await relabeled.json()) as ServiceBody;
      expect(relabeledBody.keys?.find((key) => key.id === firstKeyId)?.label).toBe('备用主账号');
      expect(relabeledBody.api_key_last4).toBe('1111');

      const clearedLabel = await patchServiceKey(user.cookie, created.id, firstKeyId, {
        label: '   ',
      });
      expect(clearedLabel.status).toBe(200);
      expect(
        ((await clearedLabel.json()) as ServiceBody).keys?.find((key) => key.id === firstKeyId)
          ?.label,
      ).toBeNull();
      const restoredLabel = await patchServiceKey(user.cookie, created.id, firstKeyId, {
        label: '主账号',
      });
      expect(restoredLabel.status).toBe(200);
      expect(
        ((await restoredLabel.json()) as ServiceBody).keys?.find((key) => key.id === firstKeyId)
          ?.label,
      ).toBe('主账号');

      const rotated = await patchServiceKey(user.cookie, created.id, secondKeyId, {
        api_key: rotatedKey,
      });
      expect(rotated.status).toBe(200);
      const rotatedText = await rotated.text();
      expect(rotatedText).not.toContain(goodOne);
      expect(rotatedText).not.toContain(goodTwo);
      expect(rotatedText).not.toContain(rotatedKey);
      const rotatedBody = JSON.parse(rotatedText) as ServiceBody;
      expect(rotatedBody.keys).toHaveLength(2);
      expect(rotatedBody.keys?.find((key) => key.id === secondKeyId)).toMatchObject({
        id: secondKeyId,
        api_key_last4: '3333',
        label: null,
        enabled: true,
      });
      expect(rotatedBody.api_key_last4).toBe('1111');
      const rotatedRow = await pool.query<{
        api_key_ciphertext: string;
        api_key_last4: string;
        label: string | null;
      }>('SELECT api_key_ciphertext, api_key_last4, label FROM model_service_keys WHERE id = $1', [
        secondKeyId,
      ]);
      expect(rotatedRow.rows[0]?.api_key_last4).toBe('3333');
      expect(rotatedRow.rows[0]?.label).toBeNull();
      expect(decryptApiKey(rotatedRow.rows[0]?.api_key_ciphertext as string)).toBe(rotatedKey);

      const duplicateRotate = await expectError(
        await patchServiceKey(user.cookie, created.id, firstKeyId, { api_key: rotatedKey }),
        409,
        'CONFLICT',
      );
      expect(duplicateRotate.message).toBe('该密钥已存在');
      await expectError(
        await patchServiceKey(user.cookie, created.id, firstKeyId, { label: 'x'.repeat(65) }),
        400,
        'VALIDATION_FAILED',
      );
      await expectError(
        await patchServiceKey(user.cookie, created.id, firstKeyId, {}),
        400,
        'VALIDATION_FAILED',
      );

      await expectError(
        await revealServiceKey(user.cookie, created.id, firstKeyId, { origin: null }),
        403,
        'FORBIDDEN',
      );
      const revealFirst = await revealServiceKey(user.cookie, created.id, firstKeyId);
      expect(revealFirst.status).toBe(200);
      expect(revealFirst.headers.get('cache-control')).toBe('no-store');
      const revealFirstText = await revealFirst.text();
      expect(JSON.parse(revealFirstText)).toEqual({ api_key: goodOne });
      const revealSecond = await revealServiceKey(user.cookie, created.id, secondKeyId);
      expect(revealSecond.status).toBe(200);
      expect(await revealSecond.json()).toEqual({ api_key: rotatedKey });

      const checkFirst = await checkServiceKey(user.cookie, created.id, firstKeyId);
      expect(checkFirst.status).toBe(200);
      const checkFirstText = await checkFirst.text();
      expect(checkFirstText).not.toContain(goodOne);
      const firstCheck = JSON.parse(checkFirstText) as ConnectionResultBody;
      expect(firstCheck).toMatchObject({ ok: true, error_code: null, message: '连接成功' });
      expect(firstCheck.latency_ms).toBeGreaterThanOrEqual(0);
      expect(provider.requests().at(-1)?.headers.authorization).toBe(`Bearer ${goodOne}`);
      expect(provider.requests().at(-1)?.body.model).toBe('label-key-chat');

      const disableSecond = await patchServiceKey(user.cookie, created.id, secondKeyId, {
        enabled: false,
      });
      expect(disableSecond.status).toBe(200);
      const disabledBody = (await disableSecond.json()) as ServiceBody;
      expect(disabledBody.keys?.find((key) => key.id === secondKeyId)?.enabled).toBe(false);
      expect(disabledBody.api_key_last4).toBe('1111');

      const checkSecond = await checkServiceKey(user.cookie, created.id, secondKeyId);
      expect(checkSecond.status).toBe(200);
      expect(await checkSecond.json()).toMatchObject({ ok: true, error_code: null });
      expect(provider.requests().at(-1)?.headers.authorization).toBe(`Bearer ${rotatedKey}`);
      const afterSecondCheck = (await (
        await listServiceKeys(user.cookie, created.id)
      ).json()) as Array<{ id: string; enabled: boolean }>;
      expect(afterSecondCheck.find((key) => key.id === secondKeyId)?.enabled).toBe(false);

      const createThird = await createServiceKey(user.cookie, created.id, {
        api_key: badKey,
        label: '坏密钥',
      });
      expect(createThird.status).toBe(201);
      const thirdBody = (await createThird.json()) as ServiceBody;
      const thirdKey = thirdBody.keys?.find(
        (key) => key.id !== firstKeyId && key.id !== secondKeyId,
      );
      expect(thirdKey).toMatchObject({ api_key_last4: '5555', label: '坏密钥', enabled: true });
      const thirdKeyId = thirdKey?.id ?? '';

      const checkThird = await checkServiceKey(user.cookie, created.id, thirdKeyId);
      expect(checkThird.status).toBe(200);
      const checkThirdText = await checkThird.text();
      expect(checkThirdText).not.toContain(badKey);
      const thirdCheck = JSON.parse(checkThirdText) as ConnectionResultBody;
      expect(thirdCheck.ok).toBe(false);
      expect(thirdCheck.error_code).toBe('MODEL_CONFIG_INVALID');
      expect(thirdCheck.message).toContain('HTTP 401');

      const beforeCheckAll = provider.requests().length;
      const checkAll = await checkAllServiceKeys(user.cookie, created.id);
      expect(checkAll.status).toBe(200);
      const checkAllText = await checkAll.text();
      for (const secret of [goodOne, goodTwo, rotatedKey, badKey]) {
        expect(checkAllText).not.toContain(secret);
      }
      const checkAllBody = JSON.parse(checkAllText) as {
        results: Array<{
          key_id: string;
          ok: boolean;
          latency_ms: number;
          error_code: string | null;
          message: string;
        }>;
      };
      expect(checkAllBody.results.map((item) => item.key_id)).toEqual([
        firstKeyId,
        secondKeyId,
        thirdKeyId,
      ]);
      expect(checkAllBody.results.map((item) => item.ok)).toEqual([true, true, false]);
      expect(checkAllBody.results[2]).toMatchObject({
        error_code: 'MODEL_CONFIG_INVALID',
      });
      expect(checkAllBody.results[2]?.message).toContain('HTTP 401');
      expect(
        provider
          .requests()
          .slice(beforeCheckAll)
          .map((item) => item.headers.authorization),
      ).toEqual([`Bearer ${goodOne}`, `Bearer ${rotatedKey}`, `Bearer ${badKey}`]);

      const afterCheckRows = await pool.query<{
        last_test_status: string;
        last_test_at: Date | null;
        last_test_error: string | null;
      }>(
        'SELECT last_test_status, last_test_at, last_test_error FROM model_services WHERE id = $1',
        [created.id],
      );
      expect(afterCheckRows.rows[0]).toEqual({
        last_test_status: 'untested',
        last_test_at: null,
        last_test_error: null,
      });

      const disableThird = await patchServiceKey(user.cookie, created.id, thirdKeyId, {
        enabled: false,
      });
      expect(disableThird.status).toBe(200);
      const lastKeyDisableError = await expectError(
        await patchServiceKey(user.cookie, created.id, firstKeyId, { enabled: false }),
        400,
        'MODEL_CONFIG_INVALID',
      );
      expect(lastKeyDisableError.message).toContain('至少保留一把启用的密钥');
      const lastKeyDeleteError = await expectError(
        await deleteServiceKey(user.cookie, created.id, firstKeyId),
        400,
        'MODEL_CONFIG_INVALID',
      );
      expect(lastKeyDeleteError.message).toContain('至少保留一把启用的密钥');

      const auditRows = await pool.query<{
        action: string;
        operation: string | null;
        key_id: string | null;
        metadata: string;
      }>(
        `SELECT action, metadata_json->>'operation' AS operation, metadata_json->>'key_id' AS key_id,
                metadata_json::text AS metadata
         FROM audit_logs
         WHERE resource_type = 'model_service' AND resource_id = $1
         ORDER BY created_at ASC, id ASC`,
        [created.id],
      );
      const keyUpdateAudits = auditRows.rows.filter((row) => row.action === 'model.api_key_update');
      expect(
        keyUpdateAudits.some((row) => row.operation === 'rotate' && row.key_id === secondKeyId),
      ).toBe(true);
      expect(
        keyUpdateAudits.filter(
          (row) => row.operation === 'update_label' && row.key_id === firstKeyId,
        ).length,
      ).toBeGreaterThanOrEqual(3);
      expect(
        keyUpdateAudits.filter((row) => row.operation === 'disable' && row.key_id === secondKeyId),
      ).toHaveLength(1);
      expect(
        keyUpdateAudits.filter((row) => row.operation === 'disable' && row.key_id === thirdKeyId),
      ).toHaveLength(1);
      const revealAudits = auditRows.rows.filter((row) => row.action === 'model.api_key_reveal');
      expect(revealAudits).toHaveLength(2);
      expect(revealAudits.map((row) => row.key_id).sort()).toEqual(
        [firstKeyId, secondKeyId].sort(),
      );
      const allAuditMetadata = auditRows.rows.map((row) => row.metadata).join(' ');
      for (const secret of [goodOne, goodTwo, rotatedKey, badKey]) {
        expect(allAuditMetadata).not.toContain(secret);
      }

      const logText = logs.text();
      expect(logText).toContain('model.service_key_reveal');
      expect(logText).toContain('model.service_key_check');
      expect(logText).toContain('model.service_key_check_all');
      for (const secret of [goodOne, goodTwo, rotatedKey, badKey]) {
        expect(logText).not.toContain(secret);
      }
    } finally {
      logs.restore();
    }
  });
});
