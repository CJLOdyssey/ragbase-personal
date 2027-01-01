import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { collections, documents, knowledgeBases } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { buildStoreZip, type StoreZipEntry } from '@/lib/export/zip';
import { getRedis } from '@/lib/redis/client';
import { reserveUniqueArchiveName, sanitizeArchivePathSegment } from './archive_path';
import { createPrivateObjectStorage } from './storage';

export const MAX_DOCUMENT_ARCHIVE_FILES = 100;
export const MAX_DOCUMENT_ARCHIVE_SOURCE_BYTES = 200 * 1024 * 1024;
export const DOCUMENT_ARCHIVE_TICKET_TTL_MS = 60_000;

const TICKET_KEY_PREFIX = 'ragbase:document-archive-ticket';
const CONSUME_TICKET_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value then
  redis.call('DEL', KEYS[1])
end
return value
`;

export interface DocumentArchiveTicketResult {
  ticket: string;
  expires_at: string;
}

export interface DocumentArchiveFile {
  key: string;
  path: string;
}

export interface DocumentArchiveTicketPayload {
  v: 1;
  user_id: string;
  kb_name: string;
  directories: string[];
  files: DocumentArchiveFile[];
}

function documentNotFound(): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_FOUND',
    message: '资料不存在或已被删除',
    status: 404,
  });
}

function archiveInvalidFile(message = '选中的文件无法下载'): AppError {
  return new AppError({ code: 'ARCHIVE_INVALID_FILE', message, status: 400 });
}

function archiveLimitExceeded(): AppError {
  return new AppError({
    code: 'ARCHIVE_LIMIT_EXCEEDED',
    message: '选中的原文总大小超过归档下载限制',
    status: 413,
  });
}

function archiveInvalidTicket(): AppError {
  return new AppError({
    code: 'ARCHIVE_INVALID_TICKET',
    message: '下载链接已过期或已使用，请重新发起批量下载',
    status: 410,
  });
}

function archiveUnavailable(cause?: unknown): AppError {
  return new AppError({
    code: 'ARCHIVE_UNAVAILABLE',
    message: '归档下载服务暂时不可用，请稍后重试',
    status: 503,
    cause,
  });
}

function ticketRedisKey(userId: string, ticket: string): string {
  const digest = createHash('sha256').update(ticket).digest('hex');
  return `${TICKET_KEY_PREFIX}:${userId}:${digest}`;
}

function collectionPathSegments(
  collectionId: string | null,
  map: Map<string, { id: string; parentId: string | null; name: string }>,
): string[] {
  if (!collectionId) return [];
  const segments: string[] = [];
  const seen = new Set<string>();
  let cursor: string | null = collectionId;
  while (cursor && !seen.has(cursor) && seen.size <= 100) {
    seen.add(cursor);
    const node = map.get(cursor);
    if (!node) break;
    segments.unshift(sanitizeArchivePathSegment(node.name));
    cursor = node.parentId;
  }
  return segments;
}

function isTicketPayload(value: unknown): value is DocumentArchiveTicketPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || typeof record.user_id !== 'string' || typeof record.kb_name !== 'string') {
    return false;
  }
  if (
    !Array.isArray(record.directories) ||
    !record.directories.every((dir) => typeof dir === 'string' && dir.length > 0)
  ) {
    return false;
  }
  if (
    !Array.isArray(record.files) ||
    record.files.length === 0 ||
    record.files.length > MAX_DOCUMENT_ARCHIVE_FILES
  ) {
    return false;
  }
  return record.files.every((file) => {
    if (!file || typeof file !== 'object' || Array.isArray(file)) return false;
    const item = file as Record<string, unknown>;
    return (
      typeof item.key === 'string' &&
      item.key.length > 0 &&
      typeof item.path === 'string' &&
      item.path.length > 0
    );
  });
}

/**
 * Issues a short-lived one-time ticket for the selected documents' original files.
 * All selected documents must belong to the same active knowledge base and have
 * a stored original object; folder ancestry is mirrored into the ZIP paths.
 */
export async function createDocumentArchiveTicket(
  userId: string,
  ids: string[],
): Promise<DocumentArchiveTicketResult> {
  const db = getDb();
  const rows = await db
    .select({ doc: documents, kbName: knowledgeBases.name })
    .from(documents)
    .innerJoin(
      knowledgeBases,
      and(
        eq(knowledgeBases.id, documents.kbId),
        eq(knowledgeBases.userId, documents.userId),
        eq(knowledgeBases.status, 'active'),
        isNull(knowledgeBases.deletedAt),
      ),
    )
    .where(
      and(eq(documents.userId, userId), inArray(documents.id, ids), isNull(documents.deletedAt)),
    );
  if (rows.length !== ids.length) throw documentNotFound();

  const kbIds = new Set(rows.map((row) => row.doc.kbId));
  if (kbIds.size !== 1) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '一次只能下载同一知识库内的资料',
      status: 400,
    });
  }
  if (rows.some((row) => !row.doc.ossKey)) throw archiveInvalidFile();
  const totalBytes = rows.reduce((sum, row) => sum + Number(row.doc.sizeBytes ?? 0), 0);
  if (rows.length > MAX_DOCUMENT_ARCHIVE_FILES || totalBytes > MAX_DOCUMENT_ARCHIVE_SOURCE_BYTES) {
    throw archiveLimitExceeded();
  }

  const kbId = rows[0]!.doc.kbId;
  const kbName = rows[0]!.kbName;
  const collectionRows = await db
    .select({ id: collections.id, parentId: collections.parentId, name: collections.name })
    .from(collections)
    .where(
      and(
        eq(collections.userId, userId),
        eq(collections.kbId, kbId),
        isNull(collections.deletedAt),
      ),
    );
  const collectionMap = new Map(collectionRows.map((node) => [node.id, node]));

  const root = sanitizeArchivePathSegment(kbName);
  const directories = new Set<string>([root]);
  const usedNamesByDir = new Map<string, Set<string>>();
  const files: DocumentArchiveFile[] = [];
  const sortedRows = [...rows].sort((a, b) => a.doc.id.localeCompare(b.doc.id));
  for (const row of sortedRows) {
    const segments = collectionPathSegments(row.doc.collectionId, collectionMap);
    let folder = root;
    for (const segment of segments) {
      folder = `${folder}/${segment}`;
      directories.add(folder);
    }
    let used = usedNamesByDir.get(folder);
    if (!used) {
      used = new Set<string>();
      usedNamesByDir.set(folder, used);
    }
    const name = reserveUniqueArchiveName(row.doc.name, used);
    files.push({ key: row.doc.ossKey!, path: `${folder}/${name}` });
  }
  const directoryList = Array.from(directories).sort((a, b) => {
    const depthDiff = a.split('/').length - b.split('/').length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b, 'zh-CN');
  });

  const ticket = randomBytes(32).toString('base64url');
  const payload: DocumentArchiveTicketPayload = {
    v: 1,
    user_id: userId,
    kb_name: kbName,
    directories: directoryList,
    files,
  };
  try {
    const redis = await getRedis();
    await redis.set(
      ticketRedisKey(userId, ticket),
      JSON.stringify(payload),
      'PX',
      DOCUMENT_ARCHIVE_TICKET_TTL_MS,
    );
  } catch (cause) {
    throw archiveUnavailable(cause);
  }
  return {
    ticket,
    expires_at: new Date(Date.now() + DOCUMENT_ARCHIVE_TICKET_TTL_MS).toISOString(),
  };
}

/** Atomically consumes a ticket bound to the requesting user; invalid tickets fail closed. */
export async function consumeDocumentArchiveTicket(
  userId: string,
  ticket: string,
): Promise<DocumentArchiveTicketPayload> {
  let raw: unknown;
  try {
    const redis = await getRedis();
    raw = await redis.eval(CONSUME_TICKET_SCRIPT, 1, ticketRedisKey(userId, ticket));
  } catch (cause) {
    throw archiveUnavailable(cause);
  }
  if (typeof raw !== 'string' || raw.length === 0) throw archiveInvalidTicket();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw archiveInvalidTicket();
  }
  if (!isTicketPayload(parsed) || parsed.user_id !== userId) throw archiveInvalidTicket();
  return parsed;
}

/** Builds the store-only ZIP buffer for a consumed ticket, mirroring folder directories. */
export async function buildDocumentArchiveZip(
  payload: DocumentArchiveTicketPayload,
): Promise<Buffer> {
  const entries: StoreZipEntry[] = [];
  for (const directory of payload.directories) {
    entries.push({
      name: directory.endsWith('/') ? directory : `${directory}/`,
      data: Buffer.alloc(0),
    });
  }
  try {
    const storage = createPrivateObjectStorage(getServerConfig());
    for (const file of payload.files) {
      const data = await storage.getObject(file.key);
      entries.push({ name: file.path, data });
    }
  } catch (cause) {
    throw archiveUnavailable(cause);
  }
  return buildStoreZip(entries);
}
