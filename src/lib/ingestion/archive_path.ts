/** 归档下载路径与文件名校验（对齐 FastGPT archive utils 的跨平台安全口径）。 */

const INVALID_SEGMENT_CHARS = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MAX_SEGMENT_LENGTH = 120;

/** Sanitizes one path segment; empty or traversal-only names fall back to `untitled`. */
export function sanitizeArchivePathSegment(raw: string): string {
  const cleaned = (raw ?? '')
    .replace(INVALID_SEGMENT_CHARS, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'untitled';
  if (WINDOWS_RESERVED_NAME.test(cleaned)) return `_${cleaned}`.slice(0, MAX_SEGMENT_LENGTH);
  return cleaned.slice(0, MAX_SEGMENT_LENGTH);
}

/**
 * Reserves a unique file name within one directory (case-insensitive, like FastGPT).
 * Duplicates keep the extension and append `(n)`.
 */
export function reserveUniqueArchiveName(name: string, used: Set<string>): string {
  const safe = sanitizeArchivePathSegment(name);
  if (!used.has(safe.toLowerCase())) {
    used.add(safe.toLowerCase());
    return safe;
  }
  const dot = safe.lastIndexOf('.');
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  const extension = dot > 0 ? safe.slice(dot) : '';
  let index = 1;
  let candidate = `${base}(${index})${extension}`;
  while (used.has(candidate.toLowerCase())) {
    index += 1;
    candidate = `${base}(${index})${extension}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/** Formats `<知识库名>_<yyyyMMdd_HHmm>.zip` in China Standard Time for Content-Disposition. */
export function formatDocumentArchiveFilename(kbName: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  const stamp = `${pick('year')}${pick('month')}${pick('day')}_${pick('hour')}${pick('minute')}`;
  return `${sanitizeArchivePathSegment(kbName)}_${stamp}.zip`;
}
