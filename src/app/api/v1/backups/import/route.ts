import { assertWriteOrigin, createJsonResponse } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { decodeBackupFile } from '@/lib/backup/crypto';
import { createBackupImportJob } from '@/lib/backup/service';
import { parseImportBackupForm } from '@/lib/backup/validation';
import { runApiRoute } from '@/lib/http/api_route';
import { parseIdempotencyKey } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

/**
 * Validates an uploaded backup synchronously (so wrong passwords/corrupt files
 * fail without touching data), then queues the transactional import worker.
 */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/backups/import', 'POST', request, async ({ requestId }) => {
    const session = await requireAuthenticatedUser(request);
    assertWriteOrigin(request, { requireExplicit: true });
    const idempotencyKey = parseIdempotencyKey(request.headers.get('idempotency-key'));
    const form = await parseImportBackupForm(request);
    const decoded = await decodeBackupFile(form.fileBuffer, form.password);
    const result = await createBackupImportJob({
      userId: session.user.id,
      fileBuffer: form.fileBuffer,
      originalFileName: form.file.name,
      encryption: decoded.encryption,
      password: form.password,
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
