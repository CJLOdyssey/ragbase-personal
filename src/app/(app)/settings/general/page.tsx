import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getSessionLookup } from '@/lib/auth/session';
import { listMemories } from '@/lib/memory/service';
import { getGeneralSettings } from '@/lib/settings/general';
import { getTrashOverview } from '@/lib/trash/service';
import { SettingsGeneralClient } from './settings_general_client';

export const metadata: Metadata = {
  title: '设置',
  description: '管理界面偏好、长期记忆与本地数据。',
};

export const dynamic = 'force-dynamic';

/** Authenticated general settings page backed by the real settings API. */
export default async function SettingsGeneralPage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }
  const [settings, memories, trash] = await Promise.all([
    getGeneralSettings(lookup.user.id),
    listMemories(lookup.user.id),
    getTrashOverview(lookup.user.id),
  ]);
  return (
    <SettingsGeneralClient
      initialSettings={settings}
      memoryCount={memories.length}
      trashCount={trash.counts.total}
    />
  );
}
