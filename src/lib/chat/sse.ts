import 'server-only';

export const SSE_DONE_FRAME = 'data: [DONE]\n\n';

export type ChatSseEventName = 'meta' | 'retrieval' | 'delta' | 'done' | 'error';

export function formatSseEvent(event: ChatSseEventName, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function encodeSseDone(): Uint8Array {
  return new TextEncoder().encode(SSE_DONE_FRAME);
}

/** Headers prevent proxy buffering while preserving no-transform streaming semantics. */
export function createSseResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
