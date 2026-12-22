import { APP_VERSION } from '@/lib/app_metadata';
import { toErrorResponse } from '@/lib/errors/app_error';
import { resolveRequestId } from '@/lib/http/request_id';
import { getLogger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

/**
 * Public liveness endpoint.
 *
 * Returns the contract health body with a propagated request ID and emits one
 * structured access log. Configuration or logger failures become a generic
 * error response without exposing secrets.
 */
export async function GET(request: Request): Promise<Response> {
  const startedAt = performance.now();
  const requestId = resolveRequestId(request.headers.get('x-request-id'));

  try {
    const body = { status: 'ok', version: APP_VERSION };
    const response = Response.json(body, {
      status: 200,
      headers: {
        'cache-control': 'no-store',
        'x-request-id': requestId,
      },
    });
    getLogger().info({
      event: 'http.request',
      msg: 'health check',
      request_id: requestId,
      route: '/api/v1/health',
      method: 'GET',
      status: 200,
      latency_ms: Math.round(performance.now() - startedAt),
    });
    return response;
  } catch (error) {
    const mapped = toErrorResponse(error, requestId);
    try {
      getLogger().error({
        event: 'http.request_failed',
        msg: 'health check failed',
        request_id: requestId,
        route: '/api/v1/health',
        method: 'GET',
        status: mapped.status,
        error_code: mapped.body.error.code,
        latency_ms: Math.round(performance.now() - startedAt),
      });
    } catch {
      // Logging is unavailable when configuration itself failed; the error response is still safe.
    }
    return Response.json(mapped.body, {
      status: mapped.status,
      headers: {
        'cache-control': 'no-store',
        'x-request-id': requestId,
      },
    });
  }
}
