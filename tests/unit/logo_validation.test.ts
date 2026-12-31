import { describe, expect, it } from 'vitest';
import { buildLogoObjectName, MAX_LOGO_BYTES, validateLogoBuffer } from '@/lib/site_config/logo';

function makePng(width: number, height: number, extraBytes = 0): Buffer {
  const buffer = Buffer.alloc(24 + extraBytes);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function makeJpeg(width: number, height: number): Buffer {
  const buffer = Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
    0xff,
    0xd9,
  ]);
  return buffer;
}

function makeWebpVp8x(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(22, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8X', 12, 'ascii');
  buffer.writeUInt32LE(10, 16);
  buffer[24] = (width - 1) & 0xff;
  buffer[25] = ((width - 1) >> 8) & 0xff;
  buffer[26] = ((width - 1) >> 16) & 0xff;
  buffer[27] = (height - 1) & 0xff;
  buffer[28] = ((height - 1) >> 8) & 0xff;
  buffer[29] = ((height - 1) >> 16) & 0xff;
  return buffer;
}

function expectLogoError(run: () => unknown, code: string, status: number): void {
  try {
    run();
    throw new Error(`expected ${code}`);
  } catch (error) {
    expect(error).toMatchObject({ code, status });
  }
}

describe('logo upload validation', () => {
  it('accepts valid PNG, JPEG and WebP bitmaps with dimensions from magic bytes', () => {
    const png = validateLogoBuffer(makePng(64, 128));
    expect(png).toMatchObject({
      format: 'png',
      contentType: 'image/png',
      extension: 'png',
      width: 64,
      height: 128,
      size: 24,
    });
    const jpeg = validateLogoBuffer(makeJpeg(100, 50));
    expect(jpeg).toMatchObject({
      format: 'jpeg',
      contentType: 'image/jpeg',
      extension: 'jpg',
      width: 100,
      height: 50,
    });
    const webp = validateLogoBuffer(makeWebpVp8x(200, 32));
    expect(webp).toMatchObject({
      format: 'webp',
      contentType: 'image/webp',
      extension: 'webp',
      width: 200,
      height: 32,
    });
  });

  it('rejects out-of-range bitmap dimensions and unsupported or oversized files', () => {
    expectLogoError(() => validateLogoBuffer(makePng(31, 64)), 'LOGO_DIMENSIONS_INVALID', 400);
    expectLogoError(() => validateLogoBuffer(makePng(2001, 64)), 'LOGO_DIMENSIONS_INVALID', 400);
    expectLogoError(() => validateLogoBuffer(makeJpeg(64, 31)), 'LOGO_DIMENSIONS_INVALID', 400);
    expectLogoError(
      () => validateLogoBuffer(makeWebpVp8x(64, 2001)),
      'LOGO_DIMENSIONS_INVALID',
      400,
    );
    expectLogoError(
      () => validateLogoBuffer(Buffer.from('plain text')),
      'LOGO_TYPE_UNSUPPORTED',
      415,
    );
    expectLogoError(() => validateLogoBuffer(Buffer.alloc(0)), 'LOGO_TYPE_UNSUPPORTED', 415);
    expectLogoError(
      () => validateLogoBuffer(makePng(64, 64, MAX_LOGO_BYTES)),
      'LOGO_TOO_LARGE',
      413,
    );
  });

  it('accepts safe SVG, strips comments and rejects scripts, events and external references', () => {
    const safe = validateLogoBuffer(
      Buffer.from(
        '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><!-- note --><rect width="64" height="64" fill="#1f6feb"/></svg>',
      ),
    );
    expect(safe).toMatchObject({
      format: 'svg',
      contentType: 'image/svg+xml',
      extension: 'svg',
      width: null,
      height: null,
    });
    expect(safe.body.toString('utf8')).not.toContain('<!--');
    expect(safe.body.toString('utf8')).toContain('<rect');

    const unsafeSamples = [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a xlink:href="javascript:alert(1)"/></svg>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body/></foreignObject></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://evil.example/x)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/x)</style></svg>',
    ];
    for (const sample of unsafeSamples) {
      expectLogoError(() => validateLogoBuffer(Buffer.from(sample)), 'SITE_CONFIG_INVALID', 400);
    }
  });

  it('applies the same validation and storage naming rules to favicon uploads', () => {
    expect(validateLogoBuffer(makePng(64, 64), 'favicon')).toMatchObject({
      format: 'png',
      width: 64,
      height: 64,
    });
    expect(buildLogoObjectName('png')).toMatch(/^site\/logo-/);
    expect(buildLogoObjectName('svg', 'favicon')).toMatch(/^site\/favicon-/);
    try {
      validateLogoBuffer(makePng(16, 16), 'favicon');
      throw new Error('expected LOGO_DIMENSIONS_INVALID');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'LOGO_DIMENSIONS_INVALID',
        status: 400,
        message: '浏览器图标尺寸需在 32–2000 像素之间',
      });
    }
    expectLogoError(
      () =>
        validateLogoBuffer(
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'),
          'favicon',
        ),
      'SITE_CONFIG_INVALID',
      400,
    );
  });
});
