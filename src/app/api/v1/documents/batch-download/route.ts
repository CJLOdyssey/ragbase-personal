import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getLogger } from '@/lib/logger';
import {
  buildDocumentArchiveZip,
  consumeDocumentArchiveTicket,
  createDocumentArchiveTicket,
} from '@/lib/ingestion/archive_download';
import { formatDocumentArchiveFilename } from '@/lib/ingestion/archive_path';
import {
  parseBatchDocumentDownloadInput,
  parseDocumentArchiveTicketQuery,
} from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

function contentDisposition(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** Issues a short-lived one-time ticket for batch original-file archive download. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/documents/batch-download', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const rawBody = await parseJsonBody(request, z.unknown());
    const input = parseBatchDocumentDownloadInput(rawBody);
    const result = await createDocumentArchiveTicket(session.user.id, input.ids);
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}

/** Streams the store-only ZIP for a valid one-time ticket owned by the current user. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/documents/batch-download', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const ticket = parseDocumentArchiveTicketQuery(new URL(request.url));
    const payload = await consumeDocumentArchiveTicket(session.user.id, ticket);
    const zip = await buildDocumentArchiveZip(payload);
    const filename = formatDocumentArchiveFilename(payload.kb_name);
    getLogger().info({
      event: 'document.archive_download',
      msg: 'document archive downloaded',
      request_id: requestId,
      actor_user_id: session.user.id,
      file_count: payload.files.length,
      archive_bytes: zip.length,
    });
    return new Response(new Uint8Array(zip), {
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': contentDisposition(filename),
        'content-length': String(zip.length),
        'cache-control': 'no-store, no-transform',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'SAMEORIGIN',
        'referrer-policy': 'no-referrer',
      },
    });
  });
}
