'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/icons';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  buildImportPayload,
  buildPreviewForImportParams,
  DEFAULT_IMPORT_UI_PARAMS,
  duplicateReasonLabel,
  formatImportSize,
  groupServerDuplicates,
  IMAGE_INDEX_HINT,
  IMPORT_DEFAULT_CHUNK_SIZE,
  type ImportUiParams,
  IMPORT_FORMATS_HINT,
  IMPORT_LIMITS_HINT,
  IMPORT_MAX_CHUNK_SIZE,
  IMPORT_MIN_CHUNK_SIZE,
  importFileFormat,
  importIdempotencyKey,
  importSourceCancelJobId,
  importStageLabel,
  importSubmitMode,
  isImageImportName,
  parseImportUrls,
  parseServerDuplicateEntries,
  stepButtonLabel,
  validateCustomText,
  validateImportFile,
} from '@/lib/ui/kb_import';
import { parseImportJob } from '@/lib/ui/import_job';
import type {
  DuplicateAction,
  DuplicateDialogRow,
  DuplicatePolicy,
  ImportSource,
} from '@/lib/ui/kb_import';

interface SourceItem {
  id: string;
  name: string;
  size: number;
  format: string;
  kind: ImportSource;
  file?: File;
  url?: string;
  text: string;
  readError: string | null;
  uploading: boolean;
  progress: number;
  status: 'waiting' | 'creating' | 'processing' | 'finish' | 'error';
  error: string | null;
  /** 用户在重复文件弹窗里为这个文件做的选择；null 表示未参与重复处理。 */
  duplicateChoice: DuplicateAction | null;
  /** 服务端返回的导入任务 id，用于轮询真实 stage/progress（R06）。 */
  jobId: string | null;
  /** 任务对应的资料 id，用于确认 documents.status 是否已是 indexed。 */
  documentId: string | null;
  /** 后端 import_jobs.stage 原值，展示时再翻译成中文。 */
  stage: string | null;
  /** 无 jobId 重提时的幂等键代数；首次为 0，每次换新键递增。 */
  submitAttempt: number;
}
type Params = ImportUiParams;

const DEFAULT_PARAMS: Params = DEFAULT_IMPORT_UI_PARAMS;
const STEP_LABELS = ['选择文件', '参数设置', '数据预览', '确认上传'] as const;
interface QueuedImportJob {
  id: string;
  documentId: string | null;
  stage: string | null;
  status: string;
}

/**
 * 从上传/导入响应里取出排队任务，用于接入真实的 stage/progress（R06）。
 * 上传、URL 与自定义文本统一返回 `{ jobs: [...], skipped: [...] }`；兼容旧单 job 响应。
 */
function readQueuedJobs(payload: unknown): QueuedImportJob[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const record = payload as { jobs?: unknown; id?: unknown };
  const rawJobs: unknown[] = Array.isArray(record.jobs)
    ? record.jobs
    : typeof record.id === 'string'
      ? [record]
      : [];
  const jobs: QueuedImportJob[] = [];
  for (const raw of rawJobs) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    if (typeof record.id !== 'string') continue;
    jobs.push({
      id: record.id,
      documentId: typeof record.document_id === 'string' ? record.document_id : null,
      stage: typeof record.stage === 'string' ? record.stage : null,
      status: typeof record.status === 'string' ? record.status : 'queued',
    });
  }
  return jobs;
}

function readSkippedIndexes(payload: unknown): Set<number> {
  const indexes = new Set<number>();
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return indexes;
  const skipped = (payload as { skipped?: unknown }).skipped;
  if (!Array.isArray(skipped)) return indexes;
  for (const entry of skipped) {
    if (!entry || typeof entry !== 'object') continue;
    const index = (entry as { file_index?: unknown }).file_index;
    if (typeof index === 'number' && Number.isInteger(index) && index >= 0) {
      indexes.add(index);
    }
  }
  return indexes;
}

function duplicateRowsFromError(
  error: unknown,
  ordered: ReadonlyArray<{ id: string; name: string }>,
): DuplicateDialogRow[] {
  if (!(error instanceof ApiError) || error.code !== 'DOCUMENT_DUPLICATE') return [];
  return groupServerDuplicates(parseServerDuplicateEntries(error.details), ordered);
}

function readDocumentStatus(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const status = (payload as Record<string, unknown>).status;
  return typeof status === 'string' ? status : null;
}

const TEXT_EXTS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'json',
  'html',
  'htm',
  'xml',
  'yaml',
  'yml',
  'log',
  'js',
  'ts',
  'py',
  'css',
  'sql',
  'ipynb',
]);

function uid(): string {
  return `src_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}
async function readText(file: File): Promise<string> {
  const ext = importFileFormat(file.name);
  if (isImageImportName(file.name) || !TEXT_EXTS.has(ext)) {
    await file.arrayBuffer();
    return '';
  }
  let text = await file.text();
  if ((ext === 'html' || ext === 'htm') && text.trim()) {
    try {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      doc.querySelectorAll('script,style,noscript,svg').forEach((node) => node.remove());
      text = (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
    } catch {
      // Keep original text if HTML parsing is unavailable.
    }
  }
  return text.length > 1_200_000 ? text.slice(0, 1_200_000) : text;
}
function errInfo(error: unknown): { message: string; code: string } {
  if (error instanceof ApiError) {
    return { message: getApiErrorMessage(error), code: error.code };
  }
  return { message: getApiErrorMessage(error), code: 'REQUEST_FAILED' };
}
function errorRow(entry: SourceItem, message: string): SourceItem {
  return { ...entry, status: 'error', error: message };
}
/** 预览分块正文：保留换行；问答对分块分别渲染 q 与 a 两段，普通分块只渲染 q。 */
function previewChunkParagraph(text: string): ReactNode {
  if (!text) return null;
  return (
    <p>
      {text.split('\n').map((line, lineIndex) => (
        <span key={lineIndex}>
          {lineIndex > 0 ? <br /> : null}
          {line}
        </span>
      ))}
    </p>
  );
}

export function KnowledgeBaseImportClient({
  kbId,
  initialSource,
}: {
  kbId: string;
  initialSource: ImportSource;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [kb, setKb] = useState<{
    id: string;
    name: string;
    embedding_model_id: string | null;
  } | null>(null);
  const [boot, setBoot] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [bootMessage, setBootMessage] = useState('');
  const [source] = useState<ImportSource>(initialSource);
  const [step, setStep] = useState(0);
  const [sources, setSources] = useState<SourceItem[]>([]);
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS);
  const [processOpen, setProcessOpen] = useState(true);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState('');
  const [selector, setSelector] = useState('');
  const [customName, setCustomName] = useState('');
  const [customText, setCustomText] = useState('');
  const [customError, setCustomError] = useState('');
  const [localError, setLocalError] = useState('');
  const [overflowIgnored, setOverflowIgnored] = useState(0);
  const [selectorHintOpen, setSelectorHintOpen] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateDialogRow[]>([]);
  const [choices, setChoices] = useState<DuplicateAction[]>([]);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const deletingSourceIdsRef = useRef<Set<string>>(new Set());
  const [deletingSourceIds, setDeletingSourceIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let active = true;
    const load = async () => {
      await Promise.resolve();
      if (!active) return;
      try {
        const kbRaw = await apiRequest<{
          id: string;
          name: string;
          embedding_model_id?: string | null;
        }>(`/api/v1/knowledge-bases/${kbId}`);
        if (!active) return;
        setKb({
          id: kbRaw.id,
          name: kbRaw.name,
          embedding_model_id: kbRaw.embedding_model_id ?? null,
        });
        setBoot('ready');
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && (error.status === 404 || error.code === 'KB_NOT_FOUND')) {
          setBoot('missing');
          return;
        }
        setBootMessage(errInfo(error).message);
        setBoot('error');
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [kbId]);

  const addFiles = useCallback((list: File[]) => {
    if (!list.length) return;
    const accepted: File[] = [];
    const rejectedNames: string[] = [];
    for (const file of list) {
      const err = validateImportFile(file);
      if (err) rejectedNames.push(`${file.name}（${err}）`);
      else accepted.push(file);
    }
    setLocalError(rejectedNames.length ? `以下文件无法导入：${rejectedNames.join('；')}` : '');
    setSources((prev) => {
      const room = Math.max(0, 5 - prev.length);
      const chosen = accepted.slice(0, room);
      const overflow = accepted.length - room;
      setOverflowIgnored(overflow > 0 ? overflow : 0);
      if (!chosen.length) return prev;
      const additions: SourceItem[] = chosen.map((file) => ({
        id: uid(),
        name: file.name,
        size: file.size,
        format: importFileFormat(file.name),
        kind: 'local',
        file,
        text: '',
        readError: null,
        uploading: true,
        progress: 0,
        status: 'waiting',
        error: null,
        duplicateChoice: null,
        jobId: null,
        documentId: null,
        stage: null,
        submitAttempt: 0,
      }));
      for (const item of additions) {
        const file = item.file;
        if (!file) continue;
        void readText(file)
          .then((text) => {
            if (!text.trim() && TEXT_EXTS.has(importFileFormat(file.name))) {
              throw new Error('empty');
            }
            setSources((cur) =>
              cur.map((entry) =>
                entry.id === item.id
                  ? { ...entry, text, uploading: false, progress: 100, readError: null }
                  : entry,
              ),
            );
          })
          .catch(() => {
            setSources((cur) =>
              cur.map((entry) =>
                entry.id === item.id
                  ? {
                      ...entry,
                      uploading: false,
                      progress: 0,
                      readError: '文件内容为空或无法读取',
                    }
                  : entry,
              ),
            );
          });
      }
      return [...prev, ...additions];
    });
  }, []);

  const previewData = useMemo(() => {
    const item = sources.find((entry) => entry.id === previewId);
    if (!item || item.kind === 'url' || isImageImportName(item.name))
      return { total: 0, chunks: [] };
    return buildPreviewForImportParams(item.text, params);
  }, [params, previewId, sources]);

  const patchSource = (id: string, patch: Partial<SourceItem>) =>
    setSources((cur) => cur.map((item) => (item.id === id ? { ...item, ...patch } : item)));

  const nextFromSource = () => {
    if (source === 'local') {
      if (sources.some((item) => item.uploading)) {
        setLocalError('文件仍在上传中，请稍候');
        return;
      }
      const ready = sources.filter((item) => !item.readError);
      if (!ready.length) {
        setLocalError(sources.length ? '已选文件均无法读取，请移除后重新上传' : '请先上传文件');
        return;
      }
      setLocalError('');
      setSources(ready);
      return setStep(1);
    }
    if (source === 'url') {
      const parsed = parseImportUrls(urlInput);
      if (parsed.invalid.length) {
        setUrlError('请输入有效的 http/https 链接');
        return;
      }
      if (!parsed.urls.length) {
        setUrlError('请输入链接');
        return;
      }
      if (parsed.urls.length > 10) {
        setUrlError('每次最多输入 10 个链接');
        return;
      }
      const next: SourceItem[] = parsed.urls.map((url) => ({
        id: uid(),
        name: url,
        size: 0,
        format: 'html',
        kind: 'url',
        url,
        text: '',
        readError: null,
        uploading: false,
        progress: 100,
        status: 'waiting',
        error: null,
        duplicateChoice: null,
        jobId: null,
        documentId: null,
        stage: null,
        submitAttempt: 0,
      }));
      setSources(next);
      setPreviewId(next[0]?.id ?? null);
      return setStep(1);
    }
    const invalid = validateCustomText(customName, customText);
    if (invalid) {
      setCustomError(invalid);
      return;
    }
    setCustomError('');
    const item: SourceItem = {
      id: uid(),
      name: customName.trim(),
      size: new Blob([customText]).size,
      format: 'txt',
      kind: 'custom',
      text: customText.trim(),
      readError: null,
      uploading: false,
      progress: 100,
      status: 'waiting',
      error: null,
      duplicateChoice: null,
      jobId: null,
      documentId: null,
      stage: null,
      submitAttempt: 0,
    };
    setSources([item]);
    setPreviewId(item.id);
    setStep(1);
  };

  const showDuplicateDialog = (rows: DuplicateDialogRow[], resetIds: Iterable<string>) => {
    const ids = new Set(resetIds);
    setSources((cur) =>
      cur.map((item) => (ids.has(item.id) ? { ...item, status: 'waiting', error: null } : item)),
    );
    setDuplicates(rows);
    setChoices(rows.map(() => 'skip'));
  };

  const retrySourceJob = async (item: SourceItem) => {
    if (!item.jobId) return;
    patchSource(item.id, { status: 'creating', error: null });
    try {
      const job = parseImportJob(
        await apiRequest<unknown>(`/api/v1/import-jobs/${encodeURIComponent(item.jobId)}/retry`, {
          method: 'POST',
        }),
      );
      patchSource(item.id, {
        status: 'processing',
        jobId: job.id,
        documentId: job.document_id ?? item.documentId,
        stage: job.stage,
        progress: job.progress,
        error: null,
      });
    } catch (error) {
      patchSource(item.id, { status: 'error', error: errInfo(error).message });
    }
  };

  const processSources = async (items: SourceItem[]) => {
    setUploading(true);
    try {
      if (source === 'local') {
        for (const item of items) {
          const mode = importSubmitMode(item);
          if (mode === 'skip') continue;
          if (mode === 'retry-job') {
            await retrySourceJob(item);
            continue;
          }
          const attempt = mode === 'resubmit' ? item.submitAttempt + 1 : item.submitAttempt;
          patchSource(item.id, {
            status: 'creating',
            error: null,
            ...(attempt !== item.submitAttempt ? { submitAttempt: attempt } : {}),
          });
          try {
            if (!item.file) throw new Error('文件不存在');
            const form = new FormData();
            form.append('files', item.file, item.name);
            for (const [key, value] of Object.entries(buildImportPayload(params))) {
              if (value !== undefined && value !== null) {
                form.append(key, String(value));
              }
            }
            const policy: DuplicatePolicy = item.duplicateChoice ?? 'reject';
            form.append('duplicate_policy', policy);
            const payload = await apiRequest<unknown>(
              `/api/v1/knowledge-bases/${kbId}/documents/upload`,
              {
                method: 'POST',
                body: form,
                headers: {
                  'Idempotency-Key': importIdempotencyKey('upload', item.id, policy, attempt),
                },
              },
            );
            const queued = readQueuedJobs(payload)[0];
            if (!queued) {
              patchSource(item.id, {
                status: 'error',
                error: '服务端未返回导入任务，请稍后在资料列表确认',
              });
            } else {
              patchSource(item.id, {
                status: 'processing',
                jobId: queued.id,
                documentId: queued.documentId,
                stage: queued.stage,
                progress: 0,
              });
            }
          } catch (error) {
            const rows = duplicateRowsFromError(error, [item]);
            if (rows.length > 0) {
              showDuplicateDialog(rows, [item.id]);
              return;
            }
            patchSource(item.id, { status: 'error', error: errInfo(error).message });
          }
        }
        return;
      }

      if (source === 'url') {
        const active = items.filter((item) => importSubmitMode(item) !== 'skip');
        if (!active.length) return;
        for (const item of active) {
          if (importSubmitMode(item) === 'retry-job') await retrySourceJob(item);
        }
        const freshItems = active
          .filter((item) => importSubmitMode(item) !== 'retry-job')
          .map((item) => {
            if (importSubmitMode(item) !== 'resubmit') return item;
            const nextAttempt = item.submitAttempt + 1;
            patchSource(item.id, { submitAttempt: nextAttempt });
            return { ...item, submitAttempt: nextAttempt };
          });
        if (!freshItems.length) return;
        const groups: Array<{ policy: DuplicatePolicy; group: SourceItem[] }> = [];
        for (const policy of ['reject', 'overwrite', 'keep'] as const) {
          const group = freshItems.filter((item) => (item.duplicateChoice ?? 'reject') === policy);
          if (group.length > 0) groups.push({ policy, group });
        }
        for (const { policy, group } of groups) {
          const groupIds = new Set(group.map((item) => item.id));
          setSources((cur) =>
            cur.map((item) =>
              groupIds.has(item.id) ? { ...item, status: 'creating', error: null } : item,
            ),
          );
          try {
            const payload = await apiRequest<unknown>(
              `/api/v1/knowledge-bases/${kbId}/documents/import-url`,
              {
                method: 'POST',
                body: {
                  urls: group.map((item) => item.url ?? item.name),
                  ...(selector.trim() ? { selector: selector.trim() } : {}),
                  ...buildImportPayload(params),
                  duplicate_policy: policy,
                },
                headers: {
                  'Idempotency-Key': `import-urls-${Date.now().toString(36)}-${policy}-${Math.random()
                    .toString(36)
                    .slice(2, 6)}`,
                },
              },
            );
            const queued = readQueuedJobs(payload);
            const skippedIndexes = readSkippedIndexes(payload);
            const updates = new Map<string, Partial<SourceItem>>();
            let jobCursor = 0;
            group.forEach((item, index) => {
              if (skippedIndexes.has(index)) {
                updates.set(item.id, { status: 'error', error: '重复资料已跳过，未导入' });
                return;
              }
              const job = queued[jobCursor];
              jobCursor += 1;
              if (!job) {
                updates.set(item.id, { status: 'error', error: '服务端未返回导入任务' });
                return;
              }
              updates.set(item.id, {
                status: 'processing',
                jobId: job.id,
                documentId: job.documentId,
                stage: job.stage,
                progress: 0,
                error: null,
              });
            });
            setSources((cur) =>
              cur.map((item) => {
                const patch = updates.get(item.id);
                return patch ? { ...item, ...patch } : item;
              }),
            );
          } catch (error) {
            const rows = duplicateRowsFromError(error, group);
            if (rows.length > 0) {
              showDuplicateDialog(
                rows,
                group.map((item) => item.id),
              );
              return;
            }
            const message = errInfo(error).message;
            setSources((cur) =>
              cur.map((item) =>
                groupIds.has(item.id) ? { ...errorRow(item, message), status: 'error' } : item,
              ),
            );
          }
        }
        return;
      }

      const item = items[0];
      if (!item) return;
      const mode = importSubmitMode(item);
      if (mode === 'skip') return;
      if (mode === 'retry-job') {
        await retrySourceJob(item);
        return;
      }
      const attempt = mode === 'resubmit' ? item.submitAttempt + 1 : item.submitAttempt;
      patchSource(item.id, {
        status: 'creating',
        error: null,
        ...(attempt !== item.submitAttempt ? { submitAttempt: attempt } : {}),
      });
      try {
        const policy: DuplicatePolicy = item.duplicateChoice ?? 'reject';
        const payload = await apiRequest<unknown>(
          `/api/v1/knowledge-bases/${kbId}/documents/custom-text`,
          {
            method: 'POST',
            body: {
              name: item.name,
              text: item.text,
              ...buildImportPayload(params),
              duplicate_policy: policy,
            },
            headers: {
              'Idempotency-Key': importIdempotencyKey('custom', item.id, policy, attempt),
            },
          },
        );
        const queued = readQueuedJobs(payload)[0];
        if (!queued) {
          patchSource(item.id, {
            status: 'error',
            error: '服务端未返回导入任务，请稍后在资料列表确认',
          });
        } else {
          patchSource(item.id, {
            status: 'processing',
            jobId: queued.id,
            documentId: queued.documentId,
            stage: queued.stage,
            progress: 0,
          });
        }
      } catch (error) {
        const rows = duplicateRowsFromError(error, [item]);
        if (rows.length > 0) {
          showDuplicateDialog(rows, [item.id]);
          return;
        }
        patchSource(item.id, { status: 'error', error: errInfo(error).message });
      }
    } finally {
      setUploading(false);
    }
  };

  const applyDuplicates = () => {
    const choicesById = new Map<string, DuplicateAction>();
    duplicates.forEach((duplicate, index) => {
      choicesById.set(duplicate.sourceId, choices[index] ?? 'skip');
    });
    const remaining = sources
      .filter((item) => choicesById.get(item.id) !== 'skip')
      .map((item) => {
        const choice = choicesById.get(item.id);
        return choice === 'overwrite' || choice === 'keep'
          ? { ...item, duplicateChoice: choice, status: 'waiting' as const, error: null }
          : item;
      });
    setDuplicates([]);
    setChoices([]);
    if (!remaining.length) {
      showToast('重复文件已全部跳过，未导入任何文件', 'warning');
      return;
    }
    setSources(remaining);
    void processSources(remaining);
  };

  const startUpload = async () => {
    if (uploading) return;
    if (!kb?.embedding_model_id) {
      setLocalError(
        '当前知识库尚未配置索引模型，请先前往知识库设置选择已启用的嵌入模型；若暂无可用模型，请先前往「模型服务」配置索引模型',
      );
      return;
    }
    if (sources.length && sources.every((item) => item.status === 'finish')) {
      router.push(`/knowledge-bases/${kbId}`);
      return;
    }
    setDuplicates([]);
    setChoices([]);
    await processSources(sources);
  };

  /**
   * 删除向导来源项：排队/处理中（processing 且已有 jobId）任务必须先调用取消接口终止，
   * 成功或任务已终态（409）才从列表移除；取消失败（网络/服务异常）保留该行并提示重试。
   */
  const removeSourceItem = async (item: SourceItem) => {
    if (deletingSourceIdsRef.current.has(item.id)) return;
    const cancelJobId = importSourceCancelJobId(item);
    if (!cancelJobId) {
      setOverflowIgnored(0);
      setSources((cur) => cur.filter((entry) => entry.id !== item.id));
      return;
    }
    deletingSourceIdsRef.current.add(item.id);
    setDeletingSourceIds(new Set(deletingSourceIdsRef.current));
    try {
      await apiRequest<unknown>(`/api/v1/import-jobs/${encodeURIComponent(cancelJobId)}/cancel`, {
        method: 'POST',
      });
      setOverflowIgnored(0);
      setSources((cur) => cur.filter((entry) => entry.id !== item.id));
      showToast('已取消导入任务');
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setOverflowIgnored(0);
        setSources((cur) => cur.filter((entry) => entry.id !== item.id));
        showToast('导入任务已结束，已从列表移除', 'warning');
      } else {
        showToast(getApiErrorMessage(error, '取消导入任务失败，请稍后重试'), 'error');
      }
    } finally {
      deletingSourceIdsRef.current.delete(item.id);
      setDeletingSourceIds(new Set(deletingSourceIdsRef.current));
    }
  };

  const allFinished = sources.length > 0 && sources.every((item) => item.status === 'finish');
  const allFailed = sources.length > 0 && sources.every((item) => Boolean(item.error));

  const pendingJobsRef = useRef<Array<{ id: string; jobId: string }>>([]);
  useEffect(() => {
    pendingJobsRef.current = sources
      .filter((item) => item.status === 'processing' && item.jobId)
      .map((item) => ({ id: item.id, jobId: item.jobId ?? '' }));
  }, [sources]);

  // 真实进度：轮询 import_jobs 的 stage/progress，并以 documents.status=indexed 作为完成条件（R06/F10）。
  const pollJobs = useCallback(async () => {
    for (const { id, jobId } of pendingJobsRef.current) {
      try {
        const job = parseImportJob(await apiRequest<unknown>(`/api/v1/import-jobs/${jobId}`));
        if (job.status === 'failed') {
          setSources((prev) =>
            prev.map((entry) =>
              entry.id === id
                ? {
                    ...entry,
                    status: 'error',
                    error: job.error_message ?? '处理失败，请稍后在资料列表重试',
                    stage: job.stage,
                    progress: job.progress,
                  }
                : entry,
            ),
          );
          continue;
        }
        if (job.status === 'succeeded' && job.document_id) {
          const docStatus = readDocumentStatus(
            await apiRequest<unknown>(`/api/v1/documents/${job.document_id}`),
          );
          if (docStatus === 'indexed') {
            setSources((prev) =>
              prev.map((entry) =>
                entry.id === id
                  ? { ...entry, status: 'finish', stage: job.stage, progress: 100 }
                  : entry,
              ),
            );
          } else if (docStatus === 'failed') {
            setSources((prev) =>
              prev.map((entry) =>
                entry.id === id
                  ? { ...entry, status: 'error', error: '索引失败，请在资料列表重新处理' }
                  : entry,
              ),
            );
          } else {
            setSources((prev) =>
              prev.map((entry) =>
                entry.id === id
                  ? {
                      ...entry,
                      stage: job.stage,
                      progress: Math.max(entry.progress, job.progress),
                    }
                  : entry,
              ),
            );
          }
          continue;
        }
        setSources((prev) =>
          prev.map((entry) =>
            entry.id === id
              ? { ...entry, stage: job.stage, progress: Math.max(entry.progress, job.progress) }
              : entry,
          ),
        );
      } catch {
        // 轮询是一次尽力而为的读取，失败时留给下一轮，不打断页面。
      }
    }
  }, []);

  const hasPendingJobs = sources.some((item) => item.status === 'processing' && item.jobId);
  useEffect(() => {
    if (!hasPendingJobs) return;
    void pollJobs();
    const timer = window.setInterval(() => void pollJobs(), 2500);
    return () => window.clearInterval(timer);
  }, [hasPendingJobs, pollJobs]);

  useEffect(() => {
    if (!allFinished || uploading) return;
    showToast('导入完成，资料已可检索');
    const timer = window.setTimeout(() => router.push(`/knowledge-bases/${kbId}`), 480);
    return () => window.clearTimeout(timer);
  }, [allFinished, kbId, router, showToast, uploading]);

  if (boot !== 'ready' || !kb) {
    return (
      <div className="kb-import-page fgi-page">
        <div className="fgi-inner">
          <div className="fgi-main">
            <div className="fgi-prev-empty">
              {boot === 'loading'
                ? '正在加载知识库…'
                : boot === 'missing'
                  ? '知识库不存在或已被删除'
                  : bootMessage || '加载失败，请稍后重试'}
            </div>
            {boot === 'missing' ? (
              <div className="fgi-foot">
                <Link className="fgi-btn-default" href="/knowledge-bases">
                  返回知识库列表
                </Link>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const urlParsed = parseImportUrls(urlInput);
  const sourceNextEnabled =
    source === 'local'
      ? sources.length > 0 && !sources.some((item) => item.uploading)
      : source === 'url'
        ? urlParsed.urls.length > 0 && urlParsed.invalid.length === 0
        : !validateCustomText(customName, customText);
  const previewSource = sources.find((item) => item.id === previewId) ?? null;

  return (
    <div className="kb-import-page fgi-page">
      <div className="fgi-inner">
        <div className="fgi-top">
          {step === 0 ? (
            <button
              className="fgi-exitwrap fgi-exitbtn"
              type="button"
              onClick={() => router.push(`/knowledge-bases/${kbId}`)}
            >
              <span className="fgi-roundback">
                <Icon name="chevron-left" size={14} />
              </span>
              <span>退出</span>
            </button>
          ) : (
            <button
              className="fgi-backbtn"
              type="button"
              disabled={uploading}
              onClick={() => {
                if (step === 1 && previewId) setPreviewId(null);
                setStep(step - 1);
              }}
            >
              <Icon name="chevron-left" size={14} />
              <span>上一步</span>
            </button>
          )}
        </div>

        {kb && !kb.embedding_model_id ? (
          <div className="kb-action-error" role="alert">
            <Icon name="alert-triangle" size={15} />
            <span>
              当前知识库尚未配置索引模型，请先前往
              <Link href={`/knowledge-bases/${kbId}`}>知识库设置</Link>
              选择已启用的嵌入模型；若暂无可用模型，请先前往
              <Link href="/ai-services">「模型服务」</Link>
              配置索引模型。
            </span>
          </div>
        ) : null}

        <div className="fgi-steps">
          <div className="fgi-steps-inner">
            {STEP_LABELS.map((label, index) => (
              <Fragment key={label}>
                <div
                  className={`fgi-step ${index === step ? 'active' : ''} ${index < step ? 'done' : ''}`}
                >
                  <span className="fgi-step-num">
                    {index < step ? <Icon name="check" size={12} /> : index + 1}
                  </span>
                  <span className="fgi-step-title">{label}</span>
                </div>
                {index < STEP_LABELS.length - 1 ? (
                  <span className={`fgi-stepline ${index < step ? 'done' : ''}`} />
                ) : null}
              </Fragment>
            ))}
          </div>
        </div>

        {step === 0 && source === 'local' ? (
          <div className="fgi-main">
            <div className="fgi-local">
              <div
                className={`fgi-dropzone ${sources.length >= 5 ? 'maxed' : ''}`}
                role="button"
                aria-disabled={sources.length >= 5}
                tabIndex={sources.length >= 5 ? -1 : 0}
                onClick={() => {
                  if (sources.length < 5) inputRef.current?.click();
                }}
                onKeyDown={(event) => {
                  if ((event.key === 'Enter' || event.key === ' ') && sources.length < 5) {
                    event.preventDefault();
                    inputRef.current?.click();
                  }
                }}
                onDragOver={(event) => event.preventDefault()}
                aria-describedby={localError ? 'fgiLocalError' : undefined}
                onDrop={(event) => {
                  event.preventDefault();
                  if (sources.length < 5) addFiles(Array.from(event.dataTransfer.files));
                }}
              >
                <span className="fgi-dz-icon">
                  <Icon name="upload" size={30} />
                </span>
                {sources.length >= 5 ? (
                  <>
                    <span className="fgi-dz-title">
                      {overflowIgnored > 0
                        ? `已达上限，本次有 ${overflowIgnored} 个文件未加入`
                        : '已达 5 个文件上限'}
                    </span>
                    <span className="fgi-dz-sub">请先在下方表格移除文件，再继续添加</span>
                  </>
                ) : (
                  <>
                    <span className="fgi-dz-title">点击或拖动文件到此处上传</span>
                    <span className="fgi-dz-sub">{IMPORT_FORMATS_HINT}</span>
                    <span className="fgi-dz-sub">
                      {IMPORT_LIMITS_HINT}（{IMAGE_INDEX_HINT}）
                    </span>
                  </>
                )}
              </div>
              <input
                ref={inputRef}
                id="wizardFileInput"
                data-testid="wizard-file-input"
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  addFiles(files);
                }}
              />
              {sources.length && !duplicates.length ? (
                <table className="fgi-table fgi-upload-table">
                  <thead>
                    <tr>
                      <th>文件名</th>
                      <th style={{ width: 270 }}>处理进度</th>
                      <th style={{ width: 130 }}>文件大小</th>
                      <th style={{ width: 90 }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sources.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <div className="fgi-filecell">
                            <span className="fgi-fileico">
                              <Icon name="file-text" size={16} />
                            </span>
                            <span>{item.name}</span>
                          </div>
                        </td>
                        <td>
                          {item.readError ? (
                            <span className="fgi-row-error" role="alert">
                              <Icon name="alert-triangle" size={13} />
                              {item.readError}
                            </span>
                          ) : (
                            <span className="fgi-progwrap">
                              <span
                                className={`fgi-progress ${item.progress >= 100 ? 'done' : ''}`}
                              >
                                <span
                                  className="fgi-progress-bar"
                                  style={{ width: `${item.progress}%` }}
                                />
                              </span>
                              <span className="fgi-progtext">
                                {[importStageLabel(item.stage), `${item.progress}%`]
                                  .filter(Boolean)
                                  .join(' ')}
                              </span>
                            </span>
                          )}
                        </td>
                        <td>{formatImportSize(item.size)}</td>
                        <td>
                          <button
                            className="fgi-iconbtn"
                            type="button"
                            title={
                              deletingSourceIds.has(item.id)
                                ? '取消中…'
                                : item.uploading
                                  ? '取消'
                                  : '删除'
                            }
                            disabled={deletingSourceIds.has(item.id)}
                            onClick={() => void removeSourceItem(item)}
                          >
                            <Icon name={item.uploading ? 'x' : 'trash'} size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {localError ? (
                <div
                  id="fgiLocalError"
                  className="fgi-inline-error fgi-local-error"
                  role="alert"
                  aria-live="polite"
                >
                  {localError}
                </div>
              ) : null}
              <div className="fgi-foot">
                <button
                  className="fgi-btn"
                  id="fgiLocalNext"
                  type="button"
                  disabled={!sourceNextEnabled || duplicates.length > 0}
                  onClick={nextFromSource}
                >
                  {duplicates.length ? '下一步' : stepButtonLabel(sources.length, 0, false)}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {step === 0 && source === 'url' ? (
          <div className="fgi-main">
            <div className="fgi-narrow fgi-linkform">
              <p className="fgi-source-hint">
                从网页链接导入 · 每次最多 10 个静态页面，提交后由服务端队列抓取正文。
              </p>
              <div className="fgi-formrow top">
                <label className="fgi-label" htmlFor="fgiLinksInput">
                  网络链接
                </label>
                <textarea
                  id="fgiLinksInput"
                  className="fgi-textarea fgi-linkarea"
                  rows={10}
                  value={urlInput}
                  aria-invalid={Boolean(urlError)}
                  aria-describedby={urlError ? 'fgiLinksError' : undefined}
                  placeholder="仅支持静态链接，如果上传后数据为空，可能该链接无法被读取&#10;每行一个，每次最多 10 个链接"
                  onChange={(event) => {
                    setUrlInput(event.target.value);
                    setUrlError('');
                  }}
                />
              </div>
              {urlError ? (
                <div id="fgiLinksError" className="fgi-inline-error" role="alert">
                  {urlError}
                </div>
              ) : null}
              <div className="fgi-formrow top">
                <label className="fgi-label" htmlFor="fgiSelectorInput">
                  选择器
                  <div className="fgi-label-sub">
                    <button
                      type="button"
                      className="fgi-link fgi-linkbtn"
                      aria-expanded={selectorHintOpen}
                      aria-controls="fgiSelectorHint"
                      onClick={() => setSelectorHintOpen((open) => !open)}
                    >
                      使用教程
                    </button>
                  </div>
                </label>
                <input
                  id="fgiSelectorInput"
                  className="fgi-input fgi-selector-input"
                  value={selector}
                  onChange={(event) => setSelector(event.target.value)}
                  placeholder="body .content #document"
                />
                {selectorHintOpen ? (
                  <p className="fgi-dz-sub fgi-selector-hint" id="fgiSelectorHint">
                    选择器用于指定网页中需要提取的正文区域，例如 body .content
                    #document。支持标签、.class、#id
                    与空格表示的后代组合；留空则提取整页正文，匹配不到会明确报错。
                  </p>
                ) : null}
              </div>
              <p className="fgi-dz-sub fgi-link-note">
                系统会抓取公开网页正文；若目标站点有跨域限制导致抓取失败，请复制正文后改用「自定义文本」导入。
              </p>
              <div className="fgi-linkchips">
                {urlParsed.urls.map((url) => (
                  <div className="fgi-linkchip" key={url}>
                    <Icon name="globe" size={15} />
                    <span className="fgi-linktext">{url}</span>
                    <button
                      className="fgi-chipx"
                      type="button"
                      title="移除"
                      onClick={() =>
                        setUrlInput(urlParsed.urls.filter((u) => u !== url).join('\n'))
                      }
                    >
                      <Icon name="x" size={14} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="fgi-foot">
                <button
                  className="fgi-btn"
                  type="button"
                  disabled={!sourceNextEnabled}
                  onClick={nextFromSource}
                >
                  下一步
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {step === 0 && source === 'custom' ? (
          <div className="fgi-main">
            <div className="fgi-narrow fgi-custom">
              <p className="fgi-source-hint">
                粘贴或输入文本，服务端将按与文件相同的清洗、分块流水线处理。
              </p>
              <div className="fgi-formrow">
                <label className="fgi-label" htmlFor="fgiCustomName">
                  资料名称
                </label>
                <input
                  id="fgiCustomName"
                  className="fgi-input fgi-custom-name"
                  aria-invalid={Boolean(customError)}
                  aria-describedby={customError ? 'fgiCustomError' : undefined}
                  value={customName}
                  maxLength={255}
                  placeholder="资料名称"
                  onChange={(event) => {
                    setCustomName(event.target.value);
                    setCustomError('');
                  }}
                />
              </div>
              <div className="fgi-formrow top">
                <label className="fgi-label" htmlFor="fgiCustomText">
                  资料内容
                </label>
                <textarea
                  id="fgiCustomText"
                  className="fgi-textarea"
                  rows={15}
                  aria-invalid={Boolean(customError)}
                  aria-describedby={customError ? 'fgiCustomError' : undefined}
                  value={customText}
                  placeholder="资料内容"
                  onChange={(event) => {
                    setCustomText(event.target.value);
                    setCustomError('');
                  }}
                />
              </div>
              {customError ? (
                <div id="fgiCustomError" className="fgi-inline-error" role="alert">
                  {customError}
                </div>
              ) : null}
              <div className="fgi-foot">
                <button
                  className="fgi-btn"
                  type="button"
                  disabled={!sourceNextEnabled}
                  onClick={nextFromSource}
                >
                  下一步
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="fgi-main">
            <div className="fgi-params">
              <div className="fgi-param-inner">
                <div className="fgi-acc fgi-acc-second">
                  <div className="fgi-acc-head" onClick={() => setProcessOpen((open) => !open)}>
                    <span className="fgi-acc-bar" />
                    <span className="fgi-acc-title">数据处理方式设置</span>
                    <span className={`fgi-acc-chev ${processOpen ? '' : 'open'}`}>
                      <Icon name="chevron-up" size={14} />
                    </span>
                  </div>
                  {processOpen ? (
                    <div className="fgi-acc-body fgi-process-body">
                      <div className="fgi-pgroup">
                        <div className="fgi-plabel">处理方式</div>
                        <div className="fgi-modegrid">
                          <button
                            type="button"
                            className={`fgi-optcard ${params.trainingType === 'chunk' ? 'on' : ''}`}
                            onClick={() => setParams((p) => ({ ...p, trainingType: 'chunk' }))}
                          >
                            <span
                              className={`fgi-radio ${params.trainingType === 'chunk' ? 'on' : ''}`}
                            />
                            <span className="fgi-opt-title">分块存储</span>
                            <span
                              className="fgi-tip"
                              title="将文本按规则切分为多个分块后分别建立索引"
                            >
                              <Icon name="info" size={13} />
                            </span>
                          </button>
                          <button
                            type="button"
                            className={`fgi-optcard ${params.trainingType === 'qa' ? 'on' : ''}`}
                            onClick={() => setParams((p) => ({ ...p, trainingType: 'qa' }))}
                          >
                            <span
                              className={`fgi-radio ${params.trainingType === 'qa' ? 'on' : ''}`}
                            />
                            <span className="fgi-opt-title">问答对提取</span>
                            <span
                              className="fgi-tip"
                              title="由文本理解模型将分块生成为问答对索引，替代原文分块"
                            >
                              <Icon name="info" size={13} />
                            </span>
                          </button>
                        </div>
                      </div>
                      {params.trainingType === 'chunk' ? (
                        <>
                          <div className="fgi-pgroup">
                            <div className="fgi-plabel">
                              分块条件
                              <span
                                className="fgi-tip"
                                title="当原文长度超过设定值时，才会按分块规则切分为多个分块"
                              >
                                <Icon name="info" size={13} />
                              </span>
                            </div>
                            <div className="fgi-row gap8">
                              <div className="fgi-grow">
                                <div className="fgi-selwrap">
                                  <select
                                    className="fgi-select fgi-select-sm"
                                    value={params.triggerType}
                                    aria-label="分块条件"
                                    onChange={(event) =>
                                      setParams((p) => ({
                                        ...p,
                                        triggerType: event.target.value as 'minSize' | 'forceChunk',
                                      }))
                                    }
                                  >
                                    <option value="minSize">原文长度大于</option>
                                    <option value="forceChunk">强制切分</option>
                                  </select>
                                  <span className="sel-chev">
                                    <Icon name="chevron-down" size={13} />
                                  </span>
                                </div>
                              </div>
                              <div className="fgi-condval">
                                <input
                                  className="fgi-input fgi-input-sm"
                                  type="number"
                                  min={100}
                                  max={100000}
                                  step={100}
                                  value={params.conditionLength}
                                  onChange={(event) =>
                                    setParams((p) => ({
                                      ...p,
                                      conditionLength: Number(event.target.value) || 1000,
                                    }))
                                  }
                                />
                              </div>
                            </div>
                          </div>
                          <div className="fgi-pgroup">
                            <div className="fgi-plabel">索引增强</div>
                            <div className="fgi-checkgrid">
                              <label className="fgi-checkline">
                                <input
                                  type="checkbox"
                                  checked={params.includeTitle}
                                  onChange={(event) =>
                                    setParams((p) => ({ ...p, includeTitle: event.target.checked }))
                                  }
                                />
                                <span>
                                  将标题加入索引
                                  <span
                                    className="fgi-tip"
                                    title="为分块索引附加 “# 资料名称” 前缀，不修改原文分块"
                                  >
                                    <Icon name="info" size={13} />
                                  </span>
                                </span>
                              </label>
                              <label className="fgi-checkline">
                                <input
                                  type="checkbox"
                                  checked={params.autoIndexes}
                                  onChange={(event) =>
                                    setParams((p) => ({ ...p, autoIndexes: event.target.checked }))
                                  }
                                />
                                <span>
                                  自动生成补充索引
                                  <span
                                    className="fgi-tip"
                                    title="由文本理解模型为每个分块生成摘要与问题补充索引"
                                  >
                                    <Icon name="info" size={13} />
                                  </span>
                                </span>
                              </label>
                              <label className="fgi-checkline">
                                <input
                                  type="checkbox"
                                  checked={params.imageIndex}
                                  onChange={(event) =>
                                    setParams((p) => ({ ...p, imageIndex: event.target.checked }))
                                  }
                                />
                                <span>
                                  图片自动索引
                                  <span className="fgi-tip" title={IMAGE_INDEX_HINT}>
                                    <Icon name="info" size={13} />
                                  </span>
                                </span>
                              </label>
                              <label className="fgi-checkline">
                                <input
                                  type="checkbox"
                                  checked={params.customPdfParse}
                                  onChange={(event) =>
                                    setParams((p) => ({
                                      ...p,
                                      customPdfParse: event.target.checked,
                                    }))
                                  }
                                />
                                <span>
                                  PDF 增强解析
                                  <span
                                    className="fgi-tip"
                                    title="仅对 PDF 生效：修复断词并合并被换行拆开的段落"
                                  >
                                    <Icon name="info" size={13} />
                                  </span>
                                </span>
                              </label>
                            </div>
                          </div>
                        </>
                      ) : null}
                      <div className="fgi-pgroup">
                        <div className="fgi-plabel">分块处理参数</div>
                        <div className="fgi-optstack">
                          <button
                            type="button"
                            className={`fgi-optcard fgi-optwide ${params.chunkSettingMode === 'auto' ? 'on' : ''}`}
                            onClick={() => setParams((p) => ({ ...p, chunkSettingMode: 'auto' }))}
                          >
                            <span
                              className={`fgi-radio ${params.chunkSettingMode === 'auto' ? 'on' : ''}`}
                            />
                            <span className="fgi-opt-text">
                              <b>默认</b>
                              <small>使用系统默认的参数和规则</small>
                            </span>
                          </button>
                          <button
                            type="button"
                            className={`fgi-optcard fgi-optwide ${params.chunkSettingMode === 'custom' ? 'on' : ''}`}
                            onClick={() => setParams((p) => ({ ...p, chunkSettingMode: 'custom' }))}
                          >
                            <span
                              className={`fgi-radio ${params.chunkSettingMode === 'custom' ? 'on' : ''}`}
                            />
                            <span className="fgi-opt-text">
                              <b>自定义</b>
                              <small>自定义设置数据处理规则</small>
                            </span>
                          </button>
                        </div>
                        {params.chunkSettingMode === 'custom' ? (
                          <div className="fgi-custom-panel">
                            <div className="fgi-cfield">
                              <div className="fgi-clabel">最大分块大小（字符）</div>
                              <input
                                className="fgi-input fgi-input-sm"
                                type="number"
                                min={IMPORT_MIN_CHUNK_SIZE}
                                max={IMPORT_MAX_CHUNK_SIZE}
                                step={100}
                                value={params.chunkSize}
                                onChange={(event) =>
                                  setParams((p) => ({
                                    ...p,
                                    chunkSize: Math.max(
                                      IMPORT_MIN_CHUNK_SIZE,
                                      Math.min(
                                        IMPORT_MAX_CHUNK_SIZE,
                                        Number(event.target.value) || IMPORT_DEFAULT_CHUNK_SIZE,
                                      ),
                                    ),
                                  }))
                                }
                              />
                            </div>
                            <div className="fgi-cfield">
                              <div className="fgi-clabel">分块重叠（字符）</div>
                              <input
                                className="fgi-input fgi-input-sm"
                                type="number"
                                min={0}
                                max={400}
                                step={10}
                                value={params.chunkOverlap}
                                onChange={(event) =>
                                  setParams((p) => ({
                                    ...p,
                                    chunkOverlap: Math.max(
                                      0,
                                      Math.min(400, Number(event.target.value) || 0),
                                    ),
                                  }))
                                }
                              />
                            </div>
                            <div className="fgi-cfield">
                              <div className="fgi-clabel">分块策略</div>
                              <div className="fgi-selwrap">
                                <select
                                  className="fgi-select fgi-select-sm"
                                  value={params.chunkSplitMode}
                                  aria-label="分块策略"
                                  onChange={(event) =>
                                    setParams((p) => ({
                                      ...p,
                                      chunkSplitMode: event.target.value as
                                        'auto' | 'paragraph' | 'size' | 'char',
                                    }))
                                  }
                                >
                                  <option value="auto">自动（按段落）</option>
                                  <option value="paragraph">按段落</option>
                                  <option value="size">按长度</option>
                                  <option value="char">按分隔符</option>
                                </select>
                                <span className="sel-chev">
                                  <Icon name="chevron-down" size={13} />
                                </span>
                              </div>
                            </div>
                            {params.chunkSplitMode === 'char' ? (
                              <div className="fgi-cfield">
                                <div className="fgi-clabel">分隔符</div>
                                <input
                                  className="fgi-input fgi-input-sm"
                                  type="text"
                                  maxLength={100}
                                  value={params.chunkSplitter}
                                  placeholder="例如：###"
                                  onChange={(event) =>
                                    setParams((p) => ({
                                      ...p,
                                      chunkSplitter: event.target.value,
                                    }))
                                  }
                                />
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                        <div className="fgi-pgroup">
                          <div className="fgi-plabel">
                            文本预处理规则
                            <span
                              className="fgi-tip"
                              title="在分块前对原文做本地清洗，不改变原始存档内容"
                            >
                              <Icon name="info" size={13} />
                            </span>
                          </div>
                          <div className="fgi-checkgrid">
                            <label className="fgi-checkline">
                              <input
                                type="checkbox"
                                checked={params.preCleanSpace}
                                onChange={(event) =>
                                  setParams((p) => ({
                                    ...p,
                                    preCleanSpace: event.target.checked,
                                  }))
                                }
                              />
                              <span>合并连续空格与换行</span>
                            </label>
                            <label className="fgi-checkline">
                              <input
                                type="checkbox"
                                checked={params.preRemoveUrl}
                                onChange={(event) =>
                                  setParams((p) => ({
                                    ...p,
                                    preRemoveUrl: event.target.checked,
                                  }))
                                }
                              />
                              <span>移除 URL 与邮箱地址</span>
                            </label>
                            <label className="fgi-checkline">
                              <input
                                type="checkbox"
                                checked={params.preTrimEmpty}
                                onChange={(event) =>
                                  setParams((p) => ({
                                    ...p,
                                    preTrimEmpty: event.target.checked,
                                  }))
                                }
                              />
                              <span>移除空行</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
                <div className="fgi-foot">
                  <button
                    className="fgi-btn"
                    type="button"
                    onClick={() => {
                      setPreviewId((id) => id ?? sources[0]?.id ?? null);
                      setStep(2);
                    }}
                  >
                    下一步
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="fgi-main fgi-main-preview">
            <div className="fgi-preview-wrap">
              <div className="fgi-preview">
                <div className="fgi-prev-col fgi-prev-left">
                  <div className="fgi-prev-head">
                    <span className="fgi-prev-title">文件列表</span>
                  </div>
                  <div className="fgi-prev-list">
                    {sources.map((item) => (
                      <button
                        type="button"
                        key={item.id}
                        className={`fgi-prev-src ${previewId === item.id ? 'active' : ''}`}
                        onClick={() => setPreviewId(item.id)}
                      >
                        <span className="fgi-prev-srcico">
                          <Icon name="file-text" size={18} />
                        </span>
                        <span className="fgi-prev-srcname">{item.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="fgi-prev-col fgi-prev-right">
                  <div className="fgi-prev-head">
                    <span className="fgi-prev-title">分块预览</span>
                    <span
                      className="fgi-prev-count"
                      title="前端按空行与 20% 重叠估算，实际分块数以入库 chunk_count 为准"
                    >
                      共 {previewData.total} 个分块（估算，实际以入库为准），最多展示 10 个
                    </span>
                  </div>
                  <div className="fgi-prev-body">
                    {!previewSource ? (
                      <div className="fgi-prev-empty">点击左侧文件后进行预览</div>
                    ) : previewSource.kind === 'url' ? (
                      <div className="fgi-prev-empty">
                        网页正文将在提交后由服务端队列抓取，完成后可在资料详情查看分块
                      </div>
                    ) : isImageImportName(previewSource.name) ? (
                      <div className="fgi-prev-empty">{IMAGE_INDEX_HINT}</div>
                    ) : previewData.chunks.length ? (
                      previewData.chunks.map((chunk, index) => (
                        <div className="fgi-chunk" key={`${chunk.q.slice(0, 16)}-${index}`}>
                          {previewChunkParagraph(chunk.q)}
                          {previewChunkParagraph(chunk.a)}
                        </div>
                      ))
                    ) : previewSource.text ? (
                      <div className="fgi-prev-empty">文件内容为空</div>
                    ) : (
                      <div className="fgi-prev-empty">
                        文件正文将在服务端解析，提交导入后可查看分块
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="fgi-foot">
                <button className="fgi-btn" type="button" onClick={() => setStep(3)}>
                  下一步
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="fgi-main">
            <div className="fgi-upload-wrap">
              <table className="fgi-table fgi-upload-status">
                <thead>
                  <tr>
                    <th>来源名</th>
                    <th>状态</th>
                    <th style={{ width: 110 }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="fgi-filecell">
                          <span className="fgi-fileico">
                            <Icon name="file-text" size={16} />
                          </span>
                          <span>{item.name}</span>
                        </div>
                        {item.error ? (
                          <div className="fgi-row-error" role="alert">
                            <Icon name="alert-triangle" size={13} />
                            {item.error}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        {item.error ? (
                          <span className="fgi-tag error">导入失败</span>
                        ) : item.status === 'finish' ? (
                          <span className="fgi-tag finish">完成</span>
                        ) : item.status === 'processing' ? (
                          <span className="fgi-tag creating">
                            {[importStageLabel(item.stage), `${item.progress}%`]
                              .filter(Boolean)
                              .join(' ')}
                          </span>
                        ) : item.status === 'creating' ? (
                          <span className="fgi-tag creating">创建中</span>
                        ) : (
                          <span className="fgi-tag waiting">等待中</span>
                        )}
                      </td>
                      <td>
                        {!uploading && item.error ? (
                          <button
                            className="fgi-btn-text"
                            type="button"
                            title="重新提交该来源"
                            onClick={() => void startUpload()}
                          >
                            重试
                          </button>
                        ) : null}
                        {!uploading && item.status !== 'finish' ? (
                          <button
                            className="fgi-iconbtn danger"
                            type="button"
                            title={deletingSourceIds.has(item.id) ? '取消中…' : '删除'}
                            disabled={deletingSourceIds.has(item.id)}
                            onClick={() => void removeSourceItem(item)}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="fgi-foot">
                <button
                  className="fgi-btn"
                  id="fgiStartUploadBtn"
                  type="button"
                  disabled={uploading || hasPendingJobs || sources.length === 0}
                  onClick={() => void startUpload()}
                >
                  {stepButtonLabel(sources.length, 3, allFinished, allFailed)}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {duplicates.length ? (
        <div className="modal-backdrop s18-confirm-bg v34-dup-layer">
          <div className="modal fg-modal" role="alertdialog" aria-modal="true">
            <div className="modal-head">
              <h3 className="modal-title">检测到 {duplicates.length} 个重复文件</h3>
              <button
                type="button"
                className="icon-btn modal-x"
                aria-label="关闭"
                onClick={() => {
                  setDuplicates([]);
                  setChoices([]);
                }}
              >
                <Icon name="x" size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="v34-dup-banner">
                检测到与知识库中已有资料重复的文件。<b>跳过</b>不导入；<b>覆盖</b>
                用新文件替换原资料；<b>保留</b>同时保留两份。
              </div>
              <div className="v34-dup-list">
                {duplicates.map((duplicate, index) => (
                  <div className="v34-dup-row" key={duplicate.sourceId}>
                    <span className="v34-dup-name" title={duplicate.sourceName}>
                      {duplicate.sourceName}
                    </span>
                    <span className="v34-dup-tag">
                      {duplicateReasonLabel(duplicate.reasons)} · 已有：
                      {duplicate.existingNames.join('、')}
                    </span>
                    <div className="v34-dup-actions">
                      {(['skip', 'overwrite', 'keep'] as const).map((action) => (
                        <label className="v34-choice-row" key={action}>
                          <input
                            type="radio"
                            name={`v34dup${index}`}
                            value={action}
                            checked={choices[index] === action}
                            onChange={() =>
                              setChoices((cur) =>
                                cur.map((value, i) => (i === index ? action : value)),
                              )
                            }
                          />{' '}
                          {action === 'skip' ? '跳过' : action === 'overwrite' ? '覆盖' : '保留'}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="modal-foot">
              <button
                type="button"
                className="fg-btn-default"
                onClick={() => {
                  setDuplicates([]);
                  setChoices([]);
                }}
              >
                返回上传
              </button>
              <button type="button" className="btn btn-primary" onClick={applyDuplicates}>
                按选择继续
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
