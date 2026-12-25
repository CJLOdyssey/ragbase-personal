'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  BACKUP_PASSWORD_MIN_LENGTH,
  TRASH_RETENTION_DAYS,
  backupReminderText,
  describeBackupJob,
  formatBytes,
  formatDateOnly,
  formatDateTime,
  isActiveBackupJob,
  isSafeDownloadUrl,
  maskAccountEmail,
  readableBackupError,
  trashDaysLeft,
  trashExpiresAt,
  validateBackupFile,
  validateExportPassword,
  validateImportPassword,
  type BackupJobLike,
} from '@/lib/ui/data_backup';
import type { TrashOverview } from '@/lib/trash/validation';

export interface DataPageStats {
  knowledge_bases: number;
  documents: number;
  chunks: number;
  memories: number;
  trash_count: number;
  trash_bytes: number;
  storage_used_bytes: number;
  storage_quota_bytes: number;
}

export interface SettingsDataClientProps {
  accountEmail: string;
  initialStats: DataPageStats;
  initialLastBackupAt: string | null;
  initialActiveJob: BackupJobLike | null;
  initialTrash: TrashOverview;
  initialKbNames: Record<string, string>;
}

type TrashResourceType = 'knowledge_base' | 'document' | 'chat_session' | 'memory';

interface TrashEntry {
  key: string;
  type: TrashResourceType;
  id: string;
  name: string;
  meta: string;
  deletedAt: string;
  chunkCount: number;
  sizeBytes: number;
  kbId: string | null;
}

interface PendingImport {
  file: File;
  encryption: 'none' | 'aes256gcm';
  password: string | null;
}

type PasswordModalMode = 'export' | 'import' | null;
type DeleteAccountStep = 'confirm' | 'code';

const INCLUDE_TRASH_STORAGE_KEY = 'ragbase_backup_include_trash';
const TRASH_TYPE_LABEL: Record<TrashResourceType, string> = {
  knowledge_base: '知识库',
  document: '资料',
  chat_session: '对话',
  memory: '记忆',
};

function trashKey(type: TrashResourceType, id: string): string {
  return `${type}:${id}`;
}

function buildTrashEntries(overview: TrashOverview, kbNames: Record<string, string>): TrashEntry[] {
  const entries: TrashEntry[] = [];
  for (const kb of overview.knowledge_bases) {
    const deletedAt = kb.deleted_at ?? kb.updated_at;
    entries.push({
      key: trashKey('knowledge_base', kb.id),
      type: 'knowledge_base',
      id: kb.id,
      name: kb.name,
      meta: `${kb.document_count} 份资料 · ${kb.chunk_count} 个分块`,
      deletedAt,
      chunkCount: kb.chunk_count,
      sizeBytes: 0,
      kbId: null,
    });
  }
  for (const doc of overview.documents) {
    const deletedAt = doc.deleted_at ?? doc.updated_at;
    const kbName =
      kbNames[doc.kb_id] ??
      overview.knowledge_bases.find((kb) => kb.id === doc.kb_id)?.name ??
      '未知知识库';
    entries.push({
      key: trashKey('document', doc.id),
      type: 'document',
      id: doc.id,
      name: doc.name,
      meta: `${kbName} · ${doc.chunk_count} 个分块 · ${formatBytes(doc.size_bytes)}`,
      deletedAt,
      chunkCount: doc.chunk_count,
      sizeBytes: doc.size_bytes,
      kbId: doc.kb_id,
    });
  }
  for (const session of overview.sessions) {
    const deletedAt = session.deleted_at ?? session.updated_at;
    entries.push({
      key: trashKey('chat_session', session.id),
      type: 'chat_session',
      id: session.id,
      name: session.title,
      meta: '对话记录',
      deletedAt,
      chunkCount: 0,
      sizeBytes: 0,
      kbId: null,
    });
  }
  for (const memory of overview.memories) {
    const deletedAt = memory.deleted_at ?? memory.updated_at;
    entries.push({
      key: trashKey('memory', memory.id),
      type: 'memory',
      id: memory.id,
      name: memory.content,
      meta: '长期记忆',
      deletedAt,
      chunkCount: 0,
      sizeBytes: 0,
      kbId: null,
    });
  }
  entries.sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime());
  return entries;
}

function trashIcon(type: TrashResourceType): IconName {
  switch (type) {
    case 'knowledge_base':
      return 'database';
    case 'chat_session':
      return 'message-circle';
    case 'memory':
      return 'brain';
    default:
      return 'file-text';
  }
}

function removeEntriesFromOverview(
  overview: TrashOverview,
  entries: readonly TrashEntry[],
): TrashOverview {
  const ids = (type: TrashResourceType) =>
    new Set(entries.filter((entry) => entry.type === type).map((entry) => entry.id));
  const kbIds = ids('knowledge_base');
  const docIds = ids('document');
  const sessionIds = ids('chat_session');
  const memoryIds = ids('memory');
  const knowledge_bases = overview.knowledge_bases.filter((kb) => !kbIds.has(kb.id));
  const documents = overview.documents.filter((doc) => !docIds.has(doc.id));
  const sessions = overview.sessions.filter((session) => !sessionIds.has(session.id));
  const memories = overview.memories.filter((memory) => !memoryIds.has(memory.id));
  const counts = {
    knowledge_bases: Math.max(0, overview.counts.knowledge_bases - kbIds.size),
    documents: Math.max(0, overview.counts.documents - docIds.size),
    sessions: Math.max(0, overview.counts.sessions - sessionIds.size),
    memories: Math.max(0, overview.counts.memories - memoryIds.size),
    total: 0,
  };
  counts.total = counts.knowledge_bases + counts.documents + counts.sessions + counts.memories;
  return { counts, knowledge_bases, documents, sessions, memories };
}

function isBackupJob(value: unknown): value is BackupJobLike {
  if (!value || typeof value !== 'object') return false;
  const job = value as Partial<BackupJobLike>;
  return (
    typeof job.id === 'string' &&
    (job.kind === 'export' || job.kind === 'import') &&
    (job.encryption === 'none' || job.encryption === 'aes256gcm') &&
    typeof job.status === 'string'
  );
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `bk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Data, backup and recycle-bin manager backed by the real server APIs. */
export function SettingsDataClient({
  accountEmail,
  initialStats,
  initialLastBackupAt,
  initialActiveJob,
  initialTrash,
  initialKbNames,
}: SettingsDataClientProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const [stats, setStats] = useState<DataPageStats>(initialStats);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(initialLastBackupAt);
  const [trashOverview, setTrashOverview] = useState<TrashOverview>(initialTrash);
  const [kbNames, setKbNames] = useState<Record<string, string>>(initialKbNames);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const [includeTrash, setIncludeTrash] = useState(false);
  const [activeJob, setActiveJob] = useState<BackupJobLike | null>(initialActiveJob);
  const [startingJob, setStartingJob] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);

  const [passwordModal, setPasswordModal] = useState<PasswordModalMode>(null);
  const [exportPassword, setExportPassword] = useState('');
  const [exportConfirm, setExportConfirm] = useState('');
  const [showExportPassword, setShowExportPassword] = useState(false);
  const [showExportConfirm, setShowExportConfirm] = useState(false);
  const [importPassword, setImportPassword] = useState('');
  const [showImportPassword, setShowImportPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [pendingEncryptedFile, setPendingEncryptedFile] = useState<File | null>(null);

  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [importConfirmError, setImportConfirmError] = useState<string | null>(null);
  const [importPending, setImportPending] = useState(false);

  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [trashQuery, setTrashQuery] = useState('');
  const [trashPendingKeys, setTrashPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [trashError, setTrashError] = useState<string | null>(null);

  const [purgeTargets, setPurgeTargets] = useState<TrashEntry[] | null>(null);
  const [purgePending, setPurgePending] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearPending, setClearPending] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const [accountOpen, setAccountOpen] = useState(false);
  const [accountStep, setAccountStep] = useState<DeleteAccountStep>('confirm');
  const [accountCode, setAccountCode] = useState('');
  const [accountError, setAccountError] = useState<string | null>(null);
  const [accountPending, setAccountPending] = useState(false);
  const [sendCodePending, setSendCodePending] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [accountTick, setAccountTick] = useState(0);

  const aliveRef = useRef(true);
  const jobStartRef = useRef(false);
  const importSubmitRef = useRef(false);
  const trashOpRef = useRef(false);
  const purgeRef = useRef(false);
  const clearRef = useRef(false);
  const accountSendRef = useRef(false);
  const accountDeleteRef = useRef(false);
  const completedJobsRef = useRef<Set<string>>(new Set());
  const standardFileRef = useRef<HTMLInputElement>(null);
  const encryptedFileRef = useRef<HTMLInputElement>(null);
  const exportPasswordRef = useRef<HTMLInputElement>(null);
  const importPasswordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    const kickoff = setTimeout(() => setNowMs(Date.now()), 0);
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      aliveRef.current = false;
      clearTimeout(kickoff);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setStats(initialStats);
    setLastBackupAt(initialLastBackupAt);
    setTrashOverview(initialTrash);
    setKbNames(initialKbNames);
  }, [initialStats, initialLastBackupAt, initialTrash, initialKbNames]);

  useEffect(() => {
    try {
      setIncludeTrash(window.localStorage.getItem(INCLUDE_TRASH_STORAGE_KEY) === '1');
    } catch {
      // Storage can be unavailable in privacy modes; keep the safe default.
    }
  }, []);

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = setInterval(() => setAccountTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  useEffect(() => {
    if (passwordModal === null) return;
    const timer = setTimeout(() => {
      if (passwordModal === 'export') {
        exportPasswordRef.current?.focus();
      } else if (passwordModal === 'import') {
        importPasswordRef.current?.focus();
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [passwordModal]);

  const entries = useMemo(
    () => buildTrashEntries(trashOverview, kbNames),
    [trashOverview, kbNames],
  );
  const visibleEntries = useMemo(() => {
    const query = trashQuery.trim().toLowerCase();
    if (!query) return entries;
    return entries.filter((entry) => entry.name.toLowerCase().includes(query));
  }, [entries, trashQuery]);
  const selectedVisibleEntries = useMemo(
    () => visibleEntries.filter((entry) => selected.has(entry.key)),
    [visibleEntries, selected],
  );
  const allSelected =
    visibleEntries.length > 0 && visibleEntries.every((entry) => selected.has(entry.key));
  const hasData =
    stats.knowledge_bases > 0 ||
    stats.documents > 0 ||
    stats.chunks > 0 ||
    stats.memories > 0 ||
    entries.length > 0;

  const jobActive = isActiveBackupJob(activeJob);
  const backupBusy = startingJob || jobActive || importPending;
  const storagePercent =
    stats.storage_quota_bytes > 0
      ? Math.min(100, (stats.storage_used_bytes / stats.storage_quota_bytes) * 100)
      : 0;
  const storagePercentLabel =
    storagePercent > 0 && storagePercent < 0.1
      ? storagePercent.toFixed(2)
      : `${Math.round(storagePercent * 10) / 10}`;
  const jobView = activeJob ? describeBackupJob(activeJob) : null;
  const reminder =
    nowMs === null
      ? { text: '', overdue: false }
      : backupReminderText(lastBackupAt, nowMs, hasData);

  // ---------------------------------------------------------------------------
  // Backup jobs
  // ---------------------------------------------------------------------------

  const refreshTrash = useCallback(async (): Promise<TrashOverview | null> => {
    try {
      const overview = await apiRequest<TrashOverview>('/api/v1/trash');
      if (!aliveRef.current) return null;
      setTrashOverview(overview);
      setSelected((current) => {
        const keys = new Set(buildTrashEntries(overview, kbNames).map((entry) => entry.key));
        const next = new Set<string>();
        for (const key of current) {
          if (keys.has(key)) next.add(key);
        }
        return next;
      });
      return overview;
    } catch {
      return null;
    }
  }, [kbNames]);

  const finishTerminalJob = useCallback(
    (job: BackupJobLike) => {
      if (completedJobsRef.current.has(job.id)) return;
      completedJobsRef.current.add(job.id);
      if (job.status === 'succeeded') {
        if (job.kind === 'export') {
          setLastBackupAt(job.finished_at ?? new Date().toISOString());
          if (job.download_url && isSafeDownloadUrl(job.download_url)) {
            const anchor = document.createElement('a');
            anchor.href = job.download_url;
            anchor.rel = 'noopener';
            anchor.style.display = 'none';
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
          }
          showToast('备份已导出', 'success');
        } else {
          showToast('导入完成，已排队重建索引', 'success');
          void refreshTrash().then((overview) => {
            if (!overview) return;
            setStats((current) => ({
              ...current,
              trash_count: overview.counts.total,
            }));
          });
        }
        setBackupError(null);
        router.refresh();
      } else if (job.status === 'failed' || job.status === 'cancelled') {
        setBackupError(describeBackupJob(job).title);
      }
    },
    [refreshTrash, router, showToast],
  );

  const finishTerminalRef = useRef(finishTerminalJob);
  useEffect(() => {
    finishTerminalRef.current = finishTerminalJob;
  }, [finishTerminalJob]);

  const activeJobId = activeJob?.id ?? null;
  const activeJobStatus = activeJob?.status ?? null;

  useEffect(() => {
    if (!activeJobId || (activeJobStatus !== 'queued' && activeJobStatus !== 'running')) return;
    const jobId = activeJobId;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const poll = async () => {
      if (cancelled || !aliveRef.current) return;
      try {
        const next = await apiRequest<unknown>(`/api/v1/backups/${jobId}`);
        if (cancelled || !aliveRef.current) return;
        if (!isBackupJob(next)) {
          throw new Error('malformed backup job response');
        }
        failures = 0;
        setActiveJob(next);
        if (isActiveBackupJob(next)) {
          timer = setTimeout(poll, 1200);
        } else {
          finishTerminalRef.current(next);
        }
      } catch (caught) {
        if (cancelled || !aliveRef.current) return;
        if (caught instanceof ApiError) {
          if (
            caught.code === 'BACKUP_NOT_FOUND' ||
            caught.code === 'UNAUTHENTICATED' ||
            caught.code === 'FORBIDDEN'
          ) {
            setActiveJob((current) =>
              current
                ? {
                    ...current,
                    status: 'failed',
                    error_code: caught.code,
                    error_message: caught.message,
                  }
                : current,
            );
            setBackupError(readableBackupError({ code: caught.code, message: caught.message }));
            return;
          }
        }
        failures += 1;
        if (failures >= 5) {
          setBackupError('查询备份任务状态失败，请刷新页面后查看最新进度');
          timer = setTimeout(poll, 5000);
        } else {
          timer = setTimeout(poll, Math.min(4000, 800 * failures));
        }
      }
    };

    timer = setTimeout(poll, 700);
    return () => {
      if (timer) clearTimeout(timer);
      cancelled = true;
    };
  }, [activeJobId, activeJobStatus]);

  async function createExportJob(
    encryption: 'none' | 'aes256gcm',
    password: string | null,
  ): Promise<string | null> {
    if (jobStartRef.current || jobActive) return '当前已有进行中的备份任务';
    jobStartRef.current = true;
    setStartingJob(true);
    setBackupError(null);
    try {
      const body: Record<string, unknown> = {
        encryption,
        include_trash: includeTrash,
      };
      if (encryption === 'aes256gcm') body.password = password ?? '';
      const payload = await apiRequest<unknown>('/api/v1/backups', {
        method: 'POST',
        headers: { 'Idempotency-Key': newIdempotencyKey() },
        body,
      });
      if (!isBackupJob(payload)) {
        throw new Error('malformed backup job response');
      }
      if (!aliveRef.current) return null;
      setActiveJob(payload);
      showToast(payload.kind === 'export' ? '导出任务已提交' : '导入任务已提交', 'info');
      return null;
    } catch (caught) {
      const message = readableBackupError({
        code: caught instanceof ApiError ? caught.code : undefined,
        message: getApiErrorMessage(caught, '创建备份任务失败，请稍后重试'),
        status: caught instanceof ApiError ? caught.status : undefined,
      });
      if (aliveRef.current) setBackupError(message);
      return message;
    } finally {
      jobStartRef.current = false;
      if (aliveRef.current) setStartingJob(false);
    }
  }

  async function handleStandardExport() {
    if (backupBusy) return;
    const error = await createExportJob('none', null);
    if (error) setBackupError(error);
  }

  function openExportPasswordModal() {
    if (backupBusy) return;
    setExportPassword('');
    setExportConfirm('');
    setShowExportPassword(false);
    setShowExportConfirm(false);
    setPasswordError(null);
    setBackupError(null);
    setPasswordModal('export');
  }

  async function submitExportPassword() {
    const validation = validateExportPassword(exportPassword, exportConfirm);
    if (validation) {
      setPasswordError(validation);
      exportPasswordRef.current?.focus();
      return;
    }
    setPasswordError(null);
    const error = await createExportJob('aes256gcm', exportPassword);
    if (!aliveRef.current) return;
    if (error) {
      setPasswordError(error);
      return;
    }
    setPasswordModal(null);
    setExportPassword('');
    setExportConfirm('');
  }

  function toggleIncludeTrash(next: boolean) {
    if (backupBusy) return;
    setIncludeTrash(next);
    try {
      window.localStorage.setItem(INCLUDE_TRASH_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Local persistence is optional; the export request carries the selected value.
    }
  }

  async function submitImport(password: string | null): Promise<string | null> {
    if (!pendingImport || importSubmitRef.current) {
      return '当前没有待导入的备份文件';
    }
    if (jobActive) return '当前已有进行中的备份任务，请稍后再试';
    importSubmitRef.current = true;
    setImportPending(true);
    setImportConfirmError(null);
    setBackupError(null);
    try {
      const form = new FormData();
      form.append('file', pendingImport.file);
      form.append('overwrite', 'true');
      if (password) form.append('password', password);
      const payload = await apiRequest<unknown>('/api/v1/backups/import', {
        method: 'POST',
        headers: { 'Idempotency-Key': newIdempotencyKey() },
        body: form,
      });
      if (!isBackupJob(payload)) {
        throw new Error('malformed backup job response');
      }
      if (!aliveRef.current) return null;
      setPendingImport(null);
      setActiveJob(payload);
      setImportConfirmError(null);
      showToast('导入任务已提交', 'info');
      return null;
    } catch (caught) {
      const message = readableBackupError({
        code: caught instanceof ApiError ? caught.code : undefined,
        message: getApiErrorMessage(caught, '导入备份失败，请检查文件后重试'),
        status: caught instanceof ApiError ? caught.status : undefined,
      });
      if (aliveRef.current) {
        setImportConfirmError(message);
      }
      return message;
    } finally {
      importSubmitRef.current = false;
      if (aliveRef.current) setImportPending(false);
    }
  }

  async function confirmOverwriteImport() {
    if (!pendingImport || importPending) return;
    const error = await submitImport(pendingImport.password);
    if (error) {
      setImportConfirmError(error);
    }
  }

  function handleStandardFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (pendingImport || importPending) return;
    const validation = validateBackupFile(file);
    if (validation) {
      setBackupError(validation);
      return;
    }
    if (!file) return;
    setBackupError(null);
    setImportConfirmError(null);
    setPendingImport({ file, encryption: 'none', password: null });
  }

  function handleEncryptedFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (importPending) return;
    const validation = validateBackupFile(file);
    if (validation) {
      setBackupError(validation);
      return;
    }
    if (!file) return;
    setPendingEncryptedFile(file);
    setImportPassword('');
    setShowImportPassword(false);
    setPasswordError(null);
    setBackupError(null);
    setPasswordModal('import');
  }

  function submitImportPasswordStep() {
    const validation = validateImportPassword(importPassword);
    if (validation) {
      setPasswordError(validation);
      importPasswordRef.current?.focus();
      return;
    }
    if (!pendingEncryptedFile) {
      setPasswordError('请重新选择加密备份文件');
      return;
    }
    setPasswordError(null);
    setImportConfirmError(null);
    setPendingImport({
      file: pendingEncryptedFile,
      encryption: 'aes256gcm',
      password: importPassword,
    });
    setPasswordModal(null);
    setImportPassword('');
  }

  // ---------------------------------------------------------------------------
  // Trash operations
  // ---------------------------------------------------------------------------

  function markTrashPending(keys: readonly string[], pending: boolean) {
    setTrashPendingKeys((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (pending) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  function toggleSelected(key: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function toggleSelectAll(checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      for (const entry of visibleEntries) {
        if (checked) next.add(entry.key);
        else next.delete(entry.key);
      }
      return next;
    });
  }

  async function restoreEntries(targets: readonly TrashEntry[]) {
    if (!targets.length || trashOpRef.current) return;
    trashOpRef.current = true;
    setTrashError(null);
    const keys = targets.map((entry) => entry.key);
    markTrashPending(keys, true);
    const restored: TrashEntry[] = [];
    const failures: string[] = [];
    try {
      for (const entry of targets) {
        try {
          await apiRequest('/api/v1/trash/restore', {
            method: 'POST',
            body: { resource_type: entry.type, id: entry.id },
          });
          restored.push(entry);
        } catch (caught) {
          failures.push(getApiErrorMessage(caught, `${TRASH_TYPE_LABEL[entry.type]}恢复失败`));
        }
      }
      if (!aliveRef.current) return;
      if (restored.length > 0) {
        setTrashOverview((current) => removeEntriesFromOverview(current, restored));
        setStats((current) => ({
          ...current,
          trash_count: Math.max(0, current.trash_count - restored.length),
        }));
        setSelected((current) => {
          const next = new Set(current);
          for (const entry of restored) next.delete(entry.key);
          return next;
        });
        await refreshTrash();
        router.refresh();
      }
      if (failures.length === 0) {
        showToast(`已恢复 ${restored.length} 项内容`, 'success');
      } else {
        const message = `已恢复 ${restored.length} 项，${failures.length} 项失败：${failures[0]}`;
        setTrashError(message);
      }
    } finally {
      trashOpRef.current = false;
      if (aliveRef.current) markTrashPending(keys, false);
    }
  }

  function requestPurge(targets: readonly TrashEntry[]) {
    if (!targets.length || trashOpRef.current) return;
    setPurgeTargets([...targets]);
    setPurgeError(null);
  }

  async function confirmPurge() {
    if (!purgeTargets || purgeRef.current) return;
    purgeRef.current = true;
    setPurgePending(true);
    setPurgeError(null);
    const targets = purgeTargets;
    const keys = targets.map((entry) => entry.key);
    markTrashPending(keys, true);
    const removed: TrashEntry[] = [];
    const failures: string[] = [];
    try {
      for (const entry of targets) {
        try {
          await apiRequest('/api/v1/trash/purge', {
            method: 'POST',
            body: { resource_type: entry.type, id: entry.id },
          });
          removed.push(entry);
        } catch (caught) {
          failures.push(getApiErrorMessage(caught, `${TRASH_TYPE_LABEL[entry.type]}彻底删除失败`));
        }
      }
      if (!aliveRef.current) return;
      if (removed.length > 0) {
        setTrashOverview((current) => removeEntriesFromOverview(current, removed));
        setStats((current) => ({
          ...current,
          trash_count: Math.max(0, current.trash_count - removed.length),
        }));
        setSelected((current) => {
          const next = new Set(current);
          for (const entry of removed) next.delete(entry.key);
          return next;
        });
        await refreshTrash();
        router.refresh();
      }
      if (failures.length === 0) {
        setPurgeTargets(null);
        showToast(`已受理彻底删除 ${removed.length} 项`, 'success');
      } else {
        const message = `已受理 ${removed.length} 项，${failures.length} 项失败：${failures[0]}`;
        setPurgeError(message);
        setTrashError(message);
      }
    } finally {
      purgeRef.current = false;
      if (aliveRef.current) {
        setPurgePending(false);
        markTrashPending(keys, false);
      }
    }
  }

  async function confirmClearTrash() {
    if (clearRef.current) return;
    clearRef.current = true;
    setClearPending(true);
    setClearError(null);
    try {
      await apiRequest('/api/v1/trash/empty', { method: 'POST', body: {} });
      if (!aliveRef.current) return;
      const overview = await refreshTrash();
      if (overview) {
        setTrashOverview(overview);
        setStats((current) => ({ ...current, trash_count: overview.counts.total }));
      } else {
        setTrashOverview((current) => removeEntriesFromOverview(current, entries));
        setStats((current) => ({ ...current, trash_count: 0 }));
      }
      setSelected(new Set());
      setClearOpen(false);
      router.refresh();
      showToast('已受理清空回收站', 'success');
    } catch (caught) {
      const message = getApiErrorMessage(caught, '清空回收站失败，请稍后重试');
      if (!aliveRef.current) return;
      setClearError(message);
      setTrashError(message);
    } finally {
      clearRef.current = false;
      if (aliveRef.current) setClearPending(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Account deletion
  // ---------------------------------------------------------------------------

  function openAccountModal() {
    setAccountStep('confirm');
    setAccountCode('');
    setAccountError(null);
    setCooldownUntil(0);
    setAccountOpen(true);
  }

  async function requestDeleteCode(): Promise<boolean> {
    if (accountSendRef.current) return false;
    if (cooldownUntil > Date.now()) return false;
    accountSendRef.current = true;
    setSendCodePending(true);
    setAccountError(null);
    try {
      await apiRequest('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email: accountEmail, purpose: 'delete_account' },
      });
      if (!aliveRef.current) return false;
      setCooldownUntil(Date.now() + 60_000);
      showToast('注销验证码已发送至当前账号邮箱', 'success');
      return true;
    } catch (caught) {
      const message = getApiErrorMessage(caught, '发送注销验证码失败，请稍后重试');
      if (aliveRef.current) {
        setAccountError(message);
      }
      return false;
    } finally {
      accountSendRef.current = false;
      if (aliveRef.current) setSendCodePending(false);
    }
  }

  async function continueAccountDelete() {
    if (sendCodePending || accountPending) return;
    const sent = await requestDeleteCode();
    if (sent && aliveRef.current) {
      setAccountStep('code');
      setAccountCode('');
      setAccountError(null);
    }
  }

  async function confirmAccountDelete() {
    if (accountDeleteRef.current) return;
    if (!/^\d{6}$/.test(accountCode)) {
      setAccountError('请输入 6 位数字验证码');
      return;
    }
    accountDeleteRef.current = true;
    setAccountPending(true);
    setAccountError(null);
    try {
      await apiRequest('/api/v1/account/delete', {
        method: 'POST',
        body: { code: accountCode },
      });
      if (!aliveRef.current) return;
      showToast('账号已注销，所有登录会话已失效', 'success');
      router.push('/login?deleted=1');
      router.refresh();
    } catch (caught) {
      const message = getApiErrorMessage(caught, '注销账号失败，请检查验证码后重试');
      if (!aliveRef.current) return;
      setAccountError(message);
    } finally {
      accountDeleteRef.current = false;
      if (aliveRef.current) setAccountPending(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Derived view state
  // ---------------------------------------------------------------------------

  // accountTick drives a re-render every second so the countdown stays accurate.
  void accountTick;
  const cooldownSeconds = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
  const trashCount = trashOverview.counts.total;
  const trashHasItems = entries.length > 0;
  const purgeIsBulk = (purgeTargets?.length ?? 0) > 1;

  function purgeTitle(): string {
    const first = purgeTargets?.[0];
    if (!purgeTargets || !first) return '彻底删除';
    if (purgeTargets.length > 1) return '彻底删除所选';
    return `彻底删除${TRASH_TYPE_LABEL[first.type]}`;
  }

  function purgeDescription(): string {
    const first = purgeTargets?.[0];
    if (!purgeTargets || !first) return '';
    if (purgeTargets.length > 1) {
      return `确定彻底删除选中的 ${purgeTargets.length} 项内容吗？`;
    }
    return `确定彻底删除「${first.name}」吗？`;
  }

  function purgeWarning(): string {
    if (!purgeTargets) return '';
    if (purgeTargets.length > 1) {
      const chunks = purgeTargets.reduce((total, entry) => total + entry.chunkCount, 0);
      const bytes = purgeTargets.reduce((total, entry) => total + entry.sizeBytes, 0);
      return `将永久删除这些知识库、资料、对话与记忆及其分块/索引（共 ${chunks} 个分块，约 ${formatBytes(
        bytes,
      )}）；彻底删除后无法恢复，对应存储会被释放。`;
    }
    const entry = purgeTargets[0];
    if (!entry) return '';
    if (entry.type === 'knowledge_base') {
      return '将永久删除该知识库及其全部资料、分块与向量索引，并释放对应存储；彻底删除后无法恢复。';
    }
    if (entry.type === 'document') {
      return `将永久删除该资料及其 ${entry.chunkCount} 个分块与索引（约 ${formatBytes(
        entry.sizeBytes,
      )}），并释放对应存储；彻底删除后无法恢复。`;
    }
    if (entry.type === 'chat_session') {
      return '将永久删除该对话的全部消息记录；彻底删除后无法恢复。';
    }
    return '将永久删除该条长期记忆，回收站中不再保留；彻底删除后无法恢复。';
  }

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page rag-settings-page rag-data-page">
          <div className="rag-settings-top">
            <div className="rag-settings-topin">
              <div className="rag-settings-avatar" aria-hidden="true">
                <Icon name="settings" size={20} />
              </div>
              <div className="rag-settings-titletxt">
                <h1>设置</h1>
                <p>管理界面偏好、长期记忆与本地数据</p>
              </div>
            </div>
          </div>

          <div className="rag-settings-scroll">
            <div className="rag-settings-wrap">
              <div className="rag-settings-layout">
                <aside className="rag-settings-nav" aria-label="设置分区">
                  <div className="rag-settings-navgroup">
                    <div className="rag-settings-navlabel">偏好</div>
                    <Link className="rag-settings-navitem" href="/settings/general">
                      <Icon name="sliders" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">通用</span>
                        <span className="rag-settings-navshort">通用</span>
                      </span>
                    </Link>
                    <Link className="rag-settings-navitem" href="/settings/memory">
                      <Icon name="brain" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">长期记忆</span>
                        <span className="rag-settings-navshort">长期记忆</span>
                      </span>
                      {stats.memories > 0 ? (
                        <span className="rag-settings-navbadge">{stats.memories}</span>
                      ) : null}
                    </Link>
                  </div>
                  <div className="rag-settings-navgroup">
                    <div className="rag-settings-navlabel">数据</div>
                    <Link
                      className="rag-settings-navitem on"
                      href="/settings/data"
                      aria-current="page"
                    >
                      <Icon name="database" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">数据与回收站</span>
                        <span className="rag-settings-navshort">回收站</span>
                      </span>
                      {trashCount > 0 ? (
                        <span className="rag-settings-navbadge">{trashCount}</span>
                      ) : null}
                    </Link>
                  </div>
                </aside>

                <main className="rag-settings-main rag-data-main">
                  {trashError ? (
                    <span className="rag-sr" role="alert">
                      {trashError}
                    </span>
                  ) : null}

                  <div className="rag-settings-head">
                    <div>
                      <div className="rag-settings-eyebrow">个人版 · 账号数据</div>
                      <h2>数据与回收站</h2>
                      <p>管理备份与迁移，并恢复已删除的资料。</p>
                    </div>
                  </div>

                  <section className="rag-data-card" aria-label="数据统计与存储占用">
                    <div className="rag-data-stats">
                      <div className="rag-data-stat">
                        <span>知识库</span>
                        <b>{stats.knowledge_bases}</b>
                      </div>
                      <div className="rag-data-stat">
                        <span>资料</span>
                        <b>{stats.documents}</b>
                      </div>
                      <div className="rag-data-stat">
                        <span>资料分块</span>
                        <b>{stats.chunks}</b>
                      </div>
                      <div className="rag-data-stat">
                        <span>长期记忆</span>
                        <b>{stats.memories}</b>
                      </div>
                      <div className="rag-data-stat">
                        <span>回收站</span>
                        <b>{stats.trash_count}</b>
                      </div>
                    </div>
                    <div className="rag-data-storage">
                      <div className="rag-data-storagerow">
                        <span className="rag-data-storagelabel">
                          <Icon name="database" size={13} />
                          <span>服务端存储占用</span>
                        </span>
                        <b>{formatBytes(stats.storage_used_bytes)}</b>
                      </div>
                      <div
                        className="rag-data-bar"
                        role="progressbar"
                        aria-label="服务端存储占用比例"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(storagePercent * 10) / 10}
                      >
                        <i
                          style={{
                            width:
                              stats.storage_used_bytes > 0
                                ? `${Math.max(1, storagePercent)}%`
                                : '0%',
                          }}
                        />
                      </div>
                      <div className="rag-data-storagesub">
                        服务端可用配额约 {formatBytes(stats.storage_quota_bytes)}（已用{' '}
                        {storagePercentLabel}%）
                      </div>
                      <div className="rag-data-store-split">
                        回收站占用约 {formatBytes(stats.trash_bytes)}（{trashCount} 条，保留{' '}
                        {TRASH_RETENTION_DAYS} 天后自动清除；仍计入存储占用）
                      </div>
                    </div>
                    <div className="rag-data-cap">
                      <Icon name="database" size={13} />
                      <span>
                        数据保存在服务端数据库；API Key 由服务端主
                        <br className="rag-data-br" />
                        机密钥加密（仅防直接查看明文，不能阻止使用此服
                        <br className="rag-data-br" />
                        务器的人），不随备份导出。
                      </span>
                    </div>
                  </section>

                  <section className="rag-data-card rag-data-pad" aria-label="备份与迁移">
                    <div className="rag-data-blockhead">
                      <div>
                        <h3>备份与迁移</h3>
                        <p>导出完整数据用于迁移或恢复，两种备份均不含 API Key，默认不含回收站。</p>
                      </div>
                    </div>

                    {nowMs !== null ? (
                      <div className={`rag-data-backupmeta${reminder.overdue ? ' warn' : ''}`}>
                        <span>
                          <Icon name="clock" size={13} />
                          <span>{reminder.text}</span>
                        </span>
                      </div>
                    ) : null}

                    <label className="rag-data-backupchk">
                      <input
                        type="checkbox"
                        checked={includeTrash}
                        disabled={backupBusy}
                        onChange={(event) => toggleIncludeTrash(event.target.checked)}
                      />
                      <span>
                        导出时包含回收站（<b>不推荐</b>
                        ：已删除的资料仍会写入备份文件；导入备份时回收站会被清空，不会随备份恢复）
                      </span>
                    </label>

                    <div className="rag-data-backups">
                      <div className="rag-data-backup">
                        <h4>
                          <Icon name="download" size={15} />
                          <span>标准备份</span>
                        </h4>
                        <p>未加密 JSON 文件，默认不含回收站，适合本机或可信设备间迁移。</p>
                        <div className="acts">
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={backupBusy}
                            onClick={() => void handleStandardExport()}
                          >
                            导出备份
                          </button>
                          <button
                            type="button"
                            className="btn"
                            disabled={backupBusy}
                            onClick={() => standardFileRef.current?.click()}
                          >
                            导入备份
                          </button>
                        </div>
                      </div>
                      <div className="rag-data-backup">
                        <h4>
                          <Icon name="lock" size={15} />
                          <span>加密备份</span>
                          <span className="rag-data-tag">推荐</span>
                        </h4>
                        <p>
                          至少 {BACKUP_PASSWORD_MIN_LENGTH} 位密码加密导出（PBKDF2 +
                          AES-256-GCM），导入需同一密码；密码遗失无法恢复。
                        </p>
                        <div className="acts">
                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={backupBusy}
                            onClick={openExportPasswordModal}
                          >
                            导出加密备份
                          </button>
                          <button
                            type="button"
                            className="btn"
                            disabled={backupBusy}
                            onClick={() => encryptedFileRef.current?.click()}
                          >
                            导入加密备份
                          </button>
                        </div>
                      </div>
                    </div>

                    {jobView && activeJob ? (
                      <div
                        className={`rag-data-jobstatus ${jobView.tone}`}
                        role="status"
                        aria-live="polite"
                      >
                        <span className="rag-data-jobicon" aria-hidden="true">
                          <Icon
                            name={
                              jobView.tone === 'success'
                                ? 'circle-check'
                                : jobView.tone === 'error'
                                  ? 'circle-alert'
                                  : 'clock'
                            }
                            size={16}
                          />
                        </span>
                        <div className="rag-data-jobtext">
                          <b>{jobView.title}</b>
                          <span>{jobView.detail}</span>
                        </div>
                      </div>
                    ) : null}

                    {backupError ? (
                      <p className="rag-data-error" role="alert">
                        {backupError}
                      </p>
                    ) : null}

                    <input
                      ref={standardFileRef}
                      type="file"
                      accept=".json,application/json"
                      className="rag-sr"
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={handleStandardFileChange}
                    />
                    <input
                      ref={encryptedFileRef}
                      type="file"
                      accept=".json,application/json"
                      className="rag-sr"
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={handleEncryptedFileChange}
                    />
                  </section>

                  <section className="rag-data-card rag-data-pad" aria-label="回收站">
                    <div className="rag-data-blockhead">
                      <div>
                        <h3>回收站</h3>
                        <p>
                          删除的资料会先进入这里，保留 {TRASH_RETENTION_DAYS}{' '}
                          天，到期自动彻底清除；可恢复原内容并重建缺失索引。
                        </p>
                      </div>
                      <div className="rag-data-blockacts">
                        <span className="rag-data-pill">
                          {trashCount} 个 · {formatBytes(stats.trash_bytes)}
                        </span>
                        {trashCount > 0 ? (
                          <button
                            type="button"
                            className="btn"
                            disabled={trashPendingKeys.size > 0}
                            onClick={() => {
                              setClearOpen(true);
                              setClearError(null);
                            }}
                          >
                            <Icon name="trash" size={13} />
                            <span>清空</span>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {trashCount === 0 || !trashHasItems ? (
                      <div className="rag-data-empty">
                        <span className="ico">
                          <Icon name="trash" size={20} />
                        </span>
                        <b>回收站是空的</b>
                        <span>
                          删除的资料会先保存在这里，保留 {TRASH_RETENTION_DAYS} 天，可随时恢复。
                        </span>
                      </div>
                    ) : (
                      <>
                        <div className="rag-data-trashbar">
                          {trashCount > 5 ? (
                            <div className="rag-data-search">
                              <span className="ico">
                                <Icon name="search" size={14} />
                              </span>
                              <input
                                type="search"
                                value={trashQuery}
                                placeholder="搜索资料名称或原知识库"
                                aria-label="搜索回收站"
                                onChange={(event) => setTrashQuery(event.target.value)}
                              />
                            </div>
                          ) : null}
                          <div className="rag-data-bulk">
                            {visibleEntries.length > 0 ? (
                              <label className="rag-data-chk">
                                <input
                                  type="checkbox"
                                  checked={allSelected}
                                  onChange={(event) => toggleSelectAll(event.target.checked)}
                                />
                                <span>全选</span>
                              </label>
                            ) : null}
                            <span className="rag-data-selcount">
                              {selectedVisibleEntries.length > 0
                                ? `已选 ${selectedVisibleEntries.length}`
                                : ''}
                            </span>
                            <button
                              type="button"
                              className="btn"
                              disabled={
                                selectedVisibleEntries.length === 0 ||
                                trashPendingKeys.size > 0 ||
                                purgePending
                              }
                              onClick={() => void restoreEntries(selectedVisibleEntries)}
                            >
                              恢复所选
                            </button>
                            <button
                              type="button"
                              className="btn"
                              disabled={
                                selectedVisibleEntries.length === 0 ||
                                trashPendingKeys.size > 0 ||
                                purgePending
                              }
                              onClick={() => requestPurge(selectedVisibleEntries)}
                            >
                              彻底删除所选
                            </button>
                          </div>
                        </div>

                        {visibleEntries.length === 0 ? (
                          <div className="rag-data-emptyfilter">
                            没有匹配「{trashQuery.trim()}」的内容
                          </div>
                        ) : (
                          <div className="rag-data-trashlist">
                            {visibleEntries.map((entry) => {
                              const expires = trashExpiresAt(entry.deletedAt);
                              const daysLeft =
                                nowMs === null ? null : trashDaysLeft(entry.deletedAt, nowMs);
                              const pending = trashPendingKeys.has(entry.key);
                              return (
                                <div className="rag-data-trashrow" key={entry.key}>
                                  <span className="rag-data-rowchk">
                                    <input
                                      type="checkbox"
                                      aria-label={`选择${TRASH_TYPE_LABEL[entry.type]}「${entry.name}」`}
                                      checked={selected.has(entry.key)}
                                      disabled={pending}
                                      onChange={(event) =>
                                        toggleSelected(entry.key, event.target.checked)
                                      }
                                    />
                                  </span>
                                  <div className="rag-data-trashmain">
                                    <span className="rag-data-trashticon">
                                      <Icon name={trashIcon(entry.type)} size={16} />
                                    </span>
                                    <div className="rag-data-trashtxt">
                                      <div className="rag-data-trashname">{entry.name}</div>
                                      <div className="rag-data-trashsub">
                                        {entry.meta} · 删除于 {formatDateTime(entry.deletedAt)}
                                        {daysLeft !== null ? (
                                          <>
                                            {' '}
                                            <span
                                              className={`rag-data-expire${
                                                daysLeft <= 3 ? ' soon' : ''
                                              }`}
                                            >
                                              剩余 {daysLeft} 天
                                            </span>{' '}
                                            <span>
                                              （{formatDateOnly(expires?.toISOString())} 自动清除）
                                            </span>
                                          </>
                                        ) : null}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="rag-data-trashacts">
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      disabled={pending || trashPendingKeys.size > 0}
                                      onClick={() => void restoreEntries([entry])}
                                    >
                                      恢复
                                    </button>
                                    <button
                                      type="button"
                                      className="btn"
                                      disabled={
                                        pending || trashPendingKeys.size > 0 || purgePending
                                      }
                                      onClick={() => requestPurge([entry])}
                                    >
                                      彻底删除
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </section>

                  <section
                    className="rag-data-card rag-data-pad rag-data-danger"
                    aria-label="注销账号"
                  >
                    <div>
                      <h3>注销账号</h3>
                      <p>
                        永久删除账号及全部知识库、资料、对话、记忆、配置与回收站，立即生效且不可恢复。操作前请先导出备份。
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn rag-data-dangerbtn"
                      onClick={openAccountModal}
                    >
                      <Icon name="trash" size={13} />
                      <span>注销账号</span>
                    </button>
                  </section>
                </main>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Encrypted export / encrypted import password dialogs */}
      <Modal
        open={passwordModal !== null}
        title={passwordModal === 'export' ? '导出加密备份' : '导入加密备份'}
        backdropClassName="rag-data-backdrop"
        panelClassName="rag-data-modal"
        onClose={() => {
          if (startingJob) return;
          setPasswordModal(null);
          setPasswordError(null);
          setPendingEncryptedFile(null);
        }}
        closeOnBackdrop={!startingJob}
        hideClose={startingJob}
        footer={
          <>
            <button
              type="button"
              className="rag-data-btn-default"
              disabled={startingJob}
              onClick={() => {
                setPasswordModal(null);
                setPasswordError(null);
                setPendingEncryptedFile(null);
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="rag-data-btn-primary"
              disabled={startingJob}
              onClick={() =>
                passwordModal === 'export'
                  ? void submitExportPassword()
                  : submitImportPasswordStep()
              }
            >
              {startingJob ? '提交中…' : passwordModal === 'export' ? '加密并导出' : '下一步'}
            </button>
          </>
        }
      >
        {passwordModal === 'export' ? (
          <>
            <p className="rag-data-modaldesc">
              设置用于加密备份的密码，至少 {BACKUP_PASSWORD_MIN_LENGTH} 位。备份使用 PBKDF2 +
              AES-256-GCM 加密，密码遗失将无法恢复。当前设置：
              {includeTrash ? '包含回收站' : '不包含回收站'}。
            </p>
            <div className="rag-data-field">
              <label className="rag-data-flabel" htmlFor="ragDataExportPassword">
                加密密码
              </label>
              <div className="rag-data-inputwrap">
                <input
                  ref={exportPasswordRef}
                  id="ragDataExportPassword"
                  className="rag-data-inp"
                  type={showExportPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={`至少 ${BACKUP_PASSWORD_MIN_LENGTH} 位`}
                  value={exportPassword}
                  disabled={startingJob}
                  aria-invalid={Boolean(passwordError)}
                  aria-describedby={passwordError ? 'ragDataExportPasswordError' : undefined}
                  onChange={(event) => {
                    setExportPassword(event.target.value);
                    setPasswordError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void submitExportPassword();
                    }
                  }}
                />
                <button
                  type="button"
                  className="rag-data-eye"
                  aria-label={showExportPassword ? '隐藏加密密码' : '显示加密密码'}
                  title={showExportPassword ? '隐藏密码' : '显示密码'}
                  disabled={startingJob}
                  onClick={() => setShowExportPassword((value) => !value)}
                >
                  <Icon name={showExportPassword ? 'eye-off' : 'eye'} size={16} />
                </button>
              </div>
            </div>
            <div className="rag-data-field">
              <label className="rag-data-flabel" htmlFor="ragDataExportConfirm">
                确认密码
              </label>
              <div className="rag-data-inputwrap">
                <input
                  id="ragDataExportConfirm"
                  className="rag-data-inp"
                  type={showExportConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="再输入一次"
                  value={exportConfirm}
                  disabled={startingJob}
                  aria-invalid={Boolean(passwordError)}
                  aria-describedby={passwordError ? 'ragDataExportPasswordError' : undefined}
                  onChange={(event) => {
                    setExportConfirm(event.target.value);
                    setPasswordError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void submitExportPassword();
                    }
                  }}
                />
                <button
                  type="button"
                  className="rag-data-eye"
                  aria-label={showExportConfirm ? '隐藏确认密码' : '显示确认密码'}
                  title={showExportConfirm ? '隐藏密码' : '显示密码'}
                  disabled={startingJob}
                  onClick={() => setShowExportConfirm((value) => !value)}
                >
                  <Icon name={showExportConfirm ? 'eye-off' : 'eye'} size={16} />
                </button>
              </div>
            </div>
            <p
              id="ragDataExportPasswordError"
              className="rag-data-v24err"
              role={passwordError ? 'alert' : undefined}
            >
              {passwordError ?? ''}
            </p>
          </>
        ) : (
          <>
            <p className="rag-data-modaldesc">
              输入导出该备份时设置的密码。密码错误或文件损坏将无法导入，且不会改动现有数据。
              {includeTrash ? '当前设置：包含回收站。' : ''}
            </p>
            <div className="rag-data-field">
              <label className="rag-data-flabel" htmlFor="ragDataImportPassword">
                备份密码
              </label>
              <div className="rag-data-inputwrap">
                <input
                  ref={importPasswordRef}
                  id="ragDataImportPassword"
                  className="rag-data-inp"
                  type={showImportPassword ? 'text' : 'password'}
                  autoComplete="off"
                  placeholder={`至少 ${BACKUP_PASSWORD_MIN_LENGTH} 位`}
                  value={importPassword}
                  aria-invalid={Boolean(passwordError)}
                  aria-describedby={passwordError ? 'ragDataImportPasswordError' : undefined}
                  onChange={(event) => {
                    setImportPassword(event.target.value);
                    setPasswordError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      submitImportPasswordStep();
                    }
                  }}
                />
                <button
                  type="button"
                  className="rag-data-eye"
                  aria-label={showImportPassword ? '隐藏备份密码' : '显示备份密码'}
                  title={showImportPassword ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowImportPassword((value) => !value)}
                >
                  <Icon name={showImportPassword ? 'eye-off' : 'eye'} size={16} />
                </button>
              </div>
            </div>
            <p
              id="ragDataImportPasswordError"
              className="rag-data-v24err"
              role={passwordError ? 'alert' : undefined}
            >
              {passwordError ?? ''}
            </p>
            {pendingEncryptedFile ? (
              <p className="rag-data-filehint">已选择：{pendingEncryptedFile.name}</p>
            ) : null}
          </>
        )}
      </Modal>

      {/* Overwrite import confirmation */}
      <Modal
        open={Boolean(pendingImport)}
        title={pendingImport?.encryption === 'aes256gcm' ? '导入加密备份' : '导入标准备份'}
        backdropClassName="rag-data-backdrop"
        panelClassName="rag-data-modal"
        onClose={() => {
          if (importPending) return;
          setPendingImport(null);
          setImportConfirmError(null);
        }}
        closeOnBackdrop={!importPending}
        hideClose={importPending}
        footer={
          <>
            <button
              type="button"
              className="rag-data-btn-default"
              disabled={importPending}
              onClick={() => {
                setPendingImport(null);
                setImportConfirmError(null);
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="rag-data-btn-danger"
              disabled={importPending}
              onClick={() => void confirmOverwriteImport()}
            >
              {importPending ? '导入中…' : '覆盖并导入'}
            </button>
          </>
        }
      >
        <p className="rag-data-confirmtext">
          确定用「{pendingImport?.file.name}」覆盖当前账号的全部数据吗？
        </p>
        <p className="rag-data-warn">
          知识库、资料、分块与向量索引、对话、记忆、模型服务配置和回收站将被备份内容整体替换；当前回收站会被清空且不会随备份恢复。导入失败时服务端会整体回滚，不影响现有数据。导入成功后资料分块将标记为待重建，并自动排队重建索引。
        </p>
        {importConfirmError ? (
          <p className="rag-data-error" role="alert">
            {importConfirmError}
          </p>
        ) : null}
      </Modal>

      {/* Permanent purge confirmation */}
      <Modal
        open={Boolean(purgeTargets)}
        title={purgeTitle()}
        backdropClassName="rag-data-backdrop"
        panelClassName="rag-data-modal"
        onClose={() => {
          if (purgePending) return;
          setPurgeTargets(null);
          setPurgeError(null);
        }}
        closeOnBackdrop={!purgePending}
        hideClose={purgePending}
        footer={
          <>
            <button
              type="button"
              className="rag-data-btn-default"
              disabled={purgePending}
              onClick={() => {
                setPurgeTargets(null);
                setPurgeError(null);
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="rag-data-btn-danger"
              disabled={purgePending}
              onClick={() => void confirmPurge()}
            >
              {purgePending ? '删除中…' : purgeIsBulk ? '彻底删除所选' : '彻底删除'}
            </button>
          </>
        }
      >
        <p className="rag-data-confirmtext">{purgeDescription()}</p>
        <p className="rag-data-warn">{purgeWarning()}</p>
        {purgeError ? (
          <p className="rag-data-error" role="alert">
            {purgeError}
          </p>
        ) : null}
      </Modal>

      {/* Empty trash confirmation */}
      <Modal
        open={clearOpen}
        title="清空回收站"
        backdropClassName="rag-data-backdrop"
        panelClassName="rag-data-modal"
        onClose={() => {
          if (clearPending) return;
          setClearOpen(false);
          setClearError(null);
        }}
        closeOnBackdrop={!clearPending}
        hideClose={clearPending}
        footer={
          <>
            <button
              type="button"
              className="rag-data-btn-default"
              disabled={clearPending}
              onClick={() => {
                setClearOpen(false);
                setClearError(null);
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="rag-data-btn-danger"
              disabled={clearPending}
              onClick={() => void confirmClearTrash()}
            >
              {clearPending ? '清空中…' : '清空回收站'}
            </button>
          </>
        }
      >
        <p className="rag-data-confirmtext">确定清空回收站中的全部 {trashCount} 项内容吗？</p>
        <p className="rag-data-warn">
          将永久删除回收站内所有知识库、资料、对话与记忆及其分块/索引（约{' '}
          {formatBytes(stats.trash_bytes)}）；彻底删除后无法恢复，对应存储会被释放。此操作无法撤销。
        </p>
        {clearError ? (
          <p className="rag-data-error" role="alert">
            {clearError}
          </p>
        ) : null}
      </Modal>

      {/* Account deletion: confirmation + emailed verification code */}
      <Modal
        open={accountOpen}
        title="注销账号"
        backdropClassName="rag-data-backdrop"
        panelClassName="rag-data-modal"
        onClose={() => {
          if (accountPending || sendCodePending) return;
          setAccountOpen(false);
          setAccountError(null);
          setAccountCode('');
          setAccountStep('confirm');
        }}
        closeOnBackdrop={!accountPending && !sendCodePending}
        hideClose={accountPending || sendCodePending}
        footer={
          accountStep === 'confirm' ? (
            <>
              <button
                type="button"
                className="rag-data-btn-default"
                disabled={sendCodePending || accountPending}
                onClick={() => {
                  setAccountOpen(false);
                  setAccountError(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="rag-data-btn-danger"
                disabled={sendCodePending || accountPending}
                onClick={() => void continueAccountDelete()}
              >
                {sendCodePending ? '发送验证码…' : '继续注销'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="rag-data-btn-default"
                disabled={accountPending}
                onClick={() => {
                  setAccountOpen(false);
                  setAccountError(null);
                  setAccountCode('');
                  setAccountStep('confirm');
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="rag-data-btn-danger"
                disabled={accountPending || accountCode.length !== 6}
                onClick={() => void confirmAccountDelete()}
              >
                {accountPending ? '注销中…' : '注销并删除全部数据'}
              </button>
            </>
          )
        }
      >
        {accountStep === 'confirm' ? (
          <>
            <p className="rag-data-confirmtext">
              确定注销当前账号吗？此操作立即生效，且<strong>无法恢复</strong>。
            </p>
            <ul className="rag-data-dangerlist">
              <li>账号将立即停用，当前及全部设备的登录会话立即失效。</li>
              <li>
                知识库、资料、分块与向量索引、对话、记忆、模型服务配置、回收站与备份文件会被永久删除。
              </li>
              <li>邮箱会被释放并允许重新注册，但已有账号与内容无法恢复。</li>
              <li>操作前请先导出备份；备份文件不包含 API Key。</li>
            </ul>
            <p className="rag-data-warn">
              下一步会向账号邮箱 {maskAccountEmail(accountEmail)}{' '}
              发送一次性验证码，输入验证码后才会执行永久删除。
            </p>
            {accountError ? (
              <p className="rag-data-error" role="alert">
                {accountError}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <p className="rag-data-confirmtext">
              验证码已发送至 {maskAccountEmail(accountEmail)}，请输入 6 位数字验证码。
            </p>
            <p className="rag-data-warn">
              提交后账号及全部数据将立即永久删除，当前及全部设备的登录会话失效，且无法恢复。
            </p>
            <div className="rag-data-field">
              <label className="rag-data-flabel" htmlFor="ragDataAccountCode">
                注销验证码
              </label>
              <div className="rag-data-coderow">
                <input
                  id="ragDataAccountCode"
                  className="rag-data-inp rag-data-codeinp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6 位数字"
                  value={accountCode}
                  disabled={accountPending}
                  aria-invalid={Boolean(accountError)}
                  aria-describedby={accountError ? 'ragDataAccountCodeError' : undefined}
                  onChange={(event) => {
                    setAccountCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                    setAccountError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void confirmAccountDelete();
                    }
                  }}
                />
                <button
                  type="button"
                  className="rag-data-btn-default rag-data-resend"
                  disabled={sendCodePending || accountPending || cooldownSeconds > 0}
                  onClick={() => void requestDeleteCode()}
                >
                  {sendCodePending
                    ? '发送中…'
                    : cooldownSeconds > 0
                      ? `重新发送（${cooldownSeconds}s）`
                      : '重新发送'}
                </button>
              </div>
            </div>
            <p
              id="ragDataAccountCodeError"
              className="rag-data-v24err"
              role={accountError ? 'alert' : undefined}
            >
              {accountError ?? ''}
            </p>
          </>
        )}
      </Modal>
    </div>
  );
}
