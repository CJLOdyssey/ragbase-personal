import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { restoreDocumentIndexVersion } from '@/lib/ingestion/index_versions';
import { parseResourceId } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface DocumentIndexVersionRestoreRouteContext {
  params: Promise<{ id: string; version: string }>;
}

function parseVersionNo(raw: string): number {
  if (!/^[1-9]\d{0,8}$/.test(raw)) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '索引版本号必须为正整数',
      status: 400,
      details: { issues: [{ field: 'version', message: '索引版本号必须为正整数' }] },
    });
  }
  return Number(raw);
}

/** Restores the document index to one historical snapshot (atomic, audited). */
export async function POST(
  request: Request,
  context: DocumentIndexVersionRestoreRouteContext,
): Promise<Response> {
  return runApiRoute(
    '/api/v1/documents/{id}/index-versions/{version}/restore',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id, version } = await context.params;
      const documentId = parseResourceId(id, 'id');
      const versionNo = parseVersionNo(version);
      const result = await restoreDocumentIndexVersion({
        requestId,
        userId: session.user.id,
        documentId,
        versionNo,
      });
      return createJsonResponse({
        body: result,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
