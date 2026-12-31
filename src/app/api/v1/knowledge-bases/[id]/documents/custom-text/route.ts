import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { buildCustomTextRequestHash, createCustomTextImport } from '@/lib/ingestion/custom_text';
import {
  parseCustomTextInput,
  parseIdempotencyKey,
  parseResourceId,
} from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface CustomTextRouteContext {
  params: Promise<{ id: string }>;
}

async function parseJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '请求体不是有效的 JSON',
      status: 400,
    });
  }
}

/** Creates one queued custom-text import job backed by a virtual document. */
export async function POST(request: Request, context: CustomTextRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{kbId}/documents/custom-text',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const idempotencyKey = parseIdempotencyKey(request.headers.get('idempotency-key'));
      const { id: rawKbId } = await context.params;
      const kbId = parseResourceId(rawKbId, 'kb_id');
      const input = parseCustomTextInput(await parseJsonBody(request));
      const requestHash = buildCustomTextRequestHash({
        kbId,
        name: input.name,
        text: input.text,
        chunkSize: input.params.chunk_size,
        chunkOverlap: input.params.chunk_overlap,
        importParams: input.params,
        duplicatePolicy: input.duplicatePolicy,
      });
      const result = await createCustomTextImport({
        requestId,
        userId: session.user.id,
        kbId,
        name: input.name,
        text: input.text,
        chunkSize: input.params.chunk_size,
        chunkOverlap: input.params.chunk_overlap,
        importParams: input.params,
        duplicatePolicy: input.duplicatePolicy,
        idempotencyKey,
        requestHash,
      });
      return createJsonResponse({
        body: result,
        status: 202,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
