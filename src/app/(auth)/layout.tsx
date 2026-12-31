import type { ReactNode } from 'react';
import { AuthAnnouncement } from '@/components/auth/auth_announcement';
import { AuthFooter } from '@/components/auth/auth_footer';
import { AuthThemeSync } from '@/components/auth/auth_theme_sync';
import { getPublicSiteConfigSafe } from '@/lib/site_config/public_page';

export const dynamic = 'force-dynamic';

/** Shared public auth layout: announcement bar, page shell, theme sync and auth footer. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const siteConfig = await getPublicSiteConfigSafe();
  return (
    <>
      <AuthThemeSync />
      {siteConfig.announcement ? <AuthAnnouncement announcement={siteConfig.announcement} /> : null}
      <div className="auth-public-shell">
        {children}
        <AuthFooter icpNumber={siteConfig.icp_number} />
      </div>
    </>
  );
}
