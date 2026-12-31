import { redirect } from 'next/navigation';

/** Legacy `/settings/general` alias now resolves to the preferences page. */
export default function LegacySettingsGeneralPage() {
  redirect('/settings/preferences');
}
