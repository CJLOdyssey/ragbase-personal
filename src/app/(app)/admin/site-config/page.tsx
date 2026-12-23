import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { Icon } from '@/components/icons';
import { getSessionLookup } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { isAuthorizedAdmin } from '@/lib/site_config/admin';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import { parseSiteConfigView } from '@/lib/ui/site_config';
import { SiteConfigAdminClient } from './site_config_client';

export const metadata: Metadata = {
  title: '站点配置',
  description: '管理站点品牌、公开合规信息与全站公告。',
};

export const dynamic = 'force-dynamic';

/** Admin-only site configuration page; re-checks role and current allowlist server-side. */
export default async function AdminSiteConfigPage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }
  const canAdmin = isAuthorizedAdmin(lookup.user, getServerConfig().adminEmails);
  if (!canAdmin) {
    return (
      <div className="page-shell fg-ai-page-shell">
        <div className="page-shell__panel">
          <div className="rag-admin-forbidden">
            <div className="rag-admin-forbidden-icon" aria-hidden="true">
              <Icon name="lock" size={22} />
            </div>
            <h1>无权限访问</h1>
            <p>
              站点配置仅对当前管理员开放。若你认为这是误判，请确认登录邮箱仍在服务端的{' '}
              <code>ADMIN_EMAILS</code> 清单中。
            </p>
            <Link className="btn btn-primary" href="/">
              返回对话
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const config = parseSiteConfigView(await getPublicSiteConfig());
  return <SiteConfigAdminClient initialConfig={config} adminEmail={lookup.user.email} />;
}
