import 'server-only';
import { AppError, toErrorResponse } from '@/lib/errors/app_error';
import { resolveRequestId } from '@/lib/http/request_id';
import { getLogger } from '@/lib/logger';

export interface ApiRouteContext {
  request: Request;
  requestId: string;
}

/**
 * Shared route wrapper adding request IDs, no-store caching, access logging
 * and safe error mapping without ever logging request bodies or secrets.
 */
export async function runApiRoute(
  route: string,
  method: string,
  request: Request,
  handler: (context: ApiRouteContext) => Promise<Response>,
): Promise<Response> {
  const startedAt = performance.now();
  const requestId = resolveRequestId(request.headers.get('x-request-id'));

  try {
    const response = await handler({ request, requestId });
    const headers = new Headers(response.headers);
    headers.set('x-request-id', requestId);
    if (!headers.has('cache-control')) {
      headers.set('cache-control', 'no-store');
    }
    const body = response.status === 204 || response.status === 304 ? null : response.body;
    const finalResponse = new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    getLogger().info({
      event: 'http.request',
      msg: 'api request completed',
      request_id: requestId,
      route,
      method,
      status: finalResponse.status,
      latency_ms: Math.round(performance.now() - startedAt),
    });
    return finalResponse;
  } catch (error) {
    const mapped = toErrorResponse(error, requestId);
    const errorHeaders: Record<string, string> = {
      'cache-control': 'no-store',
      'x-request-id': requestId,
    };
    if (error instanceof AppError && error.headers) {
      Object.assign(errorHeaders, error.headers);
    }
    const logPayload = {
      event: 'http.request_failed',
      msg: 'api request failed',
      request_id: requestId,
      route,
      method,
      status: mapped.status,
      error_code: mapped.body.error.code,
      latency_ms: Math.round(performance.now() - startedAt),
    };
    try {
      if (mapped.status >= 500) {
        getLogger().error(logPayload);
      } else {
        getLogger().warn(logPayload);
      }
    } catch {
      // Logging infrastructure failure must not replace the safe error response.
    }
    return Response.json(mapped.body, {
      status: mapped.status,
      headers: errorHeaders,
    });
  }
}
