import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHAT_ENDPOINT_TYPES,
  MAX_SERVICE_ENDPOINTS,
  MODEL_ENDPOINT_TYPES,
  MODEL_ENDPOINT_TYPE_LABELS,
  MODEL_ENDPOINT_TYPE_OPTIONS,
  endpointPath,
  endpointProtocolNotAdaptedMessage,
  findEndpointInputIssues,
  hasVersionSuffix,
  isChatEndpointType,
  isEndpointProtocolReady,
  isModelEndpointType,
  legacyEndpointInput,
  normalizeEndpointDefaults,
  planEndpointReplacement,
  primaryEndpointBaseUrl,
  selectDefaultChatEndpoint,
  selectEndpointForModelType,
  selectOpenAiChatEndpoint,
  type ModelServiceEndpointInput,
} from '@/lib/model/endpoints';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'src/lib/db/migrations');

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

describe('model service endpoints: migration 0030 and journal', () => {
  it('ships migration 0030 after 0029 with matching journal metadata', () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql'));
    expect(files).toContain('0030_model_service_endpoints.sql');
    const journal = JSON.parse(
      readFileSync(path.join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8'),
    ) as { entries: JournalEntry[] };
    const entries = journal.entries;
    const entry = entries.find((item) => item.tag === '0030_model_service_endpoints');
    expect(entry).toBeDefined();
    expect(entry?.idx).toBe(30);
    expect(entry?.version).toBe('7');
    const previous = entries.find((item) => item.idx === 29);
    expect(previous).toBeDefined();
    expect(entry!.when).toBeGreaterThan(previous!.when as number);
  });

  it('creates the endpoint table with constraints, indexes, trigger and backfill', () => {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, '0030_model_service_endpoints.sql'), 'utf8');
    expect(sql).toContain('CREATE TABLE "model_service_endpoints"');
    for (const column of [
      '"id" uuid',
      '"user_id" uuid',
      '"service_id" uuid',
      '"type" varchar(20)',
      '"base_url" text',
      '"is_default_chat" boolean',
      '"created_at" timestamp with time zone',
      '"updated_at" timestamp with time zone',
    ]) {
      expect(sql).toContain(column);
    }
    expect(sql).toContain('REFERENCES "model_services"("id") ON DELETE CASCADE');
    expect(sql).toContain('REFERENCES "users"("id") ON DELETE RESTRICT');
    expect(sql).toContain(
      `"type" IN (${MODEL_ENDPOINT_TYPES.map((type) => `'${type}'`).join(', ')})`,
    );
    expect(sql).toContain('model_service_endpoints_base_url_not_blank_check');
    expect(sql).toContain('model_service_endpoints_default_chat_type_check');
    expect(sql).toContain(
      `"is_default_chat" = false OR "model_service_endpoints"."type" IN (${CHAT_ENDPOINT_TYPES.map(
        (type) => `'${type}'`,
      ).join(', ')})`,
    );
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "model_service_endpoints_service_type_unique" ON "model_service_endpoints" ("service_id", "type")',
    );
    expect(sql).toContain(
      'CREATE UNIQUE INDEX "model_service_endpoints_default_chat_unique" ON "model_service_endpoints" ("service_id") WHERE "is_default_chat" = true',
    );
    expect(sql).toContain(
      'CREATE INDEX "model_service_endpoints_service_created_idx" ON "model_service_endpoints" ("service_id", "created_at", "id")',
    );
    expect(sql).toContain('CREATE TRIGGER trg_model_service_endpoints_updated_at');
    expect(sql).toContain('EXECUTE FUNCTION public.set_updated_at()');
    // 既有非空 base_url 回填为 OpenAI Chat 默认对话端点。
    expect(sql).toContain(
      'INSERT INTO "model_service_endpoints" ("user_id", "service_id", "type", "base_url", "is_default_chat")',
    );
    expect(sql).toContain(
      `SELECT "user_id", "id", 'openai-chat', "base_url", true FROM "model_services" WHERE char_length(btrim("base_url")) > 0`,
    );
    // 旧列不删除，仅加注释标记废弃镜像。
    expect(sql).not.toContain('DROP COLUMN');
    expect(sql).toContain('COMMENT ON COLUMN "model_services"."base_url"');
    expect(sql).toContain('COMMENT ON COLUMN "model_services"."interface_type"');
  });
});

describe('model service endpoint domain helpers', () => {
  it('exposes the six endpoint types, labels and chat-capable subset', () => {
    expect(MODEL_ENDPOINT_TYPES).toEqual([
      'openai-chat',
      'openai-responses',
      'anthropic',
      'gemini',
      'image-gen',
      'image-edit',
    ]);
    expect(CHAT_ENDPOINT_TYPES).toEqual(['openai-chat', 'openai-responses', 'anthropic', 'gemini']);
    expect(MAX_SERVICE_ENDPOINTS).toBe(6);
    expect(MODEL_ENDPOINT_TYPE_OPTIONS.map((option) => option.label)).toEqual([
      'OpenAI Chat',
      'OpenAI Responses',
      'Anthropic',
      'Gemini',
      '图像生成',
      '图像编辑',
    ]);
    for (const type of MODEL_ENDPOINT_TYPES) {
      expect(isModelEndpointType(type)).toBe(true);
      expect(isChatEndpointType(type)).toBe(type.startsWith('image-') === false);
      expect(MODEL_ENDPOINT_TYPE_LABELS[type]).toBeTruthy();
    }
    expect(isModelEndpointType('azure')).toBe(false);
    expect(isModelEndpointType(null)).toBe(false);
  });

  it('previews request paths like the locked prototype for every endpoint type', () => {
    expect(hasVersionSuffix('https://api.example.com/v1')).toBe(true);
    expect(hasVersionSuffix('https://api.example.com/v4/')).toBe(true);
    expect(hasVersionSuffix('https://api.example.com/v1beta')).toBe(true);
    expect(hasVersionSuffix('https://api.example.com')).toBe(false);

    const host = 'https://api.example.com';
    const versioned = 'https://api.example.com/v1/';
    expect(endpointPath('openai-chat', host)).toBe('https://api.example.com/v1/chat/completions');
    expect(endpointPath('openai-chat', versioned)).toBe(
      'https://api.example.com/v1/chat/completions',
    );
    expect(endpointPath('openai-responses', host)).toBe('https://api.example.com/v1/responses');
    expect(endpointPath('openai-responses', versioned)).toBe(
      'https://api.example.com/v1/responses',
    );
    expect(endpointPath('anthropic', host)).toBe('https://api.example.com/v1/messages');
    expect(endpointPath('anthropic', versioned)).toBe('https://api.example.com/v1/messages');
    expect(endpointPath('anthropic', 'https://api.example.com/v1beta')).toBe(
      'https://api.example.com/v1beta/messages',
    );
    expect(endpointPath('gemini', host)).toBe('https://api.example.com/models');
    expect(endpointPath('gemini', 'https://generativelanguage.googleapis.com/v1beta')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models',
    );
    expect(endpointPath('image-gen', host)).toBe('https://api.example.com/v1/images/generations');
    expect(endpointPath('image-edit', versioned)).toBe('https://api.example.com/v1/images/edits');
    expect(endpointPath('openai-chat', '   ')).toBe('');
  });

  it('selects default chat, OpenAI Chat and per-model-type routing endpoints', () => {
    const endpoints = [
      { id: 'a', type: 'image-gen' as const, base_url: 'https://img.example.com' },
      { id: 'b', type: 'anthropic' as const, base_url: 'https://claude.example.com' },
      {
        id: 'c',
        type: 'openai-chat' as const,
        base_url: 'https://open.example.com',
        is_default_chat: true,
      },
    ];
    expect(selectDefaultChatEndpoint(endpoints)?.id).toBe('c');
    expect(selectOpenAiChatEndpoint(endpoints)?.id).toBe('c');
    expect(selectEndpointForModelType('chat', endpoints)?.id).toBe('c');
    expect(selectEndpointForModelType('image', endpoints)?.id).toBe('c');
    expect(selectEndpointForModelType('embedding', endpoints)?.id).toBe('c');
    expect(selectEndpointForModelType('rerank', endpoints)?.id).toBe('c');

    const noExplicitDefault = endpoints.map((endpoint) => ({
      ...endpoint,
      is_default_chat: false,
    }));
    expect(selectDefaultChatEndpoint(noExplicitDefault)?.id).toBe('b');
    expect(selectEndpointForModelType('embedding', noExplicitDefault)?.id).toBe('c');

    const imageOnly = [
      { id: 'i', type: 'image-gen' as const, base_url: 'https://img.example.com' },
    ];
    expect(selectDefaultChatEndpoint(imageOnly)).toBeNull();
    expect(selectOpenAiChatEndpoint(imageOnly)).toBeNull();
    expect(selectEndpointForModelType('chat', imageOnly)).toBeNull();
    expect(primaryEndpointBaseUrl(imageOnly)).toBe('https://img.example.com');
    expect(primaryEndpointBaseUrl([])).toBe('');
  });

  it('adapts all four chat protocols and still rejects image-only endpoints', () => {
    for (const type of ['openai-chat', 'openai-responses', 'anthropic', 'gemini'] as const) {
      expect(isEndpointProtocolReady(type)).toBe(true);
    }
    for (const type of ['image-gen', 'image-edit'] as const) {
      expect(isEndpointProtocolReady(type)).toBe(false);
      expect(endpointProtocolNotAdaptedMessage(type)).toBe(
        `${MODEL_ENDPOINT_TYPE_LABELS[type]} 端点暂未接入协议适配，请改用对话类端点`,
      );
    }
  });

  it('reports static endpoint input issues', () => {
    expect(
      findEndpointInputIssues([
        { type: 'openai-chat', is_default_chat: true },
        { type: 'anthropic', is_default_chat: false },
      ]),
    ).toEqual([]);

    const duplicateTypes = findEndpointInputIssues([
      { type: 'openai-chat' },
      { type: 'openai-chat' },
    ]);
    expect(duplicateTypes).toHaveLength(1);
    expect(duplicateTypes[0]?.field).toBe('endpoints.1.type');
    expect(duplicateTypes[0]?.message).toContain('OpenAI Chat');

    const duplicateIds = findEndpointInputIssues([
      { id: 'x', type: 'openai-chat' },
      { id: 'x', type: 'anthropic' },
    ]);
    expect(duplicateIds.map((issue) => issue.field)).toContain('endpoints.1.id');

    const twoDefaults = findEndpointInputIssues([
      { type: 'openai-chat', is_default_chat: true },
      { type: 'anthropic', is_default_chat: true },
    ]);
    expect(twoDefaults.some((issue) => issue.message.includes('只能设置一个默认对话端点'))).toBe(
      true,
    );

    const nonChatDefault = findEndpointInputIssues([{ type: 'image-gen', is_default_chat: true }]);
    expect(nonChatDefault).toHaveLength(1);
    expect(nonChatDefault[0]?.message).toContain('仅对话类端点可设为默认对话端点');
  });

  it('normalizes default chat flags and keeps ids only when requested', () => {
    const input: ModelServiceEndpointInput[] = [
      { id: 'id-image', type: 'image-gen', base_url: 'https://img.example.com' },
      { id: 'id-chat', type: 'openai-chat', base_url: 'https://chat.example.com' },
      { type: 'anthropic', base_url: 'https://claude.example.com', is_default_chat: true },
    ];
    expect(normalizeEndpointDefaults(input)).toEqual([
      {
        id: 'id-image',
        type: 'image-gen',
        base_url: 'https://img.example.com',
        is_default_chat: false,
      },
      {
        id: 'id-chat',
        type: 'openai-chat',
        base_url: 'https://chat.example.com',
        is_default_chat: false,
      },
      {
        type: 'anthropic',
        base_url: 'https://claude.example.com',
        is_default_chat: true,
      },
    ]);

    const autoDefault = normalizeEndpointDefaults([
      { id: 'id-image', type: 'image-gen', base_url: 'https://img.example.com' },
      { type: 'gemini', base_url: 'https://gemini.example.com' },
      { type: 'openai-chat', base_url: 'https://chat.example.com' },
    ]);
    expect(autoDefault.map((endpoint) => endpoint.is_default_chat)).toEqual([false, true, false]);

    expect(
      normalizeEndpointDefaults(
        [{ id: 'id-chat', type: 'openai-chat', base_url: 'https://chat.example.com' }],
        { keepIds: false },
      ),
    ).toEqual([
      { type: 'openai-chat', base_url: 'https://chat.example.com', is_default_chat: true },
    ]);

    // 仅图像端点时不存在默认对话端点。
    expect(
      normalizeEndpointDefaults([{ type: 'image-edit', base_url: 'https://img.example.com' }]),
    ).toEqual([
      { type: 'image-edit', base_url: 'https://img.example.com', is_default_chat: false },
    ]);

    expect(legacyEndpointInput('https://api.example.com/v1')).toEqual({
      type: 'openai-chat',
      base_url: 'https://api.example.com/v1',
      is_default_chat: true,
    });
  });

  it('plans endpoint replacement as create / update / delete with unknown id detection', () => {
    const existing = [
      {
        id: 'e1',
        type: 'openai-chat' as const,
        base_url: 'https://a.example.com/v1',
        is_default_chat: true,
      },
      {
        id: 'e2',
        type: 'anthropic' as const,
        base_url: 'https://b.example.com',
        is_default_chat: false,
      },
    ];

    const unchanged = planEndpointReplacement(existing, [
      {
        id: 'e1',
        type: 'openai-chat',
        base_url: 'https://a.example.com/v1',
        is_default_chat: true,
      },
      { id: 'e2', type: 'anthropic', base_url: 'https://b.example.com', is_default_chat: false },
    ]);
    expect(unchanged).toEqual({
      creates: [],
      updates: [
        {
          id: 'e1',
          type: 'openai-chat',
          base_url: 'https://a.example.com/v1',
          is_default_chat: true,
        },
        { id: 'e2', type: 'anthropic', base_url: 'https://b.example.com', is_default_chat: false },
      ],
      deletes: [],
      unknownIds: [],
      changed: false,
    });

    const mixed = planEndpointReplacement(existing, [
      {
        id: 'e1',
        type: 'openai-chat',
        base_url: 'https://a.example.com/v1',
        is_default_chat: false,
      },
      { id: 'e2', type: 'anthropic', base_url: 'https://b.example.com', is_default_chat: true },
      { type: 'gemini', base_url: 'https://c.example.com', is_default_chat: false },
    ]);
    expect(mixed.changed).toBe(true);
    expect(mixed.deletes).toEqual([]);
    expect(mixed.creates).toHaveLength(1);
    expect(mixed.creates[0]?.type).toBe('gemini');
    expect(mixed.updates.map((item) => item.id)).toEqual(['e1', 'e2']);
    expect(mixed.unknownIds).toEqual([]);

    const removeAndUnknown = planEndpointReplacement(existing, [
      {
        id: 'e1',
        type: 'openai-chat',
        base_url: 'https://a.example.com/v1',
        is_default_chat: true,
      },
      { id: 'ghost', type: 'gemini', base_url: 'https://c.example.com', is_default_chat: false },
    ]);
    expect(removeAndUnknown.unknownIds).toEqual(['ghost']);
    expect(removeAndUnknown.deletes).toEqual(['e2']);
    expect(removeAndUnknown.changed).toBe(true);
  });
});
