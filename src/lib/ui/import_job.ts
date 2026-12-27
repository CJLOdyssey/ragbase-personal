/**
 * Minimal import-job response parsing shared by the import flow.
 *
 * This used to live in `knowledge_item_detail.ts` together with the deleted
 * 资料管理 / 资料详情 / 重建索引 pages. The import page still needs the job
 * shape to show real completion state, so it is kept here on its own.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export interface ImportJobLite {
  id: string;
  document_id: string | null;
  status: string;
  stage: string;
  progress: number;
  error_code: string | null;
  error_message: string | null;
}

/** Parses the GET /import-jobs/{id} response used for real import progress. */
export function parseImportJob(payload: unknown): ImportJobLite {
  const record = asRecord(payload);
  if (!record || typeof record.id !== 'string') {
    throw new Error('任务详情响应格式不正确');
  }
  return {
    id: record.id,
    document_id: typeof record.document_id === 'string' ? record.document_id : null,
    status: asString(record.status, 'pending'),
    stage: asString(record.stage, 'queued'),
    progress: typeof record.progress === 'number' ? record.progress : 0,
    error_code: typeof record.error_code === 'string' ? record.error_code : null,
    error_message: typeof record.error_message === 'string' ? record.error_message : null,
  };
}
