import 'server-only';
import type { Metadata } from 'next';
import { getPublicSiteConfig } from './service';
import {
  isAllowedSiteAssetUrl,
  parseSiteConfigView,
  type SiteConfigView,
} from '@/lib/ui/site_config';

/** Loads public site configuration with safe defaults for unauthenticated pages. */
export async function getPublicSiteConfigSafe(): Promise<SiteConfigView> {
  try {
    return parseSiteConfigView(await getPublicSiteConfig());
  } catch {
    return parseSiteConfigView(null);
  }
}

const DEFAULT_PUBLIC_FAVICON_URL = '/assets/logo/default_favicon.svg';

/** Builds metadata with the configured favicon, falling back to the tracked RagBase icon. */
export function buildPublicPageMetadata(config: SiteConfigView, title: string): Metadata {
  const favicon =
    config.favicon_url && isAllowedSiteAssetUrl(config.favicon_url)
      ? config.favicon_url
      : DEFAULT_PUBLIC_FAVICON_URL;
  const type = favicon.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : undefined;
  return {
    title: `${title} · ${config.site_name}`,
    icons: { icon: [{ url: favicon, ...(type ? { type } : {}) }] },
  };
}
