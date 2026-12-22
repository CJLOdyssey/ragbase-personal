import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { createBackupExportJob, listBackupJobs } from '@/lib/backup/service';
import { parseBackupListQuery, parseCreateBackupExportBody } from '@/lib/backup/validation';
import { runApiRoute } from '@/lib/http/api_route';
import { parseIdempotencyKey } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

/** Lists the current user's backup jobs with fresh short-lived download URLs. */
export async function GET(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/backups', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const query = parseBackupListQuery(new URL(request.url));
    const result = await listBackupJobs({ userId: session.user.id, ...query });
    return createJsonResponse({ body: result, requestId, setCookies: session.setCookies });
  });
}

/** Creates an asynchronous export job (optionally AES-256-GCM encrypted). */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/backups', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const idempotencyKey = parseIdempotencyKey(request.headers.get('idempotency-key'));
    const rawBody = await parseJsonBody(request, z.unknown());
    const parsed = parseCreateBackupExportBody(rawBody);
    const result = await createBackupExportJob({
      userId: session.user.id,
      request: parsed,
      idempotencyKey,
      requestId,
    });
    return createJsonResponse({
      body: result.job,
      status: 202,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
