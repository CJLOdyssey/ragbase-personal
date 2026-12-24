import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/app_shell';
import { ToastProvider } from '@/components/ui/toast';
import { APP_VERSION } from '@/lib/app_metadata';
import { getSessionLookup } from '@/lib/auth/session';
import { listChatSessions } from '@/lib/chat/service';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import { isAuthorizedAdmin } from '@/lib/site_config/admin';
import { getServerConfig } from '@/lib/config/server';
import { getGeneralSettings } from '@/lib/settings/general';
import { safeNextPath } from '@/lib/ui/routes';

/** Server-side auth guard and real data loader for the protected app shell. */
export default async function ProtectedAppLayout({ children }: { children: ReactNode }) {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    const currentPath = requestHeaders.get('x-pathname') ?? '/';
    const nextPath = safeNextPath(currentPath);
    redirect(nextPath === '/' ? '/login' : `/login?next=${encodeURIComponent(nextPath)}`);
  }

  const [settings, siteConfig, sessionPage] = await Promise.all([
    getGeneralSettings(lookup.user.id),
    getPublicSiteConfig(),
    listChatSessions(lookup.user.id, { page: 1, page_size: 20 }),
  ]);

  return (
    <ToastProvider>
      <AppShell
        user={{
          id: lookup.user.id,
          email: lookup.user.email,
          display_name: lookup.user.displayName ?? lookup.user.email,
          role: isAuthorizedAdmin(lookup.user, getServerConfig().adminEmails) ? 'admin' : 'user',
        }}
        sessions={sessionPage.items.map((session) => ({
          id: session.id,
          title: session.title,
          updated_at: session.updated_at,
        }))}
        siteConfig={{
          site_name: siteConfig.site_name,
          logo_url: siteConfig.logo_url,
        }}
        theme={settings.theme}
        fontSize={settings.font_size}
        reduceMotion={settings.reduce_motion}
        versionLabel={APP_VERSION}
        todayIso={new Date().toISOString()}
      >
        {children}
      </AppShell>
    </ToastProvider>
  );
}
