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

/** Builds metadata with the configured favicon when it is a safe asset URL. */
export function buildPublicPageMetadata(config: SiteConfigView, title: string): Metadata {
  const favicon =
    config.favicon_url && isAllowedSiteAssetUrl(config.favicon_url) ? config.favicon_url : null;
  return {
    title: `${title} · ${config.site_name}`,
    icons: favicon ? { icon: [{ url: favicon }] } : undefined,
  };
}
