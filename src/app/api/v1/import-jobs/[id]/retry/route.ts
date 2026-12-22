import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { retryImportJob } from '@/lib/ingestion/import_jobs';
import { parseResourceId } from '@/lib/ingestion/validation';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

interface ImportJobRouteContext {
  params: Promise<{ id: string }>;
}

/** Re-queues a failed or cancelled import job without creating duplicate documents. */
export async function POST(request: Request, context: ImportJobRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/import-jobs/{id}/retry', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const { id } = await context.params;
    const jobId = parseResourceId(id, 'id');
    const job = await retryImportJob(session.user.id, jobId);
    getLogger().info({
      event: 'import.retry_accepted',
      msg: 'import retry request accepted',
      request_id: requestId,
      actor_user_id: session.user.id,
      job_id: job.id,
      document_id: job.document_id,
    });
    return createJsonResponse({
      body: job,
      status: 202,
      requestId,
      setCookies: session.setCookies,
    });
  });
}
