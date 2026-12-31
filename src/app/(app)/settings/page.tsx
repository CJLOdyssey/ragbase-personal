import { redirect } from 'next/navigation';

/** Compatibility entry: `/settings` opens the account page per the locked prototype. */
export default function SettingsIndexPage() {
  redirect('/settings/account');
}
