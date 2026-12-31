import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getSessionLookup } from '@/lib/auth/session';
import { getGeneralSettings } from '@/lib/settings/general';
import { SettingsPreferencesClient } from './settings_preferences_client';

export const metadata: Metadata = {
  title: '设置',
  description: '调整界面主题、对话字号、语言、时区与发送方式。',
};

export const dynamic = 'force-dynamic';

/** Authenticated preferences page (settings center v7) backed by real settings APIs. */
export default async function SettingsPreferencesPage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }
  const settings = await getGeneralSettings(lookup.user.id);
  return <SettingsPreferencesClient initialSettings={settings} />;
}
