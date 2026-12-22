import 'server-only';
import { eq } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { auditLogs, siteConfig } from '@/lib/db/schema';
import type { SiteConfigPatch, SiteConfigDto } from './validation';

type SiteConfigRow = typeof siteConfig.$inferSelect;

export interface SiteConfigUploadMetadata {
  format: 'png' | 'jpeg' | 'webp' | 'svg';
  contentType: string;
  size: number;
  width: number | null;
  height: number | null;
  storage_key: string;
}

export function toSiteConfigDto(row: SiteConfigRow): SiteConfigDto {
  return {
    site_name: row.siteName,
    logo_url: row.logoUrl,
    favicon_url: row.faviconUrl,
    icp_number: row.icpNumber,
    privacy_policy_url: row.privacyPolicyUrl,
    terms_url: row.termsUrl,
    announcement: row.announcement,
  };
}

function defaultSiteConfigValues() {
  const config = getServerConfig();
  return {
    id: 1,
    siteName: config.appName,
    logoUrl: config.site.logoUrl,
    faviconUrl: config.site.faviconUrl,
    icpNumber: null,
    privacyPolicyUrl: null,
    termsUrl: null,
    announcement: null,
  };
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

async function selectOrCreateSiteConfig(tx: Transaction): Promise<SiteConfigRow> {
  const [existing] = await tx
    .select()
    .from(siteConfig)
    .where(eq(siteConfig.id, 1))
    .limit(1)
    .for('update');
  if (existing) {
    return existing;
  }
  await tx.insert(siteConfig).values(defaultSiteConfigValues()).onConflictDoNothing();
  const [created] = await tx
    .select()
    .from(siteConfig)
    .where(eq(siteConfig.id, 1))
    .limit(1)
    .for('update');
  if (!created) {
    throw new Error('Failed to initialize site configuration row');
  }
  return created;
}

/**
 * Returns the single public site configuration row, creating documented
 * defaults from server configuration on first access.
 */
export async function getPublicSiteConfig(): Promise<SiteConfigDto> {
  const db = getDb();
  const row = await db.transaction(async (tx) => selectOrCreateSiteConfig(tx));
  return toSiteConfigDto(row);
}

function diffFields(before: SiteConfigDto, after: SiteConfigDto): string[] {
  const changed: string[] = [];
  for (const key of Object.keys(after) as (keyof SiteConfigDto)[]) {
    if (before[key] !== after[key]) {
      changed.push(key);
    }
  }
  return changed;
}

/**
 * Applies an admin-validated PATCH atomically with its audit record.
 *
 * The row is locked during read-modify-write so concurrent admins cannot lose
 * updates, and `audit_logs` stores the complete before/after public config.
 */
export async function updateSiteConfig(input: {
  patch: SiteConfigPatch;
  actorUserId: string;
  ipHash: string | null;
}): Promise<{ config: SiteConfigDto; changedFields: string[] }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const existing = await selectOrCreateSiteConfig(tx);
    const before = toSiteConfigDto(existing);
    const after: SiteConfigDto = { ...before, ...input.patch };
    const changedFields = diffFields(before, after);
    const [updated] = await tx
      .update(siteConfig)
      .set({
        siteName: after.site_name,
        logoUrl: after.logo_url,
        faviconUrl: after.favicon_url,
        icpNumber: after.icp_number,
        privacyPolicyUrl: after.privacy_policy_url,
        termsUrl: after.terms_url,
        announcement: after.announcement,
        updatedBy: input.actorUserId,
      })
      .where(eq(siteConfig.id, 1))
      .returning();
    if (!updated) {
      throw new Error('Failed to update site configuration');
    }
    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: 'site_config.update',
      resourceType: 'site_config',
      resourceId: '1',
      metadataJson: {
        source: 'patch',
        changed_fields: changedFields,
        before,
        after: toSiteConfigDto(updated),
      },
      ipHash: input.ipHash,
    });
    return { config: toSiteConfigDto(updated), changedFields };
  });
}

/**
 * Persists an uploaded logo URL in `site_config.logo_url` and appends an audit
 * record in one database transaction.
 */
export async function updateSiteConfigLogo(input: {
  logoUrl: string;
  upload: SiteConfigUploadMetadata;
  actorUserId: string;
  ipHash: string | null;
}): Promise<{ config: SiteConfigDto; previousLogoUrl: string }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const existing = await selectOrCreateSiteConfig(tx);
    const before = toSiteConfigDto(existing);
    const [updated] = await tx
      .update(siteConfig)
      .set({ logoUrl: input.logoUrl, updatedBy: input.actorUserId })
      .where(eq(siteConfig.id, 1))
      .returning();
    if (!updated) {
      throw new Error('Failed to update site logo');
    }
    const after = toSiteConfigDto(updated);
    await tx.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      action: 'site_config.update',
      resourceType: 'site_config',
      resourceId: '1',
      metadataJson: {
        source: 'logo_upload',
        changed_fields: ['logo_url'],
        before: { logo_url: before.logo_url },
        after: { logo_url: after.logo_url },
        upload: input.upload,
      },
      ipHash: input.ipHash,
    });
    return { config: after, previousLogoUrl: before.logo_url };
  });
}
