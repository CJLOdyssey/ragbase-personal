import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { buildReindexRequestHash, createDocumentReindex } from '@/lib/ingestion/reindex';
import {
  parseIdempotencyKey,
  parseReindexDocumentInput,
  parseResourceId,
} from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface DocumentReindexRouteContext {
  params: Promise<{ id: string }>;
}

async function parseOptionalReindexBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === '') {
    return {};
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '请求体不是有效的 JSON',
      status: 400,
    });
  }
  return raw;
}

/** Queues a full document rebuild after hiding old chunks as stale. */
export async function POST(
  request: Request,
  context: DocumentReindexRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/documents/{id}/reindex', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const documentId = parseResourceId(id, 'id');
    const rawBody = await parseOptionalReindexBody(request);
    const input = parseReindexDocumentInput(rawBody);
    const idempotencyKey = parseIdempotencyKey(request.headers.get('idempotency-key'));
    const requestHash = buildReindexRequestHash({
      documentId,
      chunkSize: input.chunk_size,
      chunkOverlap: input.chunk_overlap,
    });
    const result = await createDocumentReindex({
      requestId,
      userId: session.user.id,
      documentId,
      chunkSize: input.chunk_size,
      chunkOverlap: input.chunk_overlap,
      idempotencyKey,
      requestHash,
    });
    return createJsonResponse({
      body: result.job,
      status: 202,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
