import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const ALLOWED_FOLDERS = new Set(['logo', 'site']);
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** Serves tracked default logo/favicon and locally uploaded public site assets. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string[] }> },
): Promise<Response> {
  const { slug } = await context.params;
  if (slug.length !== 2) {
    return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  const [folder, filename] = slug as [string, string];
  if (!ALLOWED_FOLDERS.has(folder) || !SAFE_FILENAME.test(filename) || filename.includes('..')) {
    return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  const contentType = CONTENT_TYPES[extension];
  if (!contentType) {
    return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  const assetsRoot = resolve(process.cwd(), 'assets');
  const target = resolve(assetsRoot, folder, filename);
  if (!target.startsWith(`${resolve(assetsRoot, folder)}/`)) {
    return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  let body: Buffer;
  try {
    body = await readFile(target);
  } catch {
    return new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  const headers = new Headers({
    'content-type': contentType,
    'content-length': String(body.length),
    'cache-control': 'public, max-age=3600',
    'x-content-type-options': 'nosniff',
  });
  if (contentType === 'image/svg+xml') {
    headers.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }
  return new Response(new Uint8Array(body), { status: 200, headers });
}
