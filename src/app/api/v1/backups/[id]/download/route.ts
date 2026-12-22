import { getServerConfig } from '@/lib/config/server';
import { getBackupJobForDownload } from '@/lib/backup/service';
import { createPrivateObjectStorage } from '@/lib/ingestion/storage';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';

export const dynamic = 'force-dynamic';

interface DownloadRouteContext {
  params: Promise<{ id: string }>;
}

/** Streams a completed export object after validating its short-lived signature. */
export async function GET(request: Request, context: DownloadRouteContext): Promise<Response> {
  return runApiRoute('/api/v1/backups/{id}/download', 'GET', request, async () => {
    const { id } = await context.params;
    const jobId = parseResourceId(id, 'id');
    const url = new URL(request.url);
    const expRaw = url.searchParams.get('exp');
    const sig = url.searchParams.get('sig') ?? '';
    const exp = expRaw !== null && /^\d{1,12}$/.test(expRaw) ? Number(expRaw) : -1;
    const { row, key } = await getBackupJobForDownload(jobId, exp, sig);
    const storage = createPrivateObjectStorage(getServerConfig());
    const body = await storage.getObject(key);
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="ragbase-backup-${row.id}.json"`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });
}
