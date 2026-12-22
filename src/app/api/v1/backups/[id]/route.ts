import { createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getBackupJob } from '@/lib/backup/service';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';

export const dynamic = 'force-dynamic';

interface BackupJobRouteContext {
  params: Promise<{ id: string }>;
}

/** Returns one owned backup job, including a fresh signed URL when export is ready. */
export async function GET(request: Request, context: BackupJobRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/backups/{id}', 'GET', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    const { id } = await context.params;
    const jobId = parseResourceId(id, 'id');
    const job = await getBackupJob(session.user.id, jobId);
    return createJsonResponse({ body: job, requestId, setCookies: session.setCookies });
  });
}
