import { describe, expect, it } from 'vitest';
import {
  backupReminderText,
  describeBackupJob,
  extractTrashEntries,
  formatBytes,
  formatDateOnly,
  formatDateTime,
  isActiveBackupJob,
  isSafeDownloadUrl,
  maskAccountEmail,
  parseBackupImportSummary,
  readableBackupError,
  trashDaysLeft,
  trashExpiresAt,
  validateBackupFile,
  validateExportPassword,
  validateImportPassword,
  type BackupJobLike,
} from '@/lib/ui/data_backup';

const NOW_MS = Date.parse('2026-12-22T12:00:00+08:00');

function job(overrides: Partial<BackupJobLike> = {}): BackupJobLike {
  return {
    id: 'job-1',
    kind: 'export',
    encryption: 'none',
    status: 'queued',
    file_size_bytes: null,
    error_code: null,
    error_message: null,
    download_url: null,
    created_at: '2026-12-22T04:00:00.000Z',
    finished_at: null,
    ...overrides,
  };
}

describe('data page formatting helpers', () => {
  it('formats byte counts with compact baseline units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(408)).toBe('408 B');
    expect(formatBytes(12697)).toBe('12.4 KB');
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.5 MB');
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
    expect(formatBytes(-10)).toBe('0 B');
  });

  it('formats valid timestamps and tolerates malformed input', () => {
    const iso = '2026-12-21T07:00:00.000Z';
    expect(formatDateTime(iso)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(formatDateOnly(iso)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDateOnly('')).toBe('—');
  });

  it('computes recycle-bin retention expiry and whole remaining days', () => {
    const deletedAt = '2026-12-21T07:00:00.000Z';
    const expires = trashExpiresAt(deletedAt);
    expect(expires?.toISOString()).toBe('2027-01-20T07:00:00.000Z');
    expect(trashDaysLeft(deletedAt, NOW_MS)).toBe(30);
    expect(trashDaysLeft(deletedAt, Date.parse('2027-01-20T06:59:59.000Z'))).toBe(1);
    expect(trashDaysLeft(deletedAt, Date.parse('2027-01-20T07:00:01.000Z'))).toBe(0);
    expect(trashExpiresAt('invalid')).toBeNull();
  });

  it('derives backup reminders from real last successful export time', () => {
    expect(backupReminderText(null, NOW_MS, false)).toEqual({
      text: '尚未导出过备份',
      overdue: false,
    });
    expect(backupReminderText(null, NOW_MS, true)).toEqual({
      text: '尚未导出过备份，建议现在导出一次',
      overdue: true,
    });
    const recent = backupReminderText('2026-12-22T01:00:00.000Z', NOW_MS, true);
    expect(recent.overdue).toBe(false);
    expect(recent.text).toContain('上次导出备份：');
    expect(recent.text).toContain('（今天）');
    const stale = backupReminderText('2026-12-01T07:00:00.000Z', NOW_MS, true);
    expect(stale.overdue).toBe(true);
    expect(stale.text).toContain('超过 14 天，建议重新导出');
    expect(backupReminderText('2026-12-01T07:00:00.000Z', NOW_MS, false).overdue).toBe(false);
  });
});

describe('backup password and file validation', () => {
  it('enforces the documented 8-character encrypted backup minimum and confirmation match', () => {
    expect(validateExportPassword('1234567', '1234567')).toBe('加密密码至少需要 8 位');
    expect(validateExportPassword('12345678', '12345679')).toBe('两次输入的密码不一致');
    expect(validateExportPassword('12345678', '12345678')).toBeNull();
    expect(validateExportPassword('a'.repeat(257), 'a'.repeat(257))).toBe(
      '加密密码不能超过 256 位',
    );
  });

  it('validates the encrypted import password without requiring a confirmation field', () => {
    expect(validateImportPassword('')).toBe('请输入备份密码');
    expect(validateImportPassword('short')).toBe('加密密码至少需要 8 位');
    expect(validateImportPassword('correct-horse')).toBeNull();
  });

  it('rejects empty or oversized import files with readable copy', () => {
    expect(validateBackupFile(null)).toBe('请选择要导入的备份文件');
    expect(validateBackupFile({ name: 'empty.json', size: 0 })).toBe('备份文件为空，无法导入');
    expect(validateBackupFile({ name: 'huge.json', size: 50 * 1024 * 1024 + 1 })).toBe(
      '备份文件不能超过 50MB',
    );
    expect(validateBackupFile({ name: 'ok.json', size: 1024 })).toBeNull();
  });
});

describe('backup job status and error copy', () => {
  it('maps wrong passwords, corrupt files, conflicts and network failures to readable messages', () => {
    expect(readableBackupError({ code: 'BACKUP_DECRYPT_FAILED' })).toBe(
      '备份密码不正确，或加密备份文件已损坏',
    );
    expect(readableBackupError({ code: 'BACKUP_INVALID_FILE' })).toBe(
      '备份文件损坏、格式或版本不支持',
    );
    expect(readableBackupError({ code: 'BACKUP_INVALID_FILE', message: '导入文件不存在' })).toBe(
      '导入文件不存在',
    );
    expect(readableBackupError({ code: 'BACKUP_PASSWORD_WEAK' })).toBe('加密备份密码至少需要 8 位');
    expect(readableBackupError({ code: 'BACKUP_IN_PROGRESS' })).toContain('已有进行中的备份');
    expect(readableBackupError({ code: 'NETWORK_ERROR' })).toBe('网络异常，请检查连接后重试');
    expect(readableBackupError({ code: 'VALIDATION_FAILED', message: '备份文件过大' })).toBe(
      '备份文件不能超过 50MB',
    );
    expect(readableBackupError({ code: 'UNKNOWN' })).toBe('备份操作失败，请稍后重试');
  });

  it('describes each job state truthfully after settings-level import', () => {
    expect(describeBackupJob(job({ status: 'queued' })).title).toBe('备份导出任务已排队');
    expect(describeBackupJob(job({ status: 'running', kind: 'import' })).title).toBe(
      '正在导入备份…',
    );
    const exported = describeBackupJob(
      job({
        status: 'succeeded',
        download_url: '/api/v1/backups/job-1/download?exp=1&sig=x',
        file_size_bytes: 408,
      }),
    );
    expect(exported.tone).toBe('success');
    expect(exported.detail).toContain('408 B');
    const imported = describeBackupJob(job({ status: 'succeeded', kind: 'import' }));
    expect(imported.title).toBe('备份导入完成');
    expect(imported.detail).toContain('个人设置');
    const failed = describeBackupJob(
      job({ status: 'failed', kind: 'import', error_code: 'BACKUP_DECRYPT_FAILED' }),
    );
    expect(failed.tone).toBe('error');
    expect(failed.detail).toBe('备份密码不正确，或加密备份文件已损坏');
    const cancelled = describeBackupJob(job({ status: 'cancelled' }));
    expect(cancelled.title).toBe('备份导出已取消');
  });

  it('only treats queued/running jobs as active and restricts download URLs', () => {
    expect(isActiveBackupJob(job({ status: 'queued' }))).toBe(true);
    expect(isActiveBackupJob(job({ status: 'running' }))).toBe(true);
    expect(isActiveBackupJob(job({ status: 'succeeded' }))).toBe(false);
    expect(isActiveBackupJob(job({ status: 'failed' }))).toBe(false);
    expect(isActiveBackupJob(null)).toBe(false);
    expect(isSafeDownloadUrl('/api/v1/backups/x/download?exp=1&sig=2')).toBe(true);
    expect(isSafeDownloadUrl('https://example.test/file.json')).toBe(true);
    expect(isSafeDownloadUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeDownloadUrl('not a url')).toBe(false);
  });

  it('masks account email addresses for deletion warning copy', () => {
    expect(maskAccountEmail('admin@acme.com')).toBe('ad***@acme.com');
    expect(maskAccountEmail('a@acme.com')).toBe('a***@acme.com');
    expect(maskAccountEmail('not-an-email')).toBe('not-an-email');
  });
});

describe('v7 data page projections', () => {
  it('projects trash overview onto kb, doc and chat entries only', () => {
    const entries = extractTrashEntries({
      counts: { knowledge_bases: 1, documents: 1, sessions: 1, memories: 1, total: 4 },
      knowledge_bases: [
        { id: 'kb-1', name: '客服话术知识库', deleted_at: '2026-12-28T06:20:00.000Z' },
        { id: 'kb-active', name: '未删除库', deleted_at: null },
      ],
      documents: [
        { id: 'doc-1', name: '产品需求文档.pdf', deleted_at: '2026-12-29T02:00:00.000Z' },
        { id: 'doc-live', name: '在线资料', deleted_at: null },
      ],
      sessions: [
        { id: 'chat-1', title: '电力交易规则问答', deleted_at: '2026-12-30T04:00:00.000Z' },
      ],
      memories: [{ id: 'mem-1', content: '旧长期记忆', deleted_at: '2026-12-30T04:00:00.000Z' }],
    });
    expect(entries).toEqual([
      {
        key: 'knowledge_base:kb-1',
        type: 'kb',
        resourceType: 'knowledge_base',
        id: 'kb-1',
        name: '客服话术知识库',
        deletedAt: '2026-12-28T06:20:00.000Z',
      },
      {
        key: 'document:doc-1',
        type: 'doc',
        resourceType: 'document',
        id: 'doc-1',
        name: '产品需求文档.pdf',
        deletedAt: '2026-12-29T02:00:00.000Z',
      },
      {
        key: 'chat_session:chat-1',
        type: 'chat',
        resourceType: 'chat_session',
        id: 'chat-1',
        name: '电力交易规则问答',
        deletedAt: '2026-12-30T04:00:00.000Z',
      },
    ]);
    expect(extractTrashEntries(null)).toEqual([]);
    expect(extractTrashEntries({ knowledge_bases: [{ id: 'no-date', name: 'x' }] })).toEqual([]);
  });

  it('summarizes current, legacy table-row and prototype sample backups for import confirmation', () => {
    const real = parseBackupImportSummary(
      {
        format: 'ragbase-backup',
        version: 2,
        exported_at: '2026-12-31T01:30:00.000Z',
        include_trash: true,
        data: {
          user_settings: { theme: 'dark' },
          trash: {
            knowledge_bases: [{ id: 'k1', status: 'deleted', deleted_at: '2026-12-30T00:00:00Z' }],
            collections: [],
            documents: [{ id: 'd2', deleted_at: '2026-12-29T00:00:00Z' }],
            chunks: [],
            chat_sessions: [{ id: 'c1', status: 'deleted', deleted_at: '2026-12-29T00:00:00Z' }],
            chat_runs: [],
          },
        },
      },
      'ragbase-backup-20261231.json',
    );
    expect(real).toEqual({
      fileName: 'ragbase-backup-20261231.json',
      exportedAt: '2026-12-31T01:30:00.000Z',
      hasTrash: true,
      trashCount: 3,
    });

    const legacyRows = parseBackupImportSummary(
      {
        format: 'ragbase-backup',
        version: 1,
        exported_at: '2026-12-31T01:30:00.000Z',
        include_trash: true,
        data: {
          knowledge_bases: [{ id: 'k1', status: 'deleted', deleted_at: '2026-12-30T00:00:00Z' }],
          documents: [
            { id: 'd1', deleted_at: null },
            { id: 'd2', deleted_at: '2026-12-29T00:00:00Z' },
          ],
          chat_sessions: [{ id: 'c1', deleted_at: null }],
          memories: [{ id: 'm1', deleted_at: '2026-12-28T00:00:00Z' }],
        },
      },
      'legacy-v1.json',
    );
    expect(legacyRows).toEqual({
      fileName: 'legacy-v1.json',
      exportedAt: '2026-12-31T01:30:00.000Z',
      hasTrash: true,
      trashCount: 3,
    });

    const withoutTrash = parseBackupImportSummary(
      {
        format: 'ragbase-backup',
        version: 2,
        exported_at: '2026-12-31T01:30:00.000Z',
        include_trash: false,
        data: { user_settings: {}, trash: null },
      },
      'no-trash.json',
    );
    expect(withoutTrash).toEqual({
      fileName: 'no-trash.json',
      exportedAt: '2026-12-31T01:30:00.000Z',
      hasTrash: false,
      trashCount: 0,
    });

    const legacy = parseBackupImportSummary(
      {
        format: 'ragbase-backup',
        version: 1,
        exportedAt: '2026-12-30T08:00:00.000Z',
        data: { prefs: {}, trashItems: [{ id: 't1' }, { id: 't2' }] },
      },
      'legacy.json',
    );
    expect(legacy).toEqual({
      fileName: 'legacy.json',
      exportedAt: '2026-12-30T08:00:00.000Z',
      hasTrash: true,
      trashCount: 2,
    });

    expect(parseBackupImportSummary({ format: 'other', data: {} }, 'bad.json')).toBeNull();
    expect(
      parseBackupImportSummary({ format: 'ragbase-backup', data: null }, 'bad.json'),
    ).toBeNull();
    expect(parseBackupImportSummary('not json', 'bad.json')).toBeNull();
  });
});
