import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedEmbeddingRequest {
  path: string | undefined;
  authorization: string | undefined;
  body: {
    model?: string;
    input?: string[];
    dimensions?: number;
  };
}

export interface TestEmbeddingServer {
  baseUrl: string;
  requests: RecordedEmbeddingRequest[];
  setFailCount(count: number): void;
  setMaxBatch(max: number | null): void;
  setMode(mode: 'ok' | 'fail' | 'hold'): void;
  waitForHoldStart(timeoutMs?: number): Promise<void>;
  waitForHoldAbort(timeoutMs?: number): Promise<void>;
  reset(): void;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function vector(seed: number): number[] {
  return Array.from({ length: 2048 }, (_, index) => ((index + seed) % 7) / 10);
}

/** Real local HTTP OpenAI-compatible embedding server for integration tests. */
export async function startTestEmbeddingServer(): Promise<TestEmbeddingServer> {
  const requests: RecordedEmbeddingRequest[] = [];
  let mode: 'ok' | 'hold' = 'ok';
  let failRemaining = 0;
  let failAlways = false;
  let maxBatch: number | null = null;
  let holdStarted = false;
  let holdAborted = false;
  let holdStartWaiters: Array<() => void> = [];
  let holdAbortWaiters: Array<() => void> = [];

  const notifyHoldStart = () => {
    holdStarted = true;
    for (const waiter of holdStartWaiters) {
      waiter();
    }
    holdStartWaiters = [];
  };
  const notifyHoldAbort = () => {
    holdAborted = true;
    for (const waiter of holdAbortWaiters) {
      waiter();
    }
    holdAbortWaiters = [];
  };

  const server: Server = createServer((req, res) => {
    void readBody(req)
      .then((raw) => {
        const body = JSON.parse(raw) as RecordedEmbeddingRequest['body'];
        requests.push({
          path: req.url,
          authorization: req.headers.authorization,
          body,
        });
        if (mode === 'hold') {
          notifyHoldStart();
          res.on('close', () => {
            if (!res.writableEnded) {
              notifyHoldAbort();
            }
          });
          return;
        }
        if (failAlways || failRemaining > 0) {
          if (!failAlways) {
            failRemaining -= 1;
          }
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: { message: 'synthetic upstream failure secret body' } }));
          return;
        }
        const inputs = Array.isArray(body.input) ? body.input : [];
        if (maxBatch !== null && inputs.length > maxBatch) {
          res.statusCode = 413;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: { message: 'batch too large' } }));
          return;
        }
        const data = inputs.map((_text, index) => ({ index, embedding: vector(index) }));
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data }));
      })
      .catch(() => {
        if (!res.headersSent) {
          res.statusCode = 400;
        }
        if (!res.writableEnded) {
          res.end();
        }
      });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;

  function wait(flag: () => boolean, waiters: Array<() => void>, timeoutMs: number): Promise<void> {
    if (flag()) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for embedding server state')),
        timeoutMs,
      );
      waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    setFailCount(count) {
      mode = 'ok';
      failAlways = false;
      failRemaining = count;
    },
    setMaxBatch(max) {
      maxBatch = max;
    },
    setMode(next) {
      if (next === 'fail') {
        mode = 'ok';
        failAlways = true;
        failRemaining = 0;
      } else {
        mode = next;
        failAlways = false;
        failRemaining = 0;
      }
    },
    waitForHoldStart(timeoutMs = 15_000) {
      return wait(() => holdStarted, holdStartWaiters, timeoutMs);
    },
    waitForHoldAbort(timeoutMs = 15_000) {
      return wait(() => holdAborted, holdAbortWaiters, timeoutMs);
    },
    reset() {
      requests.length = 0;
      mode = 'ok';
      failRemaining = 0;
      failAlways = false;
      maxBatch = null;
      holdStarted = false;
      holdAborted = false;
      holdStartWaiters = [];
      holdAbortWaiters = [];
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
