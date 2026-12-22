/**
 * Next.js instrumentation hook: validates server environment at web startup.
 *
 * Throws on invalid configuration so the process fails before serving
 * requests instead of discovering missing secrets during a user operation.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { getServerConfig } = await import('@/lib/config/server');
    getServerConfig();
  }
}
