import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { buildImportUrlRequestHash, createUrlImports } from '@/lib/ingestion/url_import';
import {
  parseIdempotencyKey,
  parseImportUrlInput,
  parseResourceId,
} from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface ImportUrlRouteContext {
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

/** Creates queued server-side webpage fetch jobs for one to ten URLs. */
export async function POST(request: Request, context: ImportUrlRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{kbId}/documents/import-url',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const idempotencyKey = parseIdempotencyKey(request.headers.get('idempotency-key'));
      const { id: rawKbId } = await context.params;
      const kbId = parseResourceId(rawKbId, 'kb_id');
      const rawBody = await parseJsonBody(request);
      const input = parseImportUrlInput(rawBody);
      const requestHash = buildImportUrlRequestHash({
        kbId,
        urls: input.urls,
        selector: input.selector,
        chunkSize: input.params.chunk_size,
        chunkOverlap: input.params.chunk_overlap,
        importParams: input.params,
        duplicatePolicy: input.duplicatePolicy,
      });
      const result = await createUrlImports({
        requestId,
        userId: session.user.id,
        kbId,
        urls: input.urls,
        selector: input.selector ?? null,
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
