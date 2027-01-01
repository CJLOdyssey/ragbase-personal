import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { streamChatCompletion, type ChatStreamEvent } from '@/lib/model/chat_client';

const API_KEY = 'synthetic-protocol-key-123456';

interface CapturedRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}

interface MockServer {
  origin: string;
  requests: CapturedRequest[];
  close: () => Promise<void>;
}

const servers: MockServer[] = [];

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function startMock(
  handler: (req: CapturedRequest, res: ServerResponse) => void,
): Promise<MockServer> {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    readBody(req)
      .then((raw) => {
        let body: Record<string, unknown> = {};
        try {
          body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          body = {};
        }
        const captured: CapturedRequest = {
          method: req.method,
          url: req.url,
          headers: req.headers,
          body,
        };
        requests.push(captured);
        handler(captured, res);
      })
      .catch(() => {
        if (!res.headersSent) res.statusCode = 500;
        if (!res.writableEnded) res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  const handle: MockServer = {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
  servers.push(handle);
  return handle;
}

function writeSse(
  res: ServerResponse,
  events: Array<string | { event?: string; data: unknown }>,
): void {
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
}

function sendJson(res: ServerResponse, payload: unknown): void {
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function collect(
  target: Parameters<typeof streamChatCompletion>[0],
  messages: Parameters<typeof streamChatCompletion>[1] = [{ role: 'user', content: '你好' }],
): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const event of streamChatCompletion(target, messages)) {
    events.push(event);
  }
  return events;
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.close();
  }
});

describe('streaming chat client: protocol adaptation', () => {
  it('streams Anthropic Messages SSE with thinking, text and merged usage', async () => {
    const server = await startMock((_req, res) => {
      writeSse(res, [
        {
          event: 'message_start',
          data: {
            type: 'message_start',
            message: { usage: { input_tokens: 21, cache_read_input_tokens: 4 } },
          },
        },
        {
          event: 'content_block_delta',
          data: {
            type: 'content_block_delta',
            delta: { type: 'thinking_delta', thinking: '先分析问题' },
          },
        },
        {
          event: 'content_block_delta',
          data: { type: 'content_block_delta', delta: { type: 'text_delta', text: '你好' } },
        },
        {
          event: 'content_block_delta',
          data: { type: 'content_block_delta', delta: { type: 'text_delta', text: '，世界' } },
        },
        {
          event: 'message_delta',
          data: { type: 'message_delta', usage: { output_tokens: 13 } },
        },
        { event: 'message_stop', data: { type: 'message_stop' } },
      ]);
    });

    const events = await collect({
      baseUrl: server.origin,
      apiKey: API_KEY,
      modelName: 'claude-sonnet-4-5',
      providerKey: 'anthropic',
      endpointType: 'anthropic',
    });
    expect(events).toEqual([
      {
        type: 'usage',
        usage: { prompt_tokens: 25, completion_tokens: 0, reasoning_tokens: 0, cached_tokens: 4 },
      },
      { type: 'reasoning', delta: '先分析问题' },
      { type: 'content', delta: '你好' },
      { type: 'content', delta: '，世界' },
      {
        type: 'usage',
        usage: { prompt_tokens: 25, completion_tokens: 13, reasoning_tokens: 0, cached_tokens: 4 },
      },
    ]);

    const request = server.requests[0];
    expect(request?.method).toBe('POST');
    expect(request?.url).toBe('/v1/messages');
    expect(request?.headers['x-api-key']).toBe(API_KEY);
    expect(request?.headers['anthropic-version']).toBe('2023-06-01');
    expect(request?.headers.authorization).toBeUndefined();
    expect(request?.body).toMatchObject({
      model: 'claude-sonnet-4-5',
      max_tokens: 2000,
      stream: true,
      messages: [{ role: 'user', content: '你好' }],
    });
  });

  it('streams OpenAI Responses SSE with reasoning summary, output text and usage', async () => {
    const server = await startMock((_req, res) => {
      writeSse(res, [
        { data: { type: 'response.reasoning_summary_text.delta', delta: '推理摘要' } },
        { data: { type: 'response.output_text.delta', delta: '最终' } },
        { data: { type: 'response.output_text.delta', delta: '回答' } },
        {
          data: {
            type: 'response.completed',
            response: {
              status: 'completed',
              usage: {
                input_tokens: 15,
                output_tokens: 8,
                output_tokens_details: { reasoning_tokens: 2 },
                input_tokens_details: { cached_tokens: 3 },
              },
            },
          },
        },
      ]);
    });

    const events = await collect({
      baseUrl: `${server.origin}/v1`,
      apiKey: API_KEY,
      modelName: 'gpt-5',
      providerKey: 'openai',
      endpointType: 'openai-responses',
      reasoningEffort: 'low',
    });
    expect(events).toEqual([
      { type: 'reasoning', delta: '推理摘要' },
      { type: 'content', delta: '最终' },
      { type: 'content', delta: '回答' },
      {
        type: 'usage',
        usage: { prompt_tokens: 15, completion_tokens: 8, reasoning_tokens: 2, cached_tokens: 3 },
      },
    ]);
    const request = server.requests[0];
    expect(request?.url).toBe('/v1/responses');
    expect(request?.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(request?.headers['x-api-key']).toBe(API_KEY);
    expect(request?.body).toMatchObject({
      model: 'gpt-5',
      stream: true,
      max_output_tokens: 2000,
      reasoning: { effort: 'low' },
    });
    expect(request?.body).not.toHaveProperty('stream_options');
  });

  it('streams Gemini SSE chunks with thought parts and usageMetadata', async () => {
    const server = await startMock((_req, res) => {
      writeSse(res, [
        {
          data: {
            candidates: [
              { content: { role: 'model', parts: [{ text: '内心思考', thought: true }] } },
            ],
          },
        },
        {
          data: {
            candidates: [{ content: { role: 'model', parts: [{ text: '你好' }] } }],
            usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 2, thoughtsTokenCount: 3 },
          },
        },
        {
          data: {
            candidates: [{ content: { role: 'model', parts: [{ text: '！' }] } }],
            usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, thoughtsTokenCount: 3 },
          },
        },
      ]);
    });

    const events = await collect({
      baseUrl: `${server.origin}/v1beta`,
      apiKey: API_KEY,
      modelName: 'gemini-2.5-pro',
      providerKey: 'google',
      endpointType: 'gemini',
    });
    expect(events).toEqual([
      { type: 'reasoning', delta: '内心思考' },
      { type: 'content', delta: '你好' },
      {
        type: 'usage',
        usage: { prompt_tokens: 7, completion_tokens: 5, reasoning_tokens: 3, cached_tokens: null },
      },
      { type: 'content', delta: '！' },
      {
        type: 'usage',
        usage: { prompt_tokens: 7, completion_tokens: 6, reasoning_tokens: 3, cached_tokens: null },
      },
    ]);
    const request = server.requests[0];
    expect(request?.url).toBe('/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse');
    expect(request?.headers['x-goog-api-key']).toBe(API_KEY);
    expect(request?.headers.authorization).toBeUndefined();
    expect(request?.body).toEqual({
      contents: [{ role: 'user', parts: [{ text: '你好' }] }],
      generationConfig: { maxOutputTokens: 2000 },
    });
  });

  it('throws a safe error when an SSE event reports an upstream error', async () => {
    const server = await startMock((_req, res) => {
      writeSse(res, [{ data: { type: 'error', error: { message: 'overloaded upstream' } } }]);
    });
    const error = await collect({
      baseUrl: server.origin,
      apiKey: API_KEY,
      modelName: 'claude-sonnet-4-5',
      providerKey: 'anthropic',
      endpointType: 'anthropic',
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { retryable: false },
    });
    expect(String((error as Error).message)).toContain('overloaded upstream');
    expect(String((error as Error).message)).not.toContain(API_KEY);
  });

  it('supports non-streaming completions for each protocol with protocol-specific urls', async () => {
    const server = await startMock((req, res) => {
      if (req.url === '/v1/messages') {
        sendJson(res, {
          content: [{ type: 'text', text: 'Anthropic 回答' }],
          usage: { input_tokens: 4, output_tokens: 2 },
        });
        return;
      }
      if (req.url === '/v1/responses') {
        sendJson(res, {
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'Responses 回答' }] }],
          usage: { input_tokens: 5, output_tokens: 3 },
        });
        return;
      }
      sendJson(res, {
        candidates: [{ content: { parts: [{ text: 'Gemini 回答' }] } }],
        usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 4 },
      });
    });

    const anthropic = await collect({
      baseUrl: server.origin,
      apiKey: API_KEY,
      modelName: 'claude-sonnet-4-5',
      providerKey: 'anthropic',
      endpointType: 'anthropic',
      streamEnabled: false,
    });
    expect(anthropic).toEqual([
      { type: 'content', delta: 'Anthropic 回答' },
      {
        type: 'usage',
        usage: { prompt_tokens: 4, completion_tokens: 2, reasoning_tokens: 0, cached_tokens: null },
      },
    ]);

    const responses = await collect({
      baseUrl: `${server.origin}/v1`,
      apiKey: API_KEY,
      modelName: 'gpt-5',
      providerKey: 'openai',
      endpointType: 'openai-responses',
      streamEnabled: false,
    });
    expect(responses[0]).toEqual({ type: 'content', delta: 'Responses 回答' });

    const gemini = await collect({
      baseUrl: server.origin,
      apiKey: API_KEY,
      modelName: 'gemini-2.5-pro',
      providerKey: 'google',
      endpointType: 'gemini',
      streamEnabled: false,
    });
    expect(gemini).toEqual([
      { type: 'content', delta: 'Gemini 回答' },
      {
        type: 'usage',
        usage: { prompt_tokens: 6, completion_tokens: 4, reasoning_tokens: 0, cached_tokens: null },
      },
    ]);

    expect(server.requests.map((item) => item.url)).toEqual([
      '/v1/messages',
      '/v1/responses',
      '/v1beta/models/gemini-2.5-pro:generateContent',
    ]);
  });

  it('keeps custom vs openai auth header difference on openai-chat streaming', async () => {
    const server = await startMock((_req, res) => {
      writeSse(res, [
        { data: { choices: [{ delta: { content: 'ok' } }] } },
        {
          data: {
            choices: [],
            usage: { prompt_tokens: 1, completion_tokens: 1, reasoning_tokens: 0 },
          },
        },
        '[DONE]',
      ]);
    });
    await collect({
      baseUrl: `${server.origin}/v1`,
      apiKey: API_KEY,
      modelName: 'gpt-4o-mini',
      providerKey: 'openai',
    });
    await collect({
      baseUrl: `${server.origin}/v1`,
      apiKey: API_KEY,
      modelName: 'relay-model',
      providerKey: 'custom',
    });
    expect(server.requests[0]?.headers['x-api-key']).toBe(API_KEY);
    expect(server.requests[0]?.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(server.requests[1]?.headers['x-api-key']).toBeUndefined();
    expect(server.requests[1]?.headers.authorization).toBe(`Bearer ${API_KEY}`);
  });

  it('rejects unadapted image endpoints before any network call', async () => {
    let hits = 0;
    const server = await startMock((_req, res) => {
      hits += 1;
      sendJson(res, {});
    });
    const error = await collect({
      baseUrl: server.origin,
      apiKey: API_KEY,
      modelName: 'gpt-image-1',
      providerKey: 'openai',
      endpointType: 'image-gen',
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: 'MODEL_CONFIG_INVALID',
      details: { retryable: false },
    });
    expect(hits).toBe(0);
  });
});
