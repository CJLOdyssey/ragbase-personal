import { AppError } from '@/lib/errors/app_error';

export type DuplicateReason = 'name' | 'content' | 'url';

export interface DuplicateEntry {
  file_index: number;
  name: string;
  reasons: DuplicateReason[];
  existing_document_id: string | null;
  existing_name: string;
}

export const DUPLICATE_POLICY_VALUES = ['reject', 'skip', 'overwrite', 'keep'] as const;

/** Server-side duplicate detection returns one 409 carrying every conflicting source. */
export function duplicateError(
  duplicates: DuplicateEntry[],
  message = '知识库中已存在同名或相同内容的资料',
): AppError {
  return new AppError({
    code: 'DOCUMENT_DUPLICATE',
    message,
    status: 409,
    details: { duplicates },
  });
}
