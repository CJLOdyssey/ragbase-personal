import 'server-only';
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import {
  backupJobs,
  chatSessions,
  chunks,
  documents,
  knowledgeBases,
  memories,
} from '@/lib/db/schema';
import { toBackupJobDto } from '@/lib/backup/service';
import type { BackupJobDto } from '@/lib/backup/validation';
import { getTrashOverview } from '@/lib/trash/service';
import type { TrashOverview } from '@/lib/trash/validation';

export interface DataPageOverview {
  stats: {
    knowledge_bases: number;
    documents: number;
    chunks: number;
    memories: number;
    trash_count: number;
    trash_bytes: number;
    storage_used_bytes: number;
    storage_quota_bytes: number;
  };
  last_backup_at: string | null;
  active_job: BackupJobDto | null;
  trash: TrashOverview;
  kb_names: Record<string, string>;
}

function toCount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Loads the real server-side data overview for `/settings/data`.
 *
 * Counts mirror the documented definitions: active knowledge bases, active
 * documents and enabled chunks, non-deleted memories, and recycle-bin entries.
 * Storage usage sums stored document bytes (including trash objects until they
 * are purged) plus retained export files; no browser quota is fabricated.
 */
export async function getDataPageOverview(userId: string): Promise<DataPageOverview> {
  const db = getDb();
  const activeKbWhere = and(
    eq(knowledgeBases.userId, userId),
    eq(knowledgeBases.status, 'active'),
    isNull(knowledgeBases.deletedAt),
  );

  const [
    kbCountRows,
    documentRows,
    chunkCountRows,
    memoryCountRows,
    deletedDocumentRows,
    deletedMemoryRows,
    deletedSessionRows,
    exportFileRows,
    lastExportRows,
    activeJobRows,
    allKbRows,
    trash,
  ] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeBases)
      .where(activeKbWhere),
    db
      .select({
        count: sql<number>`count(*)::int`,
        bytes: sql<string>`coalesce(sum(${documents.sizeBytes}), 0)::text`,
      })
      .from(documents)
      .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
      .where(
        and(
          eq(documents.userId, userId),
          isNull(documents.deletedAt),
          eq(knowledgeBases.userId, userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(chunks)
      .innerJoin(documents, eq(documents.id, chunks.documentId))
      .innerJoin(knowledgeBases, eq(knowledgeBases.id, chunks.kbId))
      .where(
        and(
          eq(chunks.userId, userId),
          eq(chunks.enabled, true),
          isNull(chunks.deletedAt),
          isNull(documents.deletedAt),
          eq(knowledgeBases.userId, userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(memories)
      .where(and(eq(memories.userId, userId), isNull(memories.deletedAt))),
    db
      .select({
        bytes: sql<string>`coalesce(sum(${documents.sizeBytes}), 0)::text`,
      })
      .from(documents)
      .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
      .where(
        and(
          eq(documents.userId, userId),
          eq(knowledgeBases.userId, userId),
          or(
            and(eq(knowledgeBases.status, 'deleted'), isNotNull(knowledgeBases.deletedAt)),
            and(
              eq(knowledgeBases.status, 'active'),
              isNull(knowledgeBases.deletedAt),
              isNotNull(documents.deletedAt),
            ),
          ),
        ),
      ),
    db
      .select({ bytes: sql<string>`coalesce(sum(octet_length(${memories.content})), 0)::text` })
      .from(memories)
      .where(and(eq(memories.userId, userId), isNotNull(memories.deletedAt))),
    db
      .select({ bytes: sql<string>`coalesce(sum(octet_length(${chatSessions.title})), 0)::text` })
      .from(chatSessions)
      .where(and(eq(chatSessions.userId, userId), isNotNull(chatSessions.deletedAt))),
    db
      .select({ bytes: sql<string>`coalesce(sum(${backupJobs.fileSizeBytes}), 0)::text` })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.userId, userId),
          eq(backupJobs.kind, 'export'),
          inArray(backupJobs.status, ['queued', 'running', 'succeeded']),
        ),
      ),
    db
      .select({ finishedAt: backupJobs.finishedAt })
      .from(backupJobs)
      .where(
        and(
          eq(backupJobs.userId, userId),
          eq(backupJobs.kind, 'export'),
          eq(backupJobs.status, 'succeeded'),
          isNotNull(backupJobs.finishedAt),
        ),
      )
      .orderBy(desc(backupJobs.finishedAt), desc(backupJobs.id))
      .limit(1),
    db
      .select()
      .from(backupJobs)
      .where(and(eq(backupJobs.userId, userId), inArray(backupJobs.status, ['queued', 'running'])))
      .orderBy(desc(backupJobs.createdAt), desc(backupJobs.id))
      .limit(1),
    db
      .select({ id: knowledgeBases.id, name: knowledgeBases.name })
      .from(knowledgeBases)
      .where(eq(knowledgeBases.userId, userId)),
    getTrashOverview(userId),
  ]);

  const activeDocumentBytes = toCount(documentRows[0]?.bytes);
  const deletedDocumentBytes = toCount(deletedDocumentRows[0]?.bytes);
  const deletedMemoryBytes = toCount(deletedMemoryRows[0]?.bytes);
  const deletedSessionBytes = toCount(deletedSessionRows[0]?.bytes);
  const exportFileBytes = toCount(exportFileRows[0]?.bytes);
  const trashBytes = deletedDocumentBytes + deletedMemoryBytes + deletedSessionBytes;
  const lastExport = lastExportRows[0]?.finishedAt ?? null;
  const activeJobRow = activeJobRows[0];
  const kbNames: Record<string, string> = {};
  for (const row of allKbRows) {
    kbNames[row.id] = row.name;
  }

  return {
    stats: {
      knowledge_bases: toCount(kbCountRows[0]?.count),
      documents: toCount(documentRows[0]?.count),
      chunks: toCount(chunkCountRows[0]?.count),
      memories: toCount(memoryCountRows[0]?.count),
      trash_count: trash.counts.total,
      trash_bytes: trashBytes,
      storage_used_bytes: activeDocumentBytes + trashBytes + exportFileBytes,
      storage_quota_bytes: getServerConfig().quota.storageBytes,
    },
    last_backup_at: lastExport ? lastExport.toISOString() : null,
    active_job: activeJobRow ? toBackupJobDto(activeJobRow) : null,
    trash,
    kb_names: kbNames,
  };
}
