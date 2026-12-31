import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getSessionLookup } from '@/lib/auth/session';
import { getAccountProfile } from '@/lib/settings/account';
import { getGeneralSettings } from '@/lib/settings/general';
import { SettingsAccountClient } from './settings_account_client';

export const metadata: Metadata = {
  title: '设置',
  description: '管理头像、用户名、邮箱与登录密码。',
};

export const dynamic = 'force-dynamic';

/** Authenticated account settings page (settings center v7) backed by real profile APIs. */
export default async function SettingsAccountPage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }
  const [profile, settings] = await Promise.all([
    getAccountProfile(lookup.user),
    getGeneralSettings(lookup.user.id),
  ]);
  return <SettingsAccountClient initialProfile={profile} language={settings.language} />;
}
