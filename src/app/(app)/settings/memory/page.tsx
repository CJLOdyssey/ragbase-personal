import { redirect } from 'next/navigation';

/** Long-term memory page was removed; legacy links fall back to the account page. */
export default function LegacySettingsMemoryPage() {
  redirect('/settings/account');
}
