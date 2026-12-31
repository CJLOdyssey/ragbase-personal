import { redirect } from 'next/navigation';

/**
 * Compatibility placeholder until the v7 account page batch lands: keep the
 * account menu entry usable without reviving the removed settings sub-pages.
 */
export default function SettingsAccountPage() {
  redirect('/settings/preferences');
}
