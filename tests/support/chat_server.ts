import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

export interface ChatStreamPlan {
  status?: number;
  deltas?: string[];
  reasoning?: string[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    reasoning_tokens?: number;
  };
  omitUsage?: boolean;
  delayBeforeFirstMs?: number;
  delayBetweenMs?: number;
  failAfterDeltas?: number;
  closeWithoutDone?: boolean;
}

export interface CapturedChatRequest {
  requestIndex: number;
  path: string;
  authorization: string | null;
  body: Record<string, unknown>;
  aborted: boolean;
}

export type ChatServerHandler = (input: {
  body: Record<string, unknown>;
  requestIndex: number;
  attemptIndex: number;
  signal: AbortSignal;
}) => ChatStreamPlan | Promise<ChatStreamPlan>;

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function writeChunk(response: ServerResponse, payload: unknown): boolean {
  if (response.destroyed || response.writableEnded) {
    return false;
  }
  response.write(`data: ${JSON.stringify(payload)}\n\n`);
  return true;
}

export interface TestChatServer {
  port: number;
  baseUrl: string;
  requests: CapturedChatRequest[];
  setHandler(handler: ChatServerHandler): void;
  reset(): void;
  close(): Promise<void>;
}

/**
 * Local real HTTP server speaking the OpenAI-compatible streaming protocol.
 * Used only at the upstream provider boundary in tests.
 */
export async function startTestChatServer(): Promise<TestChatServer> {
  const requests: CapturedChatRequest[] = [];
  let handler: ChatServerHandler = () => ({ deltas: ['默认回答 [1]'] });
  const sockets = new Set<Socket>();

  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      } catch {
        body = {};
      }
      const requestIndex = requests.length;
      const attemptIndex = requests.filter((item) => item.body.model === body.model).length;
      const record: CapturedChatRequest = {
        requestIndex,
        path: request.url ?? '',
        authorization: request.headers.authorization ?? null,
        body,
        aborted: false,
      };
      requests.push(record);
      const abortController = new AbortController();
      response.on('close', () => {
        if (!response.writableEnded) {
          record.aborted = true;
          abortController.abort();
        }
      });

      void (async () => {
        const plan = await handler({
          body,
          requestIndex,
          attemptIndex,
          signal: abortController.signal,
        });
        if (plan.status && plan.status !== 200) {
          response.writeHead(plan.status, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { message: 'synthetic upstream failure' } }));
          return;
        }
        if (plan.delayBeforeFirstMs) {
          await wait(plan.delayBeforeFirstMs, abortController.signal);
          if (abortController.signal.aborted || response.destroyed) {
            record.aborted = true;
            return;
          }
        }
        response.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        let sentDeltas = 0;
        for (const reasoning of plan.reasoning ?? []) {
          if (!writeChunk(response, { choices: [{ delta: { reasoning_content: reasoning } }] })) {
            record.aborted = true;
            return;
          }
          if (plan.delayBetweenMs) {
            await wait(plan.delayBetweenMs, abortController.signal);
          }
        }
        for (const delta of plan.deltas ?? []) {
          if (plan.failAfterDeltas !== undefined && sentDeltas >= plan.failAfterDeltas) {
            await wait(80, abortController.signal);
            response.destroy();
            return;
          }
          if (!writeChunk(response, { choices: [{ delta: { content: delta } }] })) {
            record.aborted = true;
            return;
          }
          sentDeltas += 1;
          if (plan.delayBetweenMs) {
            await wait(plan.delayBetweenMs, abortController.signal);
            if (record.aborted || response.destroyed) {
              return;
            }
          }
        }
        if (plan.failAfterDeltas !== undefined && sentDeltas >= plan.failAfterDeltas) {
          await wait(80, abortController.signal);
          response.destroy();
          return;
        }
        if (plan.closeWithoutDone) {
          response.end();
          return;
        }
        if (!plan.omitUsage) {
          const completionText = (plan.deltas ?? []).join('');
          writeChunk(response, {
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: plan.usage?.prompt_tokens ?? 42,
              completion_tokens:
                plan.usage?.completion_tokens ?? Math.max(1, completionText.length),
              reasoning_tokens: plan.usage?.reasoning_tokens ?? 7,
            },
          });
        } else {
          writeChunk(response, { choices: [{ delta: {}, finish_reason: 'stop' }] });
        }
        if (!response.destroyed && !response.writableEnded) {
          response.write('data: [DONE]\n\n');
          response.end();
        }
      })().catch(() => {
        if (!response.destroyed) {
          response.destroy();
        }
      });
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;

  return {
    port: address.port,
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    setHandler(next: ChatServerHandler) {
      handler = next;
    },
    reset() {
      requests.length = 0;
      handler = () => ({ deltas: ['默认回答 [1]'] });
    },
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
