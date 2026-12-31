import { randomUUID } from 'node:crypto';
import { AppError } from '@/lib/errors/app_error';

export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const MIN_LOGO_DIMENSION = 32;
export const MAX_LOGO_DIMENSION = 2000;

export type LogoFormat = 'png' | 'jpeg' | 'webp' | 'svg';

export type SiteAssetKind = 'logo' | 'favicon';

function assetNoun(kind: SiteAssetKind): string {
  return kind === 'favicon' ? '浏览器图标' : 'Logo ';
}

export interface ValidatedLogo {
  format: LogoFormat;
  contentType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';
  extension: 'png' | 'jpg' | 'webp' | 'svg';
  width: number | null;
  height: number | null;
  size: number;
  body: Buffer;
}

function logoError(
  code:
    'LOGO_TYPE_UNSUPPORTED' | 'LOGO_TOO_LARGE' | 'LOGO_DIMENSIONS_INVALID' | 'SITE_CONFIG_INVALID',
  message: string,
): AppError {
  const status = code === 'LOGO_TYPE_UNSUPPORTED' ? 415 : code === 'LOGO_TOO_LARGE' ? 413 : 400;
  return new AppError({ code, message, status });
}

function checkBitmapDimensions(width: number, height: number, kind: SiteAssetKind): void {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < MIN_LOGO_DIMENSION ||
    width > MAX_LOGO_DIMENSION ||
    height < MIN_LOGO_DIMENSION ||
    height > MAX_LOGO_DIMENSION
  ) {
    throw logoError('LOGO_DIMENSIONS_INVALID', `${assetNoun(kind)}尺寸需在 32–2000 像素之间`);
  }
}

function parsePng(buffer: Buffer): { width: number; height: number } | null {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(signature)) {
    return null;
  }
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') {
    return null;
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function parseJpeg(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
    return null;
  }
  let offset = 2;
  while (offset + 3 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = buffer[offset + 1] ?? 0;
    while (marker === 0xff && offset + 2 < buffer.length) {
      offset += 1;
      marker = buffer[offset + 1] ?? 0;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2;
      continue;
    }
    if (offset + 4 > buffer.length) {
      break;
    }
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > buffer.length) {
      return null;
    }
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (length < 7) {
        return null;
      }
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

function parseWebp(buffer: Buffer): { width: number; height: number } | null {
  if (
    buffer.length < 30 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return null;
  }
  const chunk = buffer.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    const width = 1 + (buffer[24]! | (buffer[25]! << 8) | (buffer[26]! << 16));
    const height = 1 + (buffer[27]! | (buffer[28]! << 8) | (buffer[29]! << 16));
    return { width, height };
  }
  if (chunk === 'VP8 ') {
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) {
      return null;
    }
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    if (buffer[20] !== 0x2f) {
      return null;
    }
    const bits = buffer.readUInt32LE(21);
    return {
      width: 1 + (bits & 0x3fff),
      height: 1 + ((bits >>> 14) & 0x3fff),
    };
  }
  return null;
}

function looksLikeSvg(buffer: Buffer): boolean {
  const text = buffer
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  return text.startsWith('<svg') || text.startsWith('<?xml') || text.startsWith('<!DOCTYPE');
}

/**
 * Validates and sanitizes an SVG document.
 *
 * Unsafe elements, event handlers, external references, doctypes and CSS
 * imports are rejected rather than silently stripped; comments are removed so
 * uploaded SVG output is normalized safe markup.
 */
function parseSvg(buffer: Buffer, kind: SiteAssetKind): Buffer {
  const raw = buffer.toString('utf8');
  if (raw.includes('\u0000')) {
    throw logoError('SITE_CONFIG_INVALID', `${assetNoun(kind)}的 SVG 内容不合法`);
  }
  const withoutComments = raw.replace(/<!--[\s\S]*?-->/g, '');
  const trimmed = withoutComments.replace(/^\uFEFF/, '').trim();
  if (!/^(?:<\?xml[^?]*\?>\s*)?<svg[\s>]/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    throw logoError('SITE_CONFIG_INVALID', `${assetNoun(kind)}的 SVG 内容不合法`);
  }
  if (
    /<!DOCTYPE/i.test(trimmed) ||
    /<!ENTITY/i.test(trimmed) ||
    /<!\[CDATA\[/i.test(trimmed) ||
    /<\?[^x]/i.test(trimmed) ||
    /<\s*(?:script|foreignObject|iframe|embed|object|style|link|meta|audio|video)\b/i.test(
      trimmed,
    ) ||
    /\son[a-z0-9_-]+\s*=/i.test(trimmed) ||
    /(?:javascript|vbscript|data)\s*:/i.test(trimmed) ||
    /@import\b/i.test(trimmed) ||
    /expression\s*\(/i.test(trimmed) ||
    /url\s*\(\s*['"]?(?!#)/i.test(trimmed)
  ) {
    throw logoError(
      'SITE_CONFIG_INVALID',
      `${assetNoun(kind)}的 SVG 包含不安全的脚本、事件属性或外部引用`,
    );
  }
  const hrefPattern = /\s(?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of trimmed.matchAll(hrefPattern)) {
    const target = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    if (!target.startsWith('#')) {
      throw logoError('SITE_CONFIG_INVALID', `${assetNoun(kind)}的 SVG 不能引用外部资源`);
    }
  }
  return Buffer.from(trimmed, 'utf8');
}

/**
 * Detects format from magic bytes (never the client filename), validates size,
 * raster dimensions or SVG safety, and returns sanitized bytes for storage.
 */
export function validateLogoBuffer(buffer: Buffer, kind: SiteAssetKind = 'logo'): ValidatedLogo {
  const noun = assetNoun(kind);
  if (buffer.length === 0) {
    throw logoError('LOGO_TYPE_UNSUPPORTED', `${noun}文件为空或格式不受支持`);
  }
  if (buffer.length > MAX_LOGO_BYTES) {
    throw logoError('LOGO_TOO_LARGE', `${noun}文件不能超过 2MB`);
  }

  const png = parsePng(buffer);
  if (png) {
    checkBitmapDimensions(png.width, png.height, kind);
    return {
      format: 'png',
      contentType: 'image/png',
      extension: 'png',
      width: png.width,
      height: png.height,
      size: buffer.length,
      body: buffer,
    };
  }

  const jpeg = parseJpeg(buffer);
  if (jpeg) {
    checkBitmapDimensions(jpeg.width, jpeg.height, kind);
    return {
      format: 'jpeg',
      contentType: 'image/jpeg',
      extension: 'jpg',
      width: jpeg.width,
      height: jpeg.height,
      size: buffer.length,
      body: buffer,
    };
  }

  const webp = parseWebp(buffer);
  if (webp) {
    checkBitmapDimensions(webp.width, webp.height, kind);
    return {
      format: 'webp',
      contentType: 'image/webp',
      extension: 'webp',
      width: webp.width,
      height: webp.height,
      size: buffer.length,
      body: buffer,
    };
  }

  if (looksLikeSvg(buffer)) {
    const sanitized = parseSvg(buffer, kind);
    return {
      format: 'svg',
      contentType: 'image/svg+xml',
      extension: 'svg',
      width: null,
      height: null,
      size: sanitized.length,
      body: sanitized,
    };
  }

  throw logoError('LOGO_TYPE_UNSUPPORTED', `${noun}仅支持 PNG、JPG、WebP 或 SVG`);
}

/** Builds the random storage filename without trusting client input. */
export function buildLogoObjectName(
  extension: ValidatedLogo['extension'],
  kind: SiteAssetKind = 'logo',
): string {
  return `site/${kind}-${randomUUID()}.${extension}`;
}
