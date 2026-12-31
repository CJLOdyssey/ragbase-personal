import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getSessionLookup } from '@/lib/auth/session';
import { getDataPageOverview } from '@/lib/data/overview';
import { getGeneralSettings } from '@/lib/settings/general';
import { SettingsDataClient } from './settings_data_client';

export const metadata: Metadata = {
  title: '设置',
  description: '管理备份与迁移、回收站与账号注销。',
};

export const dynamic = 'force-dynamic';

/** Authenticated data & privacy settings page (settings center v7). */
export default async function SettingsDataPage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }
  const [settings, overview] = await Promise.all([
    getGeneralSettings(lookup.user.id),
    getDataPageOverview(lookup.user.id),
  ]);
  return (
    <SettingsDataClient
      language={settings.language}
      accountEmail={lookup.user.email}
      initialTrash={overview.trash}
      initialActiveJob={overview.active_job}
      nowIso={new Date().toISOString()}
    />
  );
}
