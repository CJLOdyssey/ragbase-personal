import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getSessionLookup } from '@/lib/auth/session';
import { getDataPageOverview } from '@/lib/data/overview';
import { SettingsDataClient } from './settings_data_client';

export const metadata: Metadata = {
  title: '数据与回收站',
  description: '管理备份与迁移、回收站与账号注销。',
};

export const dynamic = 'force-dynamic';

/** Authenticated data, backup and recycle-bin settings page. */
export default async function SettingsDataPage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }
  const overview = await getDataPageOverview(lookup.user.id);
  return (
    <SettingsDataClient
      accountEmail={lookup.user.email}
      initialStats={overview.stats}
      initialLastBackupAt={overview.last_backup_at}
      initialActiveJob={overview.active_job}
      initialTrash={overview.trash}
      initialKbNames={overview.kb_names}
    />
  );
}
