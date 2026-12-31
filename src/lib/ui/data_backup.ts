/**
 * Pure helpers for the data, backup and recycle-bin settings page. Kept free
 * of React and browser globals so unit tests can pin formatting, validation
 * and error copy deterministically.
 */

export const BACKUP_PASSWORD_MIN_LENGTH = 8;
export const BACKUP_FILE_MAX_BYTES = 50 * 1024 * 1024;
export const TRASH_RETENTION_DAYS = 30;

export interface BackupJobLike {
  id: string;
  kind: 'export' | 'import';
  encryption: 'none' | 'aes256gcm';
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  file_size_bytes: number | null;
  error_code: string | null;
  error_message: string | null;
  download_url: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface BackupStatusView {
  tone: 'info' | 'success' | 'error';
  title: string;
  detail: string;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Formats byte counts using the same compact units as the visual baseline. */
export function formatBytes(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe < 1024) {
    return `${Math.round(safe)} B`;
  }
  const kb = safe / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${(mb / 1024).toFixed(2)} GB`;
}

/** Formats an ISO timestamp as local `YYYY-MM-DD HH:mm`. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours(),
  )}:${pad2(date.getMinutes())}`;
}

/** Formats an ISO timestamp as local `YYYY-MM-DD`. */
export function formatDateOnly(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Returns the expiry timestamp for a trashed entry. */
export function trashExpiresAt(deletedAt: string): Date | null {
  const date = new Date(deletedAt);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Date(date.getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** Whole days remaining before permanent purge (minimum 0, rounds up partial days). */
export function trashDaysLeft(deletedAt: string, nowMs: number): number {
  const expires = trashExpiresAt(deletedAt);
  if (!expires) {
    return 0;
  }
  const remainingMs = expires.getTime() - nowMs;
  if (remainingMs <= 0) {
    return 0;
  }
  return Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
}

/** Backup reminder state derived from the last successful export timestamp. */
export function backupReminderText(
  lastBackupAt: string | null,
  nowMs: number,
  hasData: boolean,
): { text: string; overdue: boolean } {
  if (!lastBackupAt) {
    return {
      text: hasData ? '尚未导出过备份，建议现在导出一次' : '尚未导出过备份',
      overdue: hasData,
    };
  }
  const date = new Date(lastBackupAt);
  if (Number.isNaN(date.getTime())) {
    return {
      text: hasData ? '尚未导出过备份，建议现在导出一次' : '尚未导出过备份',
      overdue: hasData,
    };
  }
  const days = Math.max(0, Math.floor((nowMs - date.getTime()) / (24 * 60 * 60 * 1000)));
  const overdue = hasData && nowMs - date.getTime() > 14 * 24 * 60 * 60 * 1000;
  const when = formatDateTime(lastBackupAt);
  if (overdue) {
    return {
      text: `上次导出备份：${when}（${days} 天前）· 超过 14 天，建议重新导出`,
      overdue: true,
    };
  }
  return {
    text: `上次导出备份：${when}${days <= 0 ? '（今天）' : `（${days} 天前）`}`,
    overdue: false,
  };
}

/** Validates the two password fields for encrypted export. */
export function validateExportPassword(password: string, confirm: string): string | null {
  if (password.length < BACKUP_PASSWORD_MIN_LENGTH) {
    return `加密密码至少需要 ${BACKUP_PASSWORD_MIN_LENGTH} 位`;
  }
  if (password.length > 256) {
    return '加密密码不能超过 256 位';
  }
  if (password !== confirm) {
    return '两次输入的密码不一致';
  }
  return null;
}

/** Validates the single password field for encrypted import. */
export function validateImportPassword(password: string): string | null {
  if (!password) {
    return '请输入备份密码';
  }
  if (password.length < BACKUP_PASSWORD_MIN_LENGTH) {
    return `加密密码至少需要 ${BACKUP_PASSWORD_MIN_LENGTH} 位`;
  }
  if (password.length > 256) {
    return '加密密码不能超过 256 位';
  }
  return null;
}

/** Client-side size guard matching the backend 50MB limit. */
export function validateBackupFile(file: { name: string; size: number } | null): string | null {
  if (!file) {
    return '请选择要导入的备份文件';
  }
  if (file.size <= 0) {
    return '备份文件为空，无法导入';
  }
  if (file.size > BACKUP_FILE_MAX_BYTES) {
    return '备份文件不能超过 50MB';
  }
  return null;
}

/** Maps documented backup API / job error codes to readable Chinese copy. */
export function readableBackupError(input: {
  code?: string | null;
  message?: string | null;
  status?: number | null;
}): string {
  const code = input.code ?? '';
  const message = input.message?.trim() ?? '';
  switch (code) {
    case 'BACKUP_DECRYPT_FAILED':
      return '备份密码不正确，或加密备份文件已损坏';
    case 'BACKUP_INVALID_FILE':
      return message || '备份文件损坏、格式或版本不支持';
    case 'BACKUP_PASSWORD_WEAK':
      return '加密备份密码至少需要 8 位';
    case 'BACKUP_IN_PROGRESS':
      return '当前已有进行中的备份导出或导入任务，请稍后再试';
    case 'BACKUP_IMPORT_FAILED':
      return message || '备份导入失败，原有数据已保留';
    case 'ENCRYPTION_FAILED':
      return message || '备份加密失败，请重试';
    case 'SERVICE_UNAVAILABLE':
      return message || '文件存储服务暂不可用，请稍后重试';
    case 'NETWORK_ERROR':
      return '网络异常，请检查连接后重试';
    case 'VALIDATION_FAILED':
      if (message.includes('50MB') || message.includes('过大')) {
        return '备份文件不能超过 50MB';
      }
      return message || '请求参数校验失败';
    default:
      return message || '备份操作失败，请稍后重试';
  }
}

/** Text shown in the live backup job status panel. */
export function describeBackupJob(job: BackupJobLike): BackupStatusView {
  const isExport = job.kind === 'export';
  const action = isExport ? '导出' : '导入';
  if (job.status === 'queued') {
    return {
      tone: 'info',
      title: `备份${action}任务已排队`,
      detail: '服务端 Worker 正在等待处理，请保持页面打开。',
    };
  }
  if (job.status === 'running') {
    return {
      tone: 'info',
      title: `正在${action}备份…`,
      detail: isExport ? '正在打包并加密备份文件，请稍候。' : '正在校验并写入导入数据，请稍候。',
    };
  }
  if (job.status === 'succeeded') {
    if (isExport) {
      return {
        tone: 'success',
        title: '备份已导出',
        detail: job.download_url
          ? `文件约 ${formatBytes(job.file_size_bytes ?? 0)}，浏览器已开始下载。`
          : '备份文件已生成，可稍后在备份历史中重新下载。',
      };
    }
    return {
      tone: 'success',
      title: '备份导入完成',
      detail: '个人设置已按备份恢复。',
    };
  }
  if (job.status === 'cancelled') {
    return {
      tone: 'error',
      title: `备份${action}已取消`,
      detail: '现有数据未被改动，可重新发起。',
    };
  }
  return {
    tone: 'error',
    title: `备份${action}失败`,
    detail: readableBackupError({
      code: job.error_code,
      message: job.error_message,
    }),
  };
}

/** Masks an email address for conservative display in deletion dialogs. */
export function maskAccountEmail(email: string): string {
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at <= 0) {
    return trimmed;
  }
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

/** Returns true when a job is still being processed by the server worker. */
export function isActiveBackupJob(job: BackupJobLike | null | undefined): boolean {
  return job?.status === 'queued' || job?.status === 'running';
}

/** One recycle-bin row rendered by the settings data page (v7). */
export interface TrashEntryView {
  key: string;
  type: 'kb' | 'doc' | 'chat';
  resourceType: 'knowledge_base' | 'document' | 'chat_session';
  id: string;
  name: string;
  deletedAt: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

/**
 * Projects the `/api/v1/trash` overview onto the three v7 recycle-bin
 * categories. Long-term memory entries are intentionally dropped: the v7 data
 * page only lists knowledge bases, documents and conversations.
 */
export function extractTrashEntries(overview: unknown): TrashEntryView[] {
  const record = asRecord(overview);
  if (!record) {
    return [];
  }
  const entries: TrashEntryView[] = [];
  const pushRows = (
    list: unknown,
    type: TrashEntryView['type'],
    resourceType: TrashEntryView['resourceType'],
    nameField: 'name' | 'title',
  ) => {
    if (!Array.isArray(list)) {
      return;
    }
    for (const item of list) {
      const row = asRecord(item);
      if (!row) continue;
      const id = typeof row.id === 'string' ? row.id : '';
      const deletedAt = typeof row.deleted_at === 'string' ? row.deleted_at : '';
      if (!id || !deletedAt) continue;
      const name =
        typeof row[nameField] === 'string' && row[nameField] ? String(row[nameField]) : id;
      entries.push({ key: `${resourceType}:${id}`, type, resourceType, id, name, deletedAt });
    }
  };
  pushRows(record.knowledge_bases, 'kb', 'knowledge_base', 'name');
  pushRows(record.documents, 'doc', 'document', 'name');
  pushRows(record.sessions, 'chat', 'chat_session', 'title');
  return entries;
}

/** Summary shown in the import confirmation modal before overwriting data. */
export interface BackupImportSummary {
  fileName: string;
  exportedAt: string | null;
  hasTrash: boolean;
  trashCount: number;
}

/**
 * Validates a picked backup file's JSON against the shared backup envelope and
 * derives the import summary. Supports the current settings-level export
 * (`data.trash` + optional `include_trash`) as well as the locked prototype
 * sample (`exportedAt` + `data.trashItems`) and legacy table rows for display.
 */
export function parseBackupImportSummary(
  raw: unknown,
  fileName: string,
): BackupImportSummary | null {
  const payload = asRecord(raw);
  if (!payload || payload.format !== 'ragbase-backup') {
    return null;
  }
  const data = asRecord(payload.data);
  if (!data) {
    return null;
  }
  const exportedAtRaw =
    typeof payload.exported_at === 'string'
      ? payload.exported_at
      : typeof payload.exportedAt === 'string'
        ? payload.exportedAt
        : null;
  const exportedAt =
    exportedAtRaw && !Number.isNaN(new Date(exportedAtRaw).getTime()) ? exportedAtRaw : null;
  let trashCount = 0;
  let legacyTrashList = false;
  let structuredTrash = false;
  if (Array.isArray(data.trashItems)) {
    legacyTrashList = true;
    trashCount = data.trashItems.length;
  } else if (asRecord(data.trash)) {
    structuredTrash = true;
    const trash = asRecord(data.trash)!;
    for (const key of ['knowledge_bases', 'documents', 'chat_sessions']) {
      const list = trash[key];
      if (Array.isArray(list)) {
        trashCount += list.length;
      }
    }
  } else {
    for (const key of ['knowledge_bases', 'documents', 'chat_sessions', 'memories']) {
      const list = data[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const row = asRecord(item);
        if (!row) continue;
        if (typeof row.deleted_at === 'string' || row.status === 'deleted') {
          trashCount += 1;
        }
      }
    }
  }
  const hasTrash = legacyTrashList || structuredTrash || payload.include_trash === true;
  return { fileName, exportedAt, hasTrash, trashCount };
}

/** Only http(s) or same-origin relative download URLs are followed by the UI. */
export function isSafeDownloadUrl(url: string): boolean {
  if (url.startsWith('/api/')) {
    return true;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
