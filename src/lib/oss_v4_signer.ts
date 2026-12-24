import { createHash, createHmac } from 'node:crypto';

export interface SignOssV4Input {
  method: 'PUT' | 'GET' | 'DELETE';
  region: string;
  bucket: string;
  key: string;
  accessKeyId: string;
  accessKeySecret: string;
  headers?: Record<string, string>;
  additionalHeaders?: string[];
  now?: Date;
}

const OSS_V4_ALGORITHM = 'OSS4-HMAC-SHA256';
const OSS_V4_TERMINATOR = 'aliyun_v4_request';
const OSS_V4_PAYLOAD = 'UNSIGNED-PAYLOAD';

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmacSha256(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

/** Encodes one path segment using the RFC 3986 character set required by OSS V4. */
function encodePathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (character) => {
    return `%${character.charCodeAt(0).toString(16).toUpperCase()}`;
  });
}

function encodeCanonicalUri(bucket: string, key: string): string {
  const encodedKey = key.split('/').map(encodePathSegment).join('/');
  return `/${encodePathSegment(bucket)}/${encodedKey}`;
}

function encodeQuery(query: Record<string, string> | undefined): string {
  if (!query) return '';
  return Object.entries(query)
    .map(([key, value]) => [encodePathSegment(key), encodePathSegment(value)] as const)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}

/** Normalizes legacy `oss-cn-*` region values to the `cn-*` form required by V4. */
export function normalizeOssRegion(region: string): string {
  const trimmed = region.trim();
  return trimmed.startsWith('oss-') ? trimmed.slice(4) : trimmed;
}

/** Formats a UTC time as the ISO8601 basic timestamp required by OSS V4. */
export function formatOssV4Timestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Signs an OSS request with V4 header authentication.
 *
 * OSS rejects V1 signatures, so every request must include `x-oss-date`,
 * `x-oss-content-sha256`, and an `OSS4-HMAC-SHA256` Authorization header.
 * The canonical URI always contains the bucket name even when requests use a
 * virtual-hosted endpoint such as `https://<bucket>.oss-cn-*.aliyuncs.com`.
 */
export function signOssV4Request(input: SignOssV4Input): Record<string, string> {
  const headers: Record<string, string> = { ...(input.headers ?? {}) };
  const lowerHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    lowerHeaders[name.toLowerCase()] = value;
  }

  const timestamp = formatOssV4Timestamp(input.now ?? new Date());
  if (!lowerHeaders['x-oss-date']) {
    headers['x-oss-date'] = timestamp;
    lowerHeaders['x-oss-date'] = timestamp;
  }
  if (!lowerHeaders['x-oss-content-sha256']) {
    headers['x-oss-content-sha256'] = OSS_V4_PAYLOAD;
    lowerHeaders['x-oss-content-sha256'] = OSS_V4_PAYLOAD;
  }

  const signedTimestamp = lowerHeaders['x-oss-date'];
  const signDate = signedTimestamp.slice(0, 8);
  const region = normalizeOssRegion(input.region);

  const optionalHeaders = Array.from(
    new Set((input.additionalHeaders ?? []).map((name) => name.toLowerCase())),
  )
    .filter((name) => {
      return name !== 'content-type' && name !== 'content-md5' && !name.startsWith('x-oss-');
    })
    .sort();

  for (const name of optionalHeaders) {
    if (!(name in lowerHeaders)) {
      throw new Error(`Missing additional OSS signing header: ${name}`);
    }
  }

  const canonicalHeaderNames = new Set<string>(optionalHeaders);
  for (const name of Object.keys(lowerHeaders)) {
    if (name === 'content-type' || name === 'content-md5' || name.startsWith('x-oss-')) {
      canonicalHeaderNames.add(name);
    }
  }

  const canonicalHeaders = Array.from(canonicalHeaderNames)
    .sort()
    .map((name) => `${name}:${(lowerHeaders[name] ?? '').trim()}\n`)
    .join('');

  const canonicalRequest = [
    input.method,
    encodeCanonicalUri(input.bucket, input.key),
    encodeQuery(undefined),
    canonicalHeaders,
    optionalHeaders.join(';'),
    OSS_V4_PAYLOAD,
  ].join('\n');

  const scope = `${signDate}/${region}/oss/${OSS_V4_TERMINATOR}`;
  const stringToSign = [OSS_V4_ALGORITHM, signedTimestamp, scope, sha256Hex(canonicalRequest)].join(
    '\n',
  );

  const dateKey = hmacSha256(`aliyun_v4${input.accessKeySecret}`, signDate);
  const regionKey = hmacSha256(dateKey, region);
  const serviceKey = hmacSha256(regionKey, 'oss');
  const signingKey = hmacSha256(serviceKey, OSS_V4_TERMINATOR);
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  const additionalHeadersValue = optionalHeaders.length
    ? `AdditionalHeaders=${optionalHeaders.join(';')},`
    : '';
  headers.Authorization =
    `${OSS_V4_ALGORITHM} Credential=${input.accessKeyId}/${scope},` +
    `${additionalHeadersValue}Signature=${signature}`;

  return headers;
}
