import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';
import type { DocumentDto } from '@/lib/ingestion/validation';
import type { KnowledgeBaseDto } from '@/lib/knowledge/validation';

/** Top-level resource categories that can live in the recycle bin. */
export const TRASH_RESOURCE_TYPES = [
  'knowledge_base',
  'document',
  'chat_session',
  'memory',
] as const;

export type TrashResourceType = (typeof TRASH_RESOURCE_TYPES)[number];

export interface TrashSelection {
  resource_type: TrashResourceType;
  id: string;
}

export interface ChatSessionTrashDto {
  id: string;
  title: string;
  kb_ids: string[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface MemoryTrashDto {
  id: string;
  content: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface TrashCounts {
  knowledge_bases: number;
  documents: number;
  sessions: number;
  memories: number;
  total: number;
}

export interface TrashOverview {
  counts: TrashCounts;
  knowledge_bases: KnowledgeBaseDto[];
  documents: DocumentDto[];
  sessions: ChatSessionTrashDto[];
  memories: MemoryTrashDto[];
}

export interface TrashRestoreResponse {
  resource_type: TrashResourceType;
  id: string;
  restored: true;
  deleted_at: null;
}

export interface TrashPurgeResponse {
  resource_type: TrashResourceType;
  id: string;
  accepted: true;
}

export interface TrashEmptyResponse {
  accepted: number;
}

const trashSelectionSchema = z
  .object({
    resource_type: z.enum(TRASH_RESOURCE_TYPES),
    id: z
      .string()
      .uuid('ID 必须为合法的 UUID')
      .transform((value) => value.toLowerCase()),
  })
  .strict();

/** Validates the strict restore/purge target body and rejects unknown fields. */
export function parseTrashSelection(raw: unknown): TrashSelection {
  const parsed = trashSelectionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: '回收站请求参数不合法',
      status: 400,
      details: {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          code: issue.code,
        })),
      },
    });
  }
  return parsed.data;
}
