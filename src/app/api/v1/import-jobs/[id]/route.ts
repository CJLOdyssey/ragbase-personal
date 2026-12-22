import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { runApiRoute } from '@/lib/http/api_route';
import { getImportJob } from '@/lib/ingestion/import_jobs';
import { parseResourceId } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface ImportJobRouteContext {
  params: Promise<{ id: string }>;
}

/** Returns one import job status owned by the current user. */
export async function GET(request: Request, context: ImportJobRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/import-jobs/{id}', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const jobId = parseResourceId(id, 'id');
    const job = await getImportJob(session.user.id, jobId);
    return createJsonResponse({ body: job, requestId, setCookies: session.setCookies });
  });
}
