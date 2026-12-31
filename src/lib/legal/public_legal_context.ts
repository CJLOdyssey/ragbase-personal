import { headers } from 'next/headers';
import { getSessionLookup } from '@/lib/auth/session';
import { getGeneralSettings } from '@/lib/settings/general';

/**
 * Resolves public legal-page navigation (logged-in users return to /about,
 * guests to /login) and the optional stored theme. Failures fall back to the
 * guest/light experience instead of blocking the public document.
 */
export async function getPublicLegalContext(): Promise<{
  loggedIn: boolean;
  theme: 'light' | 'dark' | null;
}> {
  try {
    const requestHeaders = new Headers(await headers());
    const lookup = await getSessionLookup(
      new Request('http://internal.local/', { headers: requestHeaders }),
    );
    if (!lookup.user) {
      return { loggedIn: false, theme: null };
    }
    try {
      const settings = await getGeneralSettings(lookup.user.id);
      return { loggedIn: true, theme: settings.theme === 'dark' ? 'dark' : 'light' };
    } catch {
      return { loggedIn: true, theme: null };
    }
  } catch {
    return { loggedIn: false, theme: null };
  }
}
