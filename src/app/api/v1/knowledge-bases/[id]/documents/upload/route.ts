import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { validateUploadBuffer } from '@/lib/ingestion/file_validation';
import { buildUploadRequestHash, createDocumentUploads } from '@/lib/ingestion/upload';
import { parseIdempotencyKey, parseResourceId, parseUploadForm } from '@/lib/ingestion/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

const MULTIPART_OVERHEAD_BYTES = 1024 * 1024;

interface UploadRouteContext {
  params: Promise<{ id: string }>;
}

/** Validates and uploads one to five files, creating queued import jobs. */
export async function POST(request: Request, context: UploadRouteContext): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{kbId}/documents/upload',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const idempotencyKey = parseIdempotencyKey(request.headers.get('idempotency-key'));
      const { id: rawKbId } = await context.params;
      const kbId = parseResourceId(rawKbId, 'kb_id');
      const config = getServerConfig();

      const maxRequestBytes =
        config.quota.maxFilesPerImport * config.quota.maxFileMb * 1024 * 1024 +
        MULTIPART_OVERHEAD_BYTES;
      const contentLengthHeader = request.headers.get('content-length');
      if (contentLengthHeader !== null) {
        const contentLength = Number(contentLengthHeader);
        if (Number.isFinite(contentLength) && contentLength > maxRequestBytes) {
          throw new AppError({
            code: 'DOCUMENT_TOO_LARGE',
            message: '单次上传请求超过大小限制',
            status: 413,
            details: {
              resource: 'request_size',
              limit_bytes: maxRequestBytes,
              size_bytes: contentLength,
            },
          });
        }
      }

      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        throw new AppError({
          code: 'VALIDATION_FAILED',
          message: '请使用 multipart/form-data 上传文件',
          status: 400,
        });
      }
      const parsed = parseUploadForm(form, {
        maxFilesPerImport: config.quota.maxFilesPerImport,
        defaultChunkSize: config.rag.chunkSize,
        defaultChunkOverlap: config.rag.chunkOverlap,
      });
      const maxFileBytes = config.quota.maxFileMb * 1024 * 1024;
      const maxImageBytes = config.quota.maxImageMb * 1024 * 1024;
      const files = [];
      for (const file of parsed.files) {
        const buffer = Buffer.from(await file.arrayBuffer());
        files.push(
          validateUploadBuffer({
            name: file.name,
            buffer,
            limits: { maxFileBytes, maxImageBytes },
          }),
        );
      }
      const requestHash = buildUploadRequestHash({
        kbId,
        collectionId: parsed.collection_id,
        chunkSize: parsed.chunk_size,
        chunkOverlap: parsed.chunk_overlap,
        importParams: parsed.params,
        duplicatePolicy: parsed.duplicate_policy,
        files,
      });
      const result = await createDocumentUploads({
        requestId,
        userId: session.user.id,
        kbId,
        files,
        collectionId: parsed.collection_id,
        chunkSize: parsed.chunk_size,
        chunkOverlap: parsed.chunk_overlap,
        importParams: parsed.params,
        duplicatePolicy: parsed.duplicate_policy,
        idempotencyKey,
        requestHash,
      });
      getLogger().info({
        event: 'document.upload_accepted',
        msg: 'documents uploaded and import jobs queued',
        request_id: requestId,
        actor_user_id: session.user.id,
        kb_id: kbId,
        duplicate_policy: parsed.duplicate_policy,
        job_count: result.jobs.length,
        skipped_count: result.skipped.length,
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
