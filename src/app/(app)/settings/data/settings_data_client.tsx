'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { SettingsIcon } from '@/components/settings/settings_icons';
import { SettingsV7Shell, useSettingsToast } from '@/components/settings/settings_v7_shell';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  describeBackupJob,
  extractTrashEntries,
  formatDateTime,
  isActiveBackupJob,
  isSafeDownloadUrl,
  parseBackupImportSummary,
  readableBackupError,
  TRASH_RETENTION_DAYS,
  trashDaysLeft,
  validateBackupFile,
  type BackupImportSummary,
  type BackupJobLike,
  type TrashEntryView,
} from '@/lib/ui/data_backup';
import {
  settingsText,
  type SettingsLanguage,
  type SettingsTextKey,
} from '@/lib/ui/settings_v7_text';

type Translator = (key: SettingsTextKey) => string;
type TrashFilter = 'all' | TrashEntryView['type'];
type ToastFn = (message: string) => void;

type DataModalState =
  | { type: 'deleteTrash'; entry: TrashEntryView }
  | { type: 'clearTrash' }
  | { type: 'importBackup'; file: File; summary: BackupImportSummary }
  | { type: 'deleteAccount' }
  | null;

export interface SettingsDataClientProps {
  language: SettingsLanguage;
  accountEmail: string;
  /** `/api/v1/trash` overview loaded by the server page. */
  initialTrash: unknown;
  initialActiveJob: BackupJobLike | null;
  /** Server render timestamp so the first client render matches the server markup. */
  nowIso: string;
}

const BACKUP_INCLUDE_TRASH_KEY = 'ragbase_backup_include_trash';
const CODE_COOLDOWN_SECONDS = 60;
const JOB_POLL_FIRST_MS = 700;
const JOB_POLL_INTERVAL_MS = 1000;
const JOB_POLL_MAX_FAILURES = 3;

const TRASH_KIND_META: Record<
  TrashEntryView['type'],
  { icon: string; labelKey: 'trashKB' | 'trashDoc' | 'trashChat' }
> = {
  kb: { icon: 'database', labelKey: 'trashKB' },
  doc: { icon: 'file', labelKey: 'trashDoc' },
  chat: { icon: 'chat', labelKey: 'trashChat' },
};

const TRASH_FILTERS: ReadonlyArray<{
  key: TrashFilter;
  labelKey: 'trashAll' | 'trashKB' | 'trashDoc' | 'trashChat';
}> = [
  { key: 'all', labelKey: 'trashAll' },
  { key: 'kb', labelKey: 'trashKB' },
  { key: 'doc', labelKey: 'trashDoc' },
  { key: 'chat', labelKey: 'trashChat' },
];

const JOB_STATUSES: ReadonlyArray<BackupJobLike['status']> = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
];

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function fillTemplate(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

function newIdempotencyKey(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to a timestamp-based key when randomUUID is unavailable.
  }
  return `backup-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function parseBackupJob(raw: unknown): BackupJobLike | null {
  const record = asRecord(raw);
  if (!record) {
    return null;
  }
  const id = typeof record.id === 'string' ? record.id : '';
  const kind = record.kind === 'export' || record.kind === 'import' ? record.kind : null;
  const status = JOB_STATUSES.includes(record.status as BackupJobLike['status'])
    ? (record.status as BackupJobLike['status'])
    : null;
  if (!id || !kind || !status) {
    return null;
  }
  return {
    id,
    kind,
    encryption: record.encryption === 'aes256gcm' ? 'aes256gcm' : 'none',
    status,
    file_size_bytes: typeof record.file_size_bytes === 'number' ? record.file_size_bytes : null,
    error_code: typeof record.error_code === 'string' ? record.error_code : null,
    error_message: typeof record.error_message === 'string' ? record.error_message : null,
    download_url: typeof record.download_url === 'string' ? record.download_url : null,
    created_at: typeof record.created_at === 'string' ? record.created_at : '',
    finished_at: typeof record.finished_at === 'string' ? record.finished_at : null,
  };
}

/** Starts the browser download for a finished export job. */
function triggerBackupDownload(url: string): void {
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch {
    // A blocked download must not break the page; the toast still reports success.
  }
}

/** Registers the shell-provided toast so page-level handlers can announce results. */
function ToastBridge({ onReady }: { onReady: (showToast: ToastFn) => void }) {
  const { showToast } = useSettingsToast();
  useEffect(() => {
    onReady(showToast);
  }, [onReady, showToast]);
  return null;
}

function ModalShell({
  title,
  closeLabel,
  size = 'modal-sm',
  dismissOnOverlay = true,
  onClose,
  footer,
  children,
}: {
  title: string;
  closeLabel: string;
  size?: 'modal-xs' | 'modal-sm';
  dismissOnOverlay?: boolean;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className="modal-overlay"
      onClick={(event) => {
        if (dismissOnOverlay && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div className="modal-head">
          <div>
            <h3 id="modalTitle">{title}</h3>
          </div>
          <button type="button" className="icon-btn" aria-label={closeLabel} onClick={onClose}>
            <SettingsIcon name="close" size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        <div className="modal-foot">{footer}</div>
      </div>
    </div>
  );
}

function DeleteTrashModal({
  tr,
  entry,
  onClose,
  onDeleted,
}: {
  tr: Translator;
  entry: TrashEntryView;
  onClose: () => void;
  onDeleted: (entry: TrashEntryView) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const pendingRef = useRef(false);

  async function confirm() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError('');
    try {
      await apiRequest<unknown>('/api/v1/trash/purge', {
        method: 'POST',
        body: { resource_type: entry.resourceType, id: entry.id },
      });
      onDeleted(entry);
    } catch (caught) {
      setError(getApiErrorMessage(caught, '彻底删除失败，请稍后重试'));
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <ModalShell
      size="modal-xs"
      title={tr('trashDeleteTitle')}
      closeLabel={tr('close')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={onClose}>
            {tr('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            style={{ flex: 1 }}
            disabled={pending}
            onClick={() => void confirm()}
          >
            {tr('trashDelete')}
          </button>
        </>
      }
    >
      <p className="modal-note">{fillTemplate(tr('trashDeleteDesc'), { name: entry.name })}</p>
      {error ? (
        <div className="modal-error" role="alert">
          {error}
        </div>
      ) : null}
    </ModalShell>
  );
}

function ClearTrashModal({
  tr,
  count,
  onClose,
  onCleared,
}: {
  tr: Translator;
  count: number;
  onClose: () => void;
  onCleared: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const pendingRef = useRef(false);

  async function confirm() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError('');
    try {
      await apiRequest<unknown>('/api/v1/trash/empty', { method: 'POST', body: {} });
      onCleared();
    } catch (caught) {
      setError(getApiErrorMessage(caught, '清空回收站失败，请稍后重试'));
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <ModalShell
      size="modal-xs"
      title={tr('trashClearTitle')}
      closeLabel={tr('close')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={onClose}>
            {tr('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            style={{ flex: 1 }}
            disabled={pending}
            onClick={() => void confirm()}
          >
            {tr('trashClear')}
          </button>
        </>
      }
    >
      <p className="modal-note">{fillTemplate(tr('trashClearDesc'), { count })}</p>
      {error ? (
        <div className="modal-error" role="alert">
          {error}
        </div>
      ) : null}
    </ModalShell>
  );
}

function ImportBackupModal({
  tr,
  file,
  summary,
  onClose,
  onQueued,
}: {
  tr: Translator;
  file: File;
  summary: BackupImportSummary;
  onClose: () => void;
  onQueued: (job: BackupJobLike) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const pendingRef = useRef(false);
  const dateLabel = summary.exportedAt ? formatDateTime(summary.exportedAt) : '—';
  const summaryText = summary.hasTrash
    ? fillTemplate(tr('backupSummary'), { date: dateLabel, count: summary.trashCount })
    : fillTemplate(tr('backupSummaryNoTrash'), { date: dateLabel });

  async function confirm() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('overwrite', 'true');
      const created = await apiRequest<unknown>('/api/v1/backups/import', {
        method: 'POST',
        headers: { 'Idempotency-Key': newIdempotencyKey() },
        body: form,
      });
      const job = parseBackupJob(created);
      if (!job) {
        throw new ApiError({
          code: 'BACKUP_INVALID_FILE',
          message: '备份文件损坏、格式或版本不支持',
          status: 400,
        });
      }
      onQueued(job);
    } catch (caught) {
      setError(
        readableBackupError({
          code: caught instanceof ApiError ? caught.code : null,
          message: caught instanceof ApiError ? caught.message : '',
          status: caught instanceof ApiError ? caught.status : null,
        }),
      );
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <ModalShell
      size="modal-sm"
      title={tr('backupImportTitle')}
      closeLabel={tr('close')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {tr('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() => void confirm()}
          >
            {tr('backupConfirm')}
          </button>
        </>
      }
    >
      <p className="modal-note">
        {tr(summary.hasTrash ? 'backupImportDesc' : 'backupImportDescNoTrash')}
      </p>
      <div className="backup-file-box">
        <SettingsIcon name="file" size={16} />
        <span>{file.name}</span>
      </div>
      <div className="field-hint" style={{ marginTop: 10 }}>
        {summaryText}
      </div>
      {error ? (
        <div className="modal-error" role="alert">
          {error}
        </div>
      ) : null}
    </ModalShell>
  );
}

function DeleteAccountModal({
  tr,
  email,
  onClose,
  onDeleted,
}: {
  tr: Translator;
  email: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { showToast } = useSettingsToast();
  const [step, setStep] = useState<1 | 2>(1);
  const [ack, setAck] = useState(false);
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const sendingRef = useRef(false);
  const submittingRef = useRef(false);
  const codeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (step !== 2) return;
    const timer = setTimeout(() => codeInputRef.current?.focus({ preventScroll: true }), 30);
    return () => clearTimeout(timer);
  }, [step]);

  async function sendCode() {
    if (sendingRef.current || cooldown > 0) return;
    sendingRef.current = true;
    setSending(true);
    setError('');
    try {
      await apiRequest<void>('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email, purpose: 'delete_account' },
      });
      setCodeSent(true);
      setCooldown(CODE_COOLDOWN_SECONDS);
      showToast(tr('deleteCodeSent'));
    } catch (caught) {
      setError(getApiErrorMessage(caught, '验证码发送失败，请稍后重试'));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function confirm() {
    if (submittingRef.current) return;
    const trimmed = code.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setError(tr('deleteCodeRequired'));
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      await apiRequest<void>('/api/v1/account/delete', {
        method: 'POST',
        body: { code: trimmed },
      });
      onDeleted();
    } catch (caught) {
      setError(getApiErrorMessage(caught, '注销失败，请稍后重试'));
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (step === 1) {
    return (
      <ModalShell
        size="modal-sm"
        title={tr('deleteAccountTitle')}
        closeLabel={tr('close')}
        dismissOnOverlay={false}
        onClose={onClose}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {tr('cancel')}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              id="deleteNextBtn"
              disabled={!ack}
              onClick={() => {
                if (!ack) {
                  setError(tr('deleteAckRequired'));
                  return;
                }
                setError('');
                setStep(2);
              }}
            >
              {tr('deleteAccountNext')}
            </button>
          </>
        }
      >
        <p className="modal-note">{tr('deleteAccountStep1Desc')}</p>
        <ul className="warning-list">
          <li>{tr('deleteWarning1')}</li>
          <li>{tr('deleteWarning2')}</li>
          <li>{tr('deleteWarning3')}</li>
        </ul>
        <label className="check-row" style={{ marginTop: 14 }}>
          <input
            type="checkbox"
            id="deleteAck"
            checked={ack}
            onChange={(event) => {
              setAck(event.target.checked);
              if (event.target.checked) setError('');
            }}
          />
          <span>{tr('deleteAccountAck')}</span>
        </label>
        <div className="modal-error" role={error ? 'alert' : undefined}>
          {error}
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell
      size="modal-sm"
      title={tr('deleteAccountTitle')}
      closeLabel={tr('close')}
      dismissOnOverlay={false}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {tr('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={submitting}
            onClick={() => void confirm()}
          >
            {tr('deleteAccountConfirm')}
          </button>
        </>
      }
    >
      <p className="modal-note">{fillTemplate(tr('deleteAccountStep2Desc'), { email })}</p>
      <div className="field">
        <label className="field-label" htmlFor="deleteCode">
          {tr('deleteCodeLabel')}
        </label>
        <div className="code-row">
          <input
            ref={codeInputRef}
            className="control"
            id="deleteCode"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder={tr('deleteCodePlaceholder')}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void confirm();
            }}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            id="deleteSendBtn"
            disabled={sending || cooldown > 0}
            onClick={() => void sendCode()}
          >
            {tr(codeSent ? 'deleteResendCode' : 'deleteSendCode')}
          </button>
        </div>
      </div>
      <div className="modal-error" role={error ? 'alert' : undefined}>
        {error}
      </div>
    </ModalShell>
  );
}

/** Data & privacy page (settings center v7) backed by real backup, trash and account APIs. */
export function SettingsDataClient({
  language,
  accountEmail,
  initialTrash,
  initialActiveJob,
  nowIso,
}: SettingsDataClientProps) {
  const router = useRouter();
  const tr = useMemo<Translator>(() => (key) => settingsText(language, key), [language]);
  const toastRef = useRef<ToastFn | null>(null);
  const registerToast = useCallback((showToast: ToastFn) => {
    toastRef.current = showToast;
  }, []);
  const notify = useCallback((message: string) => {
    toastRef.current?.(message);
  }, []);

  const parsedNow = Date.parse(nowIso);
  const [entries, setEntries] = useState<TrashEntryView[]>(() => extractTrashEntries(initialTrash));
  const [filter, setFilter] = useState<TrashFilter>('all');
  const [nowMs] = useState<number>(() => (Number.isNaN(parsedNow) ? 0 : parsedNow));
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [includeTrash, setIncludeTrash] = useState(true);
  const [job, setJob] = useState<BackupJobLike | null>(initialActiveJob);
  const [jobBusy, setJobBusy] = useState<boolean>(() => isActiveBackupJob(initialActiveJob));
  const [backupError, setBackupError] = useState('');
  const [modal, setModal] = useState<DataModalState>(null);
  const [deleted, setDeleted] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const exportLockRef = useRef(false);
  const includeTrashRef = useRef(true);

  useEffect(() => {
    // Reads the stored UI preference after hydration so SSR markup stays deterministic.
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const stored = window.localStorage.getItem(BACKUP_INCLUDE_TRASH_KEY);
        if (stored === '0') {
          includeTrashRef.current = false;
          setIncludeTrash(false);
        }
      } catch {
        // Storage may be unavailable; the prototype default (include trash) still applies.
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshTrash = useCallback(async (): Promise<boolean> => {
    try {
      const payload = await apiRequest<unknown>('/api/v1/trash');
      setEntries(extractTrashEntries(payload));
      return true;
    } catch (error) {
      notify(getApiErrorMessage(error, '刷新回收站失败，请稍后重试'));
      return false;
    }
  }, [notify]);

  const finishJob = useCallback(
    (fresh: BackupJobLike) => {
      exportLockRef.current = false;
      setJob(fresh);
      setJobBusy(false);
      if (fresh.status === 'succeeded') {
        if (
          fresh.kind === 'export' &&
          fresh.download_url &&
          isSafeDownloadUrl(fresh.download_url)
        ) {
          triggerBackupDownload(fresh.download_url);
        }
        notify(tr(fresh.kind === 'export' ? 'backupExported' : 'backupImported'));
      } else {
        setBackupError(
          readableBackupError({
            code: fresh.error_code,
            message: fresh.error_message,
          }),
        );
      }
      if (fresh.kind === 'import') {
        void refreshTrash();
      }
    },
    [notify, refreshTrash, tr],
  );

  // Polls an in-flight backup job (queued -> running -> terminal).
  const jobId = job?.id ?? '';
  const jobActive = job ? isActiveBackupJob(job) : false;
  useEffect(() => {
    if (!jobId || !jobActive) return;
    let cancelled = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const fresh = parseBackupJob(await apiRequest<unknown>(`/api/v1/backups/${jobId}`));
        if (cancelled) return;
        failures = 0;
        if (fresh) {
          if (isActiveBackupJob(fresh)) {
            setJob(fresh);
          } else {
            finishJob(fresh);
            return;
          }
        }
      } catch {
        if (cancelled) return;
        failures += 1;
        if (failures >= JOB_POLL_MAX_FAILURES) {
          exportLockRef.current = false;
          setJobBusy(false);
          setBackupError('查询备份任务状态失败，请刷新页面后查看最新进度');
          return;
        }
      }
      if (!cancelled) {
        timer = setTimeout(() => void poll(), JOB_POLL_INTERVAL_MS);
      }
    };
    timer = setTimeout(() => void poll(), JOB_POLL_FIRST_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId, jobActive, finishJob]);

  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (modal.type !== 'deleteAccount') {
        setModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal]);

  const counts = useMemo(() => {
    const next: Record<TrashFilter, number> = { all: entries.length, kb: 0, doc: 0, chat: 0 };
    for (const entry of entries) {
      next[entry.type] += 1;
    }
    return next;
  }, [entries]);

  const visibleEntries = useMemo(
    () => (filter === 'all' ? entries : entries.filter((entry) => entry.type === filter)),
    [entries, filter],
  );

  const toggleIncludeTrash = useCallback(() => {
    const next = !includeTrash;
    includeTrashRef.current = next;
    setIncludeTrash(next);
    try {
      window.localStorage.setItem(BACKUP_INCLUDE_TRASH_KEY, next ? '1' : '0');
    } catch {
      // Preference still applies for this view when storage is unavailable.
    }
  }, [includeTrash]);

  const startExport = useCallback(async () => {
    if (exportLockRef.current || jobBusy) return;
    exportLockRef.current = true;
    setJobBusy(true);
    setBackupError('');
    try {
      const created = await apiRequest<unknown>('/api/v1/backups', {
        method: 'POST',
        headers: { 'Idempotency-Key': newIdempotencyKey() },
        body: { encryption: 'none', include_trash: includeTrashRef.current },
      });
      const parsed = parseBackupJob(created);
      if (!parsed) {
        throw new ApiError({
          code: 'INTERNAL_ERROR',
          message: '创建备份任务失败，请稍后重试',
          status: 500,
        });
      }
      if (isActiveBackupJob(parsed)) {
        setJob(parsed);
      } else {
        finishJob(parsed);
      }
    } catch (error) {
      exportLockRef.current = false;
      setJobBusy(false);
      setBackupError(
        readableBackupError({
          code: error instanceof ApiError ? error.code : null,
          message: getApiErrorMessage(error, ''),
          status: error instanceof ApiError ? error.status : null,
        }),
      );
    }
  }, [finishJob, jobBusy]);

  const chooseBackupFile = useCallback(() => {
    if (jobBusy) return;
    const input = fileInputRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  }, [jobBusy]);

  const handleFilePicked = useCallback(
    async (input: HTMLInputElement) => {
      const file = input.files && input.files[0] ? input.files[0] : null;
      input.value = '';
      if (!file) return;
      if (validateBackupFile(file)) {
        notify(tr('backupInvalid'));
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        notify(tr('backupInvalid'));
        return;
      }
      const summary = parseBackupImportSummary(parsed, file.name);
      if (!summary) {
        notify(tr('backupInvalid'));
        return;
      }
      setModal({ type: 'importBackup', file, summary });
    },
    [notify, tr],
  );

  const restoreEntry = useCallback(
    async (entry: TrashEntryView) => {
      if (pendingKey) return;
      setPendingKey(entry.key);
      try {
        await apiRequest<unknown>('/api/v1/trash/restore', {
          method: 'POST',
          body: { resource_type: entry.resourceType, id: entry.id },
        });
        setEntries((current) => current.filter((item) => item.key !== entry.key));
        notify(fillTemplate(tr('trashRestored'), { name: entry.name }));
      } catch (error) {
        notify(getApiErrorMessage(error, '恢复失败，请稍后重试'));
        void refreshTrash();
      } finally {
        setPendingKey(null);
      }
    },
    [notify, pendingKey, refreshTrash, tr],
  );

  const handleTrashDeleted = useCallback(
    (entry: TrashEntryView) => {
      setEntries((current) => current.filter((item) => item.key !== entry.key));
      setModal(null);
      notify(fillTemplate(tr('trashDeleted'), { name: entry.name }));
    },
    [notify, tr],
  );

  const handleTrashCleared = useCallback(() => {
    setEntries([]);
    setModal(null);
    notify(tr('trashCleared'));
  }, [notify, tr]);

  const handleImportQueued = useCallback(
    (queued: BackupJobLike) => {
      exportLockRef.current = true;
      setBackupError('');
      setModal(null);
      if (isActiveBackupJob(queued)) {
        setJobBusy(true);
        setJob(queued);
      } else {
        finishJob(queued);
      }
    },
    [finishJob],
  );

  const handleSave = useCallback(async (): Promise<string | null> => {
    if (deleted) {
      return null;
    }
    try {
      const payload = await apiRequest<unknown>('/api/v1/trash');
      setEntries(extractTrashEntries(payload));
      return null;
    } catch (error) {
      return getApiErrorMessage(error, '保存失败，请稍后重试');
    }
  }, [deleted]);

  const noteText = job && isActiveBackupJob(job) ? describeBackupJob(job).title : backupError;

  let overlay: ReactNode = null;
  if (modal && modal.type === 'deleteTrash') {
    overlay = (
      <DeleteTrashModal
        tr={tr}
        entry={modal.entry}
        onClose={() => setModal(null)}
        onDeleted={handleTrashDeleted}
      />
    );
  } else if (modal && modal.type === 'clearTrash') {
    overlay = (
      <ClearTrashModal
        tr={tr}
        count={entries.length}
        onClose={() => setModal(null)}
        onCleared={handleTrashCleared}
      />
    );
  } else if (modal && modal.type === 'importBackup') {
    overlay = (
      <ImportBackupModal
        tr={tr}
        file={modal.file}
        summary={modal.summary}
        onClose={() => setModal(null)}
        onQueued={handleImportQueued}
      />
    );
  } else if (modal && modal.type === 'deleteAccount') {
    overlay = (
      <DeleteAccountModal
        tr={tr}
        email={accountEmail}
        onClose={() => setModal(null)}
        onDeleted={() => {
          setModal(null);
          setDeleted(true);
        }}
      />
    );
  }

  return (
    <SettingsV7Shell section="data" language={language} onSave={handleSave} overlay={overlay}>
      <ToastBridge onReady={registerToast} />
      {deleted ? (
        <div className="deleted-state">
          <div className="deleted-icon">
            <SettingsIcon name="check" size={24} />
          </div>
          <h1>{tr('deleteAccountDoneTitle')}</h1>
          <p>{tr('deleteAccountDoneDesc')}</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              router.replace('/login?deleted=1');
              router.refresh();
            }}
          >
            {tr('deleteAccountDoneBtn')}
          </button>
        </div>
      ) : (
        <>
          <div className="page-head">
            <h1>{tr('dataTitle')}</h1>
            <p className="page-desc">{tr('dataDesc')}</p>
          </div>
          <section className="settings-section" aria-label={tr('backupTitle')}>
            <div className="section-card">
              <div className="section-head">
                <h2>{tr('backupTitle')}</h2>
                <p>{tr('backupDesc')}</p>
              </div>
              <div className="settings-row settings-row--inline-control">
                <div className="row-copy">
                  <div className="row-title">{tr('backupIncludeTrash')}</div>
                  <div className="row-desc">{tr('backupIncludeTrashHint')}</div>
                </div>
                <div className="row-control">
                  <button
                    type="button"
                    className="switch"
                    role="switch"
                    aria-checked={includeTrash}
                    aria-label={tr('backupIncludeTrash')}
                    onClick={toggleIncludeTrash}
                  />
                </div>
              </div>
              <div className="backup-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={jobBusy}
                  onClick={() => void startExport()}
                >
                  <SettingsIcon name="download" size={14} />
                  {tr('exportBackup')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={jobBusy}
                  onClick={chooseBackupFile}
                >
                  <SettingsIcon name="upload" size={14} />
                  {tr('importBackup')}
                </button>
                {noteText ? (
                  <p className="backup-note" role="status">
                    {noteText}
                  </p>
                ) : null}
                <input
                  ref={fileInputRef}
                  id="backupFile"
                  type="file"
                  accept="application/json,.json"
                  className="visually-hidden-file"
                  onChange={(event) => void handleFilePicked(event.currentTarget)}
                />
              </div>
            </div>
          </section>
          <section className="settings-section" aria-label={tr('trashTitle')}>
            <div className="section-card">
              <div className="section-head">
                <h2>{tr('trashTitle')}</h2>
                <p>{tr('trashDesc')}</p>
              </div>
              <div className="trash-toolbar">
                <div className="filter-chips" role="tablist" aria-label={tr('trashTitle')}>
                  {TRASH_FILTERS.map((item) => {
                    const active = filter === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`filter-chip${active ? ' is-active' : ''}`}
                        onClick={() => setFilter(item.key)}
                      >
                        {tr(item.labelKey)}
                        <span className="count">{counts[item.key]}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="btn btn-danger-text btn-sm"
                  disabled={entries.length === 0}
                  onClick={() => setModal({ type: 'clearTrash' })}
                >
                  {tr('trashClear')}
                </button>
              </div>
              <div className="trash-list">
                {visibleEntries.length > 0 ? (
                  visibleEntries.map((entry) => {
                    const meta = TRASH_KIND_META[entry.type];
                    const daysLeft = nowMs
                      ? trashDaysLeft(entry.deletedAt, nowMs)
                      : TRASH_RETENTION_DAYS;
                    return (
                      <div
                        key={entry.key}
                        className="trash-item"
                        data-trash-id={entry.id}
                        data-trash-type={entry.type}
                      >
                        <span className="trash-icon">
                          <SettingsIcon name={meta.icon} size={17} />
                        </span>
                        <div className="trash-copy">
                          <div className="trash-name">{entry.name}</div>
                          <div className="trash-meta">
                            {tr(meta.labelKey)} · {formatDateTime(entry.deletedAt)} ·{' '}
                            {fillTemplate(tr('trashDaysLeft'), { days: daysLeft })}
                          </div>
                        </div>
                        <div className="trash-actions">
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={pendingKey !== null}
                            onClick={() => void restoreEntry(entry)}
                          >
                            {tr('trashRestore')}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger-text btn-sm"
                            disabled={pendingKey !== null}
                            onClick={() => setModal({ type: 'deleteTrash', entry })}
                          >
                            {tr('trashDelete')}
                          </button>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="empty-state">
                    <div className="empty-icon">
                      <SettingsIcon name="trash" size={20} />
                    </div>
                    <strong>{tr('trashEmpty')}</strong>
                    <span>{tr('trashEmptyHint')}</span>
                  </div>
                )}
              </div>
            </div>
          </section>
          <section className="settings-section" aria-label={tr('dangerTitle')}>
            <div className="section-card danger-card">
              <div className="section-head">
                <h2>{tr('dangerTitle')}</h2>
              </div>
              <div className="settings-row">
                <div className="row-copy">
                  <div className="row-title">{tr('deleteAccount')}</div>
                  <div className="row-desc">{tr('deleteAccountDesc')}</div>
                </div>
                <div className="row-control">
                  <button
                    type="button"
                    className="btn btn-danger-text btn-sm"
                    onClick={() => setModal({ type: 'deleteAccount' })}
                  >
                    {tr('deleteAccount')}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </>
      )}
    </SettingsV7Shell>
  );
}
