import {
  assertWriteOrigin,
  createJsonResponse,
  hashClientIp,
  resolveClientIp,
} from '@/lib/auth/http';
import { AppError } from '@/lib/errors/app_error';
import { runApiRoute } from '@/lib/http/api_route';
import { getServerConfig } from '@/lib/config/server';
import { getLogger } from '@/lib/logger';
import { requireAdminSession } from '@/lib/site_config/admin';
import {
  buildLogoObjectName,
  MAX_LOGO_BYTES,
  validateLogoBuffer,
  type SiteAssetKind,
} from '@/lib/site_config/logo';
import { updateSiteConfigAsset } from '@/lib/site_config/service';
import { createSiteAssetStorage } from '@/lib/site_config/storage';

export const dynamic = 'force-dynamic';

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function parseAssetKind(value: FormDataEntryValue | null): SiteAssetKind {
  if (value === null) return 'logo';
  if (value === 'logo' || value === 'favicon') return value;
  throw new AppError({
    code: 'VALIDATION_FAILED',
    message: '上传类型 kind 仅支持 logo 或 favicon',
    status: 400,
  });
}

function assetNoun(kind: SiteAssetKind): string {
  return kind === 'favicon' ? '浏览器图标' : 'Logo ';
}

/** Uploads a validated Logo/Favicon to the public `site/` prefix and persists its URL. */
export async function POST(request: Request): Promise<Response> {
  return runApiRoute('/api/v1/admin/site-config/logo', 'POST', request, async ({ requestId }) => {
    const session = await requireAdminSession(request, {
      route: '/api/v1/admin/site-config/logo',
      requestId,
    });
    assertWriteOrigin(request, { requireExplicit: true });

    const contentLength = Number(request.headers.get('content-length') ?? '0');
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_LOGO_BYTES + MULTIPART_OVERHEAD_BYTES
    ) {
      throw new AppError({
        code: 'LOGO_TOO_LARGE',
        message: '文件不能超过 2MB',
        status: 413,
      });
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new AppError({
        code: 'VALIDATION_FAILED',
        message: '请使用 multipart/form-data 上传文件',
        status: 400,
      });
    }
    const kind = parseAssetKind(form.get('kind'));
    const noun = assetNoun(kind);
    const entry = form.get('file');
    if (!(entry instanceof File)) {
      throw new AppError({
        code: 'VALIDATION_FAILED',
        message: `缺少 ${noun}文件字段 file`,
        status: 400,
      });
    }
    if (entry.size > MAX_LOGO_BYTES) {
      throw new AppError({
        code: 'LOGO_TOO_LARGE',
        message: `${noun}文件不能超过 2MB`,
        status: 413,
      });
    }
    const validated = validateLogoBuffer(Buffer.from(await entry.arrayBuffer()), kind);

    const objectName = buildLogoObjectName(validated.extension, kind);
    const storage = createSiteAssetStorage(getServerConfig());
    const stored = await storage.putSiteAsset({
      key: objectName,
      body: validated.body,
      contentType: validated.contentType,
    });

    const ipHash = hashClientIp(resolveClientIp(request));
    try {
      const result = await updateSiteConfigAsset({
        kind,
        assetUrl: stored.url,
        upload: {
          format: validated.format,
          contentType: validated.contentType,
          size: validated.size,
          width: validated.width,
          height: validated.height,
          storage_key: stored.key,
        },
        actorUserId: session.user.id,
        ipHash,
      });
      getLogger().info({
        event: kind === 'favicon' ? 'site_config.favicon_upload' : 'site_config.logo_upload',
        msg: kind === 'favicon' ? 'site favicon uploaded' : 'site logo uploaded',
        request_id: requestId,
        actor_user_id: session.user.id,
        format: validated.format,
        size: validated.size,
        width: validated.width,
        height: validated.height,
        [kind === 'favicon' ? 'favicon_url' : 'logo_url']: stored.url,
      });
      return createJsonResponse({
        body: {
          [kind === 'favicon' ? 'favicon_url' : 'logo_url']: stored.url,
          site_config: result.config,
        },
        requestId,
        setCookies: session.setCookies,
      });
    } catch (error) {
      await storage.removeSiteAsset(stored.key).catch(() => {});
      getLogger().error({
        event: kind === 'favicon' ? 'site_config.favicon_upload' : 'site_config.logo_upload',
        msg: 'asset persisted but configuration update failed; orphan cleaned up',
        request_id: requestId,
        actor_user_id: session.user.id,
        error_code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
      });
      throw error;
    }
  });
}
