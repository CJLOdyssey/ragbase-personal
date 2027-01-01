import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { createChunk, createImageChunks, listDocumentChunks } from '@/lib/ingestion/chunks';
import { validateUploadBuffer } from '@/lib/ingestion/file_validation';
import {
  parseChunkListQuery,
  parseCreateChunkInput,
  parseResourceId,
} from '@/lib/ingestion/validation';
import { MAX_CHUNK_IMAGE_FILES } from '@/lib/shared/chunk_limits';

export const dynamic = 'force-dynamic';

interface DocumentChunksRouteContext {
  params: Promise<{ id: string }>;
}

/** Lists non-deleted chunks for one accessible document ordered by chunk_index. */
export async function GET(
  request: Request,
  context: DocumentChunksRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/documents/{id}/chunks', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const documentId = parseResourceId(id, 'id');
    const query = parseChunkListQuery(new URL(request.url));
    const result = await listDocumentChunks(session.user.id, documentId, query);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}

/** Creates one data chunk (JSON) or appends images to an image document (multipart). */
export async function POST(
  request: Request,
  context: DocumentChunksRouteContext,
): Promise<Response> {
  return runApiRoute('/api/v1/documents/{id}/chunks', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const documentId = parseResourceId(id, 'id');
    const contentType = request.headers.get('content-type') ?? '';
    if (contentType.toLowerCase().includes('multipart/form-data')) {
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          message: '请使用 multipart/form-data 上传图片',
          status: 400,
        });
      }
      const entries = form.getAll('files').filter((entry): entry is File => entry instanceof File);
      if (entries.length === 0) {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          message: '请至少选择一张图片',
          status: 400,
        });
      }
      if (entries.length > MAX_CHUNK_IMAGE_FILES) {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          message: `单次最多新增 ${MAX_CHUNK_IMAGE_FILES} 张图片`,
          status: 400,
        });
      }
      const config = getServerConfig();
      const limits = {
        maxFileBytes: config.quota.maxFileMb * 1024 * 1024,
        maxImageBytes: config.quota.maxImageMb * 1024 * 1024,
      };
      const files = [];
      for (const entry of entries) {
        const buffer = Buffer.from(await entry.arrayBuffer());
        const validated = validateUploadBuffer({ name: entry.name, buffer, limits });
        if (validated.docType !== 'image') {
          throw new AppError({
            code: 'VALIDATION_FAILED',
            message: '仅支持 jpg/jpeg/png 图片文件',
            status: 400,
            details: { field: 'files', name: validated.name },
          });
        }
        files.push(validated);
      }
      const result = await createImageChunks({
        userId: session.user.id,
        documentId,
        files,
      });
      return createJsonResponse({
        body: result,
        status: 201,
        requestId,
        setCookies: session.setCookies,
      });
    }
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseCreateChunkInput(rawBody);
    const result = await createChunk({ userId: session.user.id, documentId }, input);
    return createJsonResponse({
      body: result,
      status: 201,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
