import { isIP } from 'node:net';

/** Fixed outbound limits from the security specification for webpage imports. */
export const URL_FETCH_TIMEOUT_MS = 15_000;
export const URL_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
export const URL_MAX_REDIRECTS = 3;
export const MAX_IMPORT_URLS = 10;
export const MAX_IMPORT_URL_LENGTH = 2048;

export type UrlPolicyFailure = {
  kind: 'invalid' | 'forbidden';
  reason: string;
  message: string;
};

export type NormalizedHttpUrl = {
  url: URL;
  href: string;
  hostname: string;
  isIpLiteral: boolean;
};

export type NormalizeHttpUrlResult =
  ({ ok: true } & NormalizedHttpUrl) | ({ ok: false } & UrlPolicyFailure);

const FORBIDDEN_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'] as const;

const FORBIDDEN_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.google',
  'instance-data',
]);

function parseIpv4Bytes(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) {
      return null;
    }
    const value = Number(part);
    if (value < 0 || value > 255) {
      return null;
    }
    bytes.push(value);
  }
  return bytes;
}

function parseIpv6Groups(part: string): number[] | null {
  if (part === '') {
    return [];
  }
  const rawGroups = part.split(':');
  const groups: number[] = [];
  for (let index = 0; index < rawGroups.length; index += 1) {
    const group = rawGroups[index] ?? '';
    if (group.includes('.')) {
      if (index !== rawGroups.length - 1) {
        return null;
      }
      const ipv4 = parseIpv4Bytes(group);
      if (!ipv4) {
        return null;
      }
      groups.push(((ipv4[0] ?? 0) << 8) | (ipv4[1] ?? 0));
      groups.push(((ipv4[2] ?? 0) << 8) | (ipv4[3] ?? 0));
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/i.test(group)) {
      return null;
    }
    groups.push(Number.parseInt(group, 16));
  }
  return groups;
}

function parseIpv6Bytes(address: string): number[] | null {
  const zoneIndex = address.indexOf('%');
  if (zoneIndex !== -1) {
    return null;
  }
  const doubleColon = address.indexOf('::');
  if (doubleColon !== -1 && address.indexOf('::', doubleColon + 1) !== -1) {
    return null;
  }
  let groups: number[];
  if (doubleColon === -1) {
    const parsed = parseIpv6Groups(address);
    if (!parsed || parsed.length !== 8) {
      return null;
    }
    groups = parsed;
  } else {
    const left = parseIpv6Groups(address.slice(0, doubleColon));
    const right = parseIpv6Groups(address.slice(doubleColon + 2));
    if (!left || !right || left.length + right.length >= 8) {
      return null;
    }
    groups = [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
  }
  const bytes: number[] = [];
  for (const group of groups) {
    bytes.push((group >> 8) & 0xff, group & 0xff);
  }
  return bytes;
}

function ipv4FromLastFourBytes(bytes: number[]): string {
  return bytes.slice(-4).join('.');
}

/**
 * Returns true when an IPv4 address is not globally routable public unicast:
 * private, loopback, link-local, CGNAT, multicast, documentation, benchmark,
 * unspecified and reserved ranges are all rejected.
 */
export function isForbiddenIpv4(address: string): boolean {
  const bytes = parseIpv4Bytes(address);
  if (!bytes) {
    return true;
  }
  const [a = 0, b = 0, c = 0] = bytes;
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 0 && c === 0) {
    return true;
  }
  if (a === 192 && b === 0 && c === 2) {
    return true;
  }
  if (a === 192 && b === 88 && c === 99) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 198 && (b === 18 || b === 19)) {
    return true;
  }
  if (a === 198 && b === 51 && c === 100) {
    return true;
  }
  if (a === 203 && b === 0 && c === 113) {
    return true;
  }
  // Multicast (224/4), reserved (240/4) and broadcast.
  return a >= 224;
}

/** Returns true for private, loopback, link-local, metadata and reserved IPv6 forms. */
export function isForbiddenIpv6(address: string): boolean {
  const bytes = parseIpv6Bytes(address);
  if (!bytes) {
    return true;
  }
  const first = bytes[0] ?? 0;
  const second = bytes[1] ?? 0;

  const isAllZeroPrefix = (length: number) => bytes.slice(0, length).every((byte) => byte === 0);
  const allZero = bytes.every((byte) => byte === 0);
  if (allZero) {
    return true;
  }
  if (isAllZeroPrefix(15) && bytes[15] === 1) {
    return true;
  }
  // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) addresses.
  if (isAllZeroPrefix(10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isForbiddenIpv4(ipv4FromLastFourBytes(bytes));
  }
  if (isAllZeroPrefix(12)) {
    return isForbiddenIpv4(ipv4FromLastFourBytes(bytes));
  }
  // NAT64 well-known prefix 64:ff9b::/96.
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
    if (bytes.slice(4, 12).every((byte) => byte === 0)) {
      return isForbiddenIpv4(ipv4FromLastFourBytes(bytes));
    }
    return true;
  }
  // Unique local fc00::/7 and link-local fe80::/10 plus deprecated site-local.
  if ((first & 0xfe) === 0xfc) {
    return true;
  }
  if (first === 0xfe && (second & 0xc0) !== 0x00) {
    return true;
  }
  if (first === 0xff) {
    return true;
  }
  // Only global unicast 2000::/3 is considered public.
  if ((first & 0xe0) !== 0x20) {
    return true;
  }
  // Documentation 2001:db8::/32, benchmarking 2001:2::/48, ORCHID 2001:20::/28.
  if (first === 0x20 && second === 0x01) {
    const third = bytes[2] ?? 0;
    const fourth = bytes[3] ?? 0;
    if (third === 0x0d && fourth === 0xb8) {
      return true;
    }
    if (third === 0x00 && fourth === 0x02 && bytes[4] === 0 && bytes[5] === 0) {
      return true;
    }
    if (third === 0x00 && fourth === 0x20 && ((bytes[4] ?? 0) & 0xf0) === 0x00) {
      return true;
    }
  }
  // 6to4 2002::/16 and Teredo 2001:0::/32 can embed private IPv4 targets.
  if (first === 0x20 && second === 0x02) {
    return true;
  }
  if (first === 0x20 && second === 0x01 && bytes[2] === 0 && bytes[3] === 0) {
    return true;
  }
  return false;
}

/** Classifies an IP string as allowed public unicast or forbidden for outbound fetches. */
export function isForbiddenIpAddress(address: string): boolean {
  const normalized = address.trim().replace(/^\[|\]$/g, '');
  const family = isIP(normalized);
  if (family === 4) {
    return isForbiddenIpv4(normalized);
  }
  if (family === 6) {
    return isForbiddenIpv6(normalized);
  }
  return true;
}

function isForbiddenHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/u, '');
  if (FORBIDDEN_HOSTNAMES.has(normalized)) {
    return true;
  }
  return FORBIDDEN_HOST_SUFFIXES.some(
    (suffix) => normalized === suffix.slice(1) || normalized.endsWith(suffix),
  );
}

/**
 * Validates protocol, credentials, host syntax and literal-IP SSRF rules without
 * performing DNS resolution. Callers resolve DNS and reject private answers
 * immediately before opening the socket.
 */
export function normalizeHttpUrl(raw: string): NormalizeHttpUrlResult {
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    Array.from(trimmed).length > MAX_IMPORT_URL_LENGTH ||
    /[\u0000-\u0020\u007f]/u.test(trimmed)
  ) {
    return {
      ok: false,
      kind: 'invalid',
      reason: 'invalid_url',
      message: `URL 必须为 1-${MAX_IMPORT_URL_LENGTH} 个字符且不能包含空白或控制字符`,
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, kind: 'invalid', reason: 'invalid_url', message: 'URL 格式不合法' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      kind: 'forbidden',
      reason: 'protocol_not_allowed',
      message: 'URL 仅允许 http/https 协议',
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      kind: 'forbidden',
      reason: 'credentials_not_allowed',
      message: 'URL 不能包含用户名或密码',
    };
  }
  parsed.hash = '';
  const hostname = parsed.hostname;
  if (!hostname) {
    return { ok: false, kind: 'invalid', reason: 'invalid_host', message: 'URL 缺少主机名' };
  }
  const rawHost = hostname.replace(/^\[|\]$/g, '');
  const ipFamily = isIP(rawHost);
  if (ipFamily !== 0) {
    if (isForbiddenIpAddress(rawHost)) {
      return {
        ok: false,
        kind: 'forbidden',
        reason: 'ip_not_allowed',
        message: 'URL 指向不允许访问的私网、回环、链路本地或保留地址',
      };
    }
  } else {
    if (isForbiddenHostname(hostname)) {
      return {
        ok: false,
        kind: 'forbidden',
        reason: 'host_not_allowed',
        message: 'URL 主机名属于本机、内网或云元数据地址，不允许访问',
      };
    }
    if (!hostname.includes('.')) {
      return {
        ok: false,
        kind: 'forbidden',
        reason: 'host_not_allowed',
        message: 'URL 必须使用可公网解析的完整域名',
      };
    }
  }
  return {
    ok: true,
    url: parsed,
    href: parsed.toString(),
    hostname: rawHost.toLowerCase(),
    isIpLiteral: ipFamily !== 0,
  };
}

/** Derives a stable, user-readable document name from a validated webpage URL. */
export function deriveUrlDocumentName(href: string): string {
  const url = new URL(href);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  let pathname = url.pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    // Keep the encoded path when it contains malformed percent escapes.
  }
  const normalizedPath = pathname.replace(/\/+$/u, '');
  const candidate = normalizedPath && normalizedPath !== '/' ? `${host}${normalizedPath}` : host;
  const cleaned = candidate.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const bounded = Array.from(cleaned).slice(0, 255).join('');
  return bounded || host.slice(0, 255) || 'webpage';
}
