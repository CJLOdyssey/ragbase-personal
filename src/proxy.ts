import { NextResponse, type NextRequest } from 'next/server';

/**
 * Exposes the current pathname to server layouts via a request header so the
 * protected layout can build `/login?next=...` without trusting client input.
 */
export function proxy(request: NextRequest): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', request.nextUrl.pathname);
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|assets/).*)'],
};
