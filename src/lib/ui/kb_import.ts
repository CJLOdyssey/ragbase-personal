import {
  defaultChunkOverlap,
  normalizeImportParams,
  resolveEffectiveChunkParams,
  type ImportParams,
} from '@/lib/shared/import_params';

/**
 * Pure helpers for the knowledge-base import wizard (UI-05). File reading,
 * uploads and queue polling stay in the page client; deterministic validation,
 * preview chunking, duplicate choices and request payloads live here.
 */

export type ImportSource = 'local' | 'url' | 'custom';
export type DuplicateAction = 'skip' | 'overwrite' | 'keep';
export type DuplicatePolicy = 'reject' | 'skip' | 'overwrite' | 'keep';

export const IMPORT_STEP_LABELS = ['选择文件', '参数设置', '数据预览', '确认上传'] as const;
export const IMPORT_MAX_FILES = 5;
export const IMPORT_MAX_FILE_BYTES = 20 * 1024 * 1024;
export const IMPORT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMPORT_MAX_URLS = 10;
/** 导入向导允许的分块大小范围（P02）；必须与后端 `MIN/MAX_CHUNK_SIZE` 一致，由守卫测试钉死。 */
export const IMPORT_MIN_CHUNK_SIZE = 200;
export const IMPORT_MAX_CHUNK_SIZE = 4000;
export const IMPORT_DEFAULT_CHUNK_SIZE = 1000;
/**
 * 导入向导默认分块重叠（R01）：对齐 参考实现 overlapRatio=0.2，chunk_size 1000 → 200。
 * 由 `tests/unit/kb_import_chunk_guard.test.ts` 守住。
 */
export const IMPORT_DEFAULT_CHUNK_OVERLAP = 200;
/** 图片索引与检索的统一口径文案；导入页、预览区与搜索测试图片按钮共用。 */
export const IMAGE_INDEX_HINT =
  '未开启图片自动索引仅存档；开启且配置图片理解模型后生成描述并参与检索';
/**
 * 与后端 SUPPORTED_DOCUMENT_FORMATS + EXTENSION_ALIASES 必须一一对应：
 * backend/src/lib/ingestion/file_validation.ts。tests/unit 有一条守卫用例
 * 断言这里的每个扩展名都能被后端接受，禁止单侧增删（F28）。
 */
export const IMPORT_FORMATS = [
  '.pdf',
  '.docx',
  '.pptx',
  '.xlsx',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.yaml',
  '.yml',
  '.log',
  '.js',
  '.ts',
  '.py',
  '.css',
  '.sql',
  '.ipynb',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
] as const;

const importFormatLabels = (formats: readonly string[]): string =>
  formats.map((ext) => ext.slice(1).toUpperCase()).join(' / ');
const importImageFormats = IMPORT_FORMATS.filter((ext) => isImageImportName(`file${ext}`));
const importDocumentFormats = IMPORT_FORMATS.filter((ext) => !isImageImportName(`file${ext}`));
/**
 * 拖拽区支持格式文案直接由 IMPORT_FORMATS 推导，与后端文件注册表保持一致，
 * 覆盖 .gif 及全部纯文本别名（markdown/htm/tsv 等），避免文案漏列真实支持类型。
 */
export const IMPORT_FORMATS_HINT = `支持文档 ${importFormatLabels(importDocumentFormats)}，图片 ${importFormatLabels(importImageFormats)}`;
/** 拖拽区数量与大小上限文案：与后端配额默认值（5 个 / 文档 20 MB / 图片 10 MB）对齐。 */
export const IMPORT_LIMITS_HINT = `单次最多 ${IMPORT_MAX_FILES} 个文件，文档 ≤ ${IMPORT_MAX_FILE_BYTES / (1024 * 1024)} MB，图片 ≤ ${IMPORT_MAX_IMAGE_BYTES / (1024 * 1024)} MB`;

export interface ImportPreviewChunk {
  q: string;
  a: string;
}
export interface ParsedPreview {
  total: number;
  chunks: ImportPreviewChunk[];
}

export function importSourceFromQuery(value: string | null | undefined): ImportSource {
  if (value === 'url' || value === 'link') return 'url';
  if (value === 'custom' || value === 'text') return 'custom';
  return 'local';
}

export function importSourceQuery(source: ImportSource): string {
  return source === 'local' ? 'local' : source;
}

export function isSupportedImportName(name: string): boolean {
  const lower = name.toLowerCase();
  return IMPORT_FORMATS.some((ext) => lower.endsWith(ext));
}

export function isImageImportName(name: string): boolean {
  return /\.(png|jpe?g|webp|gif)$/i.test(name);
}

export function importFileFormat(name: string): string {
  const parts = name.split('.');
  return parts.length > 1 ? (parts.pop() ?? 'txt').toLowerCase() : 'txt';
}

export function validateImportFile(file: { name: string; size: number }): string | null {
  if (!isSupportedImportName(file.name)) return '不支持的文件类型';
  if (isImageImportName(file.name)) {
    if (file.size > IMPORT_MAX_IMAGE_BYTES) return '图片大小超过 10 MB';
    return null;
  }
  if (file.size > IMPORT_MAX_FILE_BYTES) return '文件大小超过 20 MB';
  return null;
}

export function formatImportSize(bytes: number): string {
  const safe = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safe >= 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  if (safe >= 1024) return `${(safe / 1024).toFixed(1)} KB`;
  return `${Math.round(safe)} B`;
}

export function parseImportUrls(input: string): { urls: string[]; invalid: string[] } {
  const urls: string[] = [];
  const invalid: string[] = [];
  for (const raw of input.split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (urls.includes(trimmed) || invalid.includes(trimmed)) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        invalid.push(trimmed);
      } else {
        urls.push(parsed.href);
      }
    } catch {
      invalid.push(trimmed);
    }
  }
  return { urls, invalid };
}

export function validateCustomText(name: string, text: string): string | null {
  if (!name.trim()) return '请输入资料名称';
  if (name.trim().length > 255) return '资料名称最多 255 个字符';
  if (!text.trim()) return '请输入资料内容';
  if (text.length > 500000) return '资料内容最多 500000 个字符';
  return null;
}

/** Client-side preview that mirrors the backend paragraph/length chunking. */
export function buildPreviewChunks(
  text: string,
  chunkSize = 1000,
  chunkOverlap = defaultChunkOverlap(chunkSize),
): ParsedPreview {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!normalized) return { total: 0, chunks: [] };
  const blocks = normalized
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean);
  const all: ImportPreviewChunk[] = [];
  for (const block of blocks.length ? blocks : [normalized]) {
    if (block.length <= chunkSize) {
      all.push({ q: block, a: '' });
      continue;
    }
    const step = Math.max(1, chunkSize - chunkOverlap);
    for (let index = 0; index < block.length; index += step) {
      const part = block.slice(index, index + chunkSize).trim();
      if (part) all.push({ q: part, a: '' });
      if (index + chunkSize >= block.length) break;
    }
  }
  return { total: all.length, chunks: all.slice(0, 10) };
}

export type ServerDuplicateReason = 'name' | 'content' | 'url';

export interface ServerDuplicateEntry {
  fileIndex: number;
  name: string;
  reasons: ServerDuplicateReason[];
  existingDocumentId: string | null;
  existingName: string;
}

export interface DuplicateDialogRow {
  sourceId: string;
  sourceName: string;
  reasons: ServerDuplicateReason[];
  existingNames: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isDuplicateReason(value: unknown): value is ServerDuplicateReason {
  return value === 'name' || value === 'content' || value === 'url';
}

/** 解析服务端 409 DOCUMENT_DUPLICATE 的 details.duplicates，非法项直接忽略。 */
export function parseServerDuplicateEntries(details: unknown): ServerDuplicateEntry[] {
  if (!isRecord(details) || !Array.isArray(details.duplicates)) return [];
  const entries: ServerDuplicateEntry[] = [];
  for (const raw of details.duplicates) {
    if (!isRecord(raw)) continue;
    const fileIndex = raw.file_index;
    const name = raw.name;
    if (
      typeof fileIndex !== 'number' ||
      !Number.isInteger(fileIndex) ||
      fileIndex < 0 ||
      typeof name !== 'string' ||
      !name.trim()
    ) {
      continue;
    }
    const reasons = Array.isArray(raw.reasons)
      ? Array.from(new Set(raw.reasons.filter(isDuplicateReason)))
      : [];
    if (reasons.length === 0) continue;
    const existingDocumentId =
      typeof raw.existing_document_id === 'string' && raw.existing_document_id
        ? raw.existing_document_id
        : null;
    const existingName =
      typeof raw.existing_name === 'string' && raw.existing_name.trim() ? raw.existing_name : name;
    entries.push({
      fileIndex,
      name,
      reasons,
      existingDocumentId,
      existingName,
    });
  }
  return entries;
}

/** 同一来源项命中多个已有资料时合并为弹窗一行，保留原因与已有资料名去重结果。 */
export function groupServerDuplicates(
  entries: readonly ServerDuplicateEntry[],
  sources: readonly { id: string; name: string }[],
): DuplicateDialogRow[] {
  const rows = new Map<string, DuplicateDialogRow>();
  for (const entry of entries) {
    const source = sources[entry.fileIndex];
    if (!source) continue;
    let row = rows.get(source.id);
    if (!row) {
      row = {
        sourceId: source.id,
        sourceName: entry.name || source.name,
        reasons: [],
        existingNames: [],
      };
      rows.set(source.id, row);
    }
    for (const reason of entry.reasons) {
      if (!row.reasons.includes(reason)) row.reasons.push(reason);
    }
    if (entry.existingName && !row.existingNames.includes(entry.existingName)) {
      row.existingNames.push(entry.existingName);
    }
  }
  return Array.from(rows.values());
}

export function duplicateReasonLabel(reasons: readonly ServerDuplicateReason[]): string {
  const labels: string[] = [];
  for (const reason of reasons) {
    const label = reason === 'name' ? '同名文件' : reason === 'url' ? '相同链接' : '相同内容';
    if (!labels.includes(label)) labels.push(label);
  }
  return labels.length > 0 ? labels.join('、') : '重复资料';
}

const IMPORT_STAGE_LABELS: Record<string, string> = {
  upload: '上传',
  parse: '解析',
  clean: '清洗',
  chunk: '分块',
  embed: '向量化',
  index: '写索引',
};

/** 把后端 import_jobs.stage 翻译成用户能看懂的处理阶段文案（R06）。 */
export function importStageLabel(stage: string | null | undefined): string {
  if (!stage) return '';
  return IMPORT_STAGE_LABELS[stage] ?? '';
}

export function stepButtonLabel(
  count: number,
  step: number,
  allFinished: boolean,
  allFailed = false,
): string {
  if (step === 3) {
    if (allFinished) return `共 ${count} 个文件 | 完成上传`;
    if (allFailed) return `共 ${count} 个文件 | 全部重试`;
    return `共 ${count} 个文件 | 开始上传`;
  }
  return count > 0 ? `共 ${count} 个文件 | 下一步` : '下一步';
}

export interface ImportUiParams {
  trainingType: 'chunk' | 'qa';
  chunkSettingMode: 'auto' | 'custom';
  chunkSize: number;
  chunkOverlap: number;
  triggerType: 'minSize' | 'forceChunk';
  conditionLength: number;
  includeTitle: boolean;
  autoIndexes: boolean;
  imageIndex: boolean;
  chunkSplitMode: 'auto' | 'paragraph' | 'size' | 'char' | 'sentence' | 'heading';
  chunkSplitter: string;
  preCleanSpace: boolean;
  preRemoveUrl: boolean;
  preTrimEmpty: boolean;
  customPdfParse: boolean;
}

export const DEFAULT_IMPORT_UI_PARAMS: ImportUiParams = {
  trainingType: 'chunk',
  chunkSettingMode: 'auto',
  chunkSize: IMPORT_DEFAULT_CHUNK_SIZE,
  chunkOverlap: IMPORT_DEFAULT_CHUNK_OVERLAP,
  triggerType: 'minSize',
  conditionLength: 1000,
  includeTitle: false,
  autoIndexes: true,
  imageIndex: false,
  chunkSplitMode: 'auto',
  chunkSplitter: '',
  preCleanSpace: true,
  preRemoveUrl: false,
  preTrimEmpty: true,
  customPdfParse: false,
};

/**
 * 重训弹窗回填：把资料已存的 parse_config 归一化为导入参数表单初值
 * （未知/缺省字段按共享默认值补齐，与导入向导同一模型）。
 */
export function importUiParamsFromParseConfig(raw: unknown): ImportUiParams {
  const params = normalizeImportParams(raw);
  return {
    trainingType: params.training_type,
    chunkSettingMode: params.chunk_setting_mode,
    chunkSize: params.chunk_size,
    chunkOverlap: params.chunk_overlap,
    triggerType: params.chunk_trigger_type,
    conditionLength: params.chunk_trigger_min_size,
    includeTitle: params.index_prefix_title,
    autoIndexes: params.auto_indexes,
    imageIndex: params.image_index,
    chunkSplitMode: params.chunk_split_mode,
    chunkSplitter: params.chunk_splitter,
    preCleanSpace: params.pre_clean_space,
    preRemoveUrl: params.pre_remove_url,
    preTrimEmpty: params.pre_trim_empty,
    customPdfParse: params.custom_pdf_parse,
  };
}

/** 重训弹窗提交前校验（与后端 parseReindexDocumentInput / 导入校验同一口径）。 */
export function validateRetrainParams(ui: ImportUiParams): string | null {
  if (ui.trainingType !== 'chunk' && ui.trainingType !== 'qa') {
    return '请选择有效的处理方式';
  }
  if (ui.trainingType === 'chunk') {
    if (
      !Number.isInteger(ui.conditionLength) ||
      ui.conditionLength < 100 ||
      ui.conditionLength > 100_000
    ) {
      return '分块条件阈值必须为 100 到 100000 的整数';
    }
  }
  if (ui.chunkSettingMode === 'custom') {
    if (
      !Number.isInteger(ui.chunkSize) ||
      ui.chunkSize < IMPORT_MIN_CHUNK_SIZE ||
      ui.chunkSize > IMPORT_MAX_CHUNK_SIZE
    ) {
      return `分块大小必须为 ${IMPORT_MIN_CHUNK_SIZE} 到 ${IMPORT_MAX_CHUNK_SIZE} 的整数`;
    }
    if (!Number.isInteger(ui.chunkOverlap) || ui.chunkOverlap < 0 || ui.chunkOverlap > 400) {
      return '分块重叠必须为 0 到 400 的整数';
    }
    if (ui.chunkOverlap >= ui.chunkSize) {
      return '分块重叠必须小于分块大小';
    }
    if (ui.chunkSplitMode === 'char' && !ui.chunkSplitter.trim()) {
      return '请填写分隔符';
    }
  }
  return null;
}

/** Maps UI params to shared 对齐参考实现 ImportParams. */
export function importUiToImportParams(ui: ImportUiParams): ImportParams {
  return {
    training_type: ui.trainingType,
    chunk_setting_mode: ui.chunkSettingMode,
    chunk_size: ui.chunkSize,
    chunk_overlap: ui.chunkOverlap,
    chunk_trigger_type: ui.triggerType,
    chunk_trigger_min_size: ui.conditionLength,
    index_prefix_title: ui.includeTitle,
    auto_indexes: ui.autoIndexes,
    image_index: ui.imageIndex,
    chunk_split_mode: ui.chunkSplitMode,
    chunk_splitter: ui.chunkSplitter.trim(),
    pre_clean_space: ui.preCleanSpace,
    pre_remove_url: ui.preRemoveUrl,
    pre_trim_empty: ui.preTrimEmpty,
    custom_pdf_parse: ui.customPdfParse,
  };
}

/**
 * Request payload for upload/import-url/custom-text. Always settles auto mode
 * to 1000/200 so switching back to default never submits stale custom values.
 */
export function buildImportPayload(ui: ImportUiParams): Record<string, unknown> {
  const params = importUiToImportParams(ui);
  const effective = resolveEffectiveChunkParams(params);
  return {
    training_type: params.training_type,
    chunk_setting_mode: params.chunk_setting_mode,
    chunk_size: effective.chunkSize,
    chunk_overlap: effective.chunkOverlap,
    chunk_trigger_type: params.chunk_trigger_type,
    chunk_trigger_min_size: params.chunk_trigger_min_size,
    index_prefix_title: params.index_prefix_title,
    auto_indexes: params.auto_indexes,
    image_index: params.image_index,
    chunk_split_mode: effective.chunkSplitMode,
    ...(effective.chunkSplitMode === 'char' && params.chunk_splitter
      ? { chunk_splitter: params.chunk_splitter }
      : {}),
    pre_clean_space: params.pre_clean_space,
    pre_remove_url: params.pre_remove_url,
    pre_trim_empty: params.pre_trim_empty,
    custom_pdf_parse: params.custom_pdf_parse,
  };
}

function preprocessForPreview(text: string, ui: ImportUiParams): string {
  let value = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  if (ui.preCleanSpace) {
    value = value.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  }
  if (ui.preRemoveUrl) {
    value = value
      .replace(/https?:\/\/[^\s<>"')]+/giu, '')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, '');
  }
  if (ui.preTrimEmpty) {
    value = value
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line.trim().length > 0)
      .join('\n');
  }
  return value.trim();
}

/** Preview uses the same effective chunk size / trigger / pre-clean as backend. */
export function buildPreviewForImportParams(text: string, ui: ImportUiParams): ParsedPreview {
  if (ui.trainingType === 'qa') {
    const pairs: ImportPreviewChunk[] = [];
    const lines = preprocessForPreview(text, ui)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    for (let index = 0; index + 1 < lines.length; index += 2) {
      pairs.push({ q: lines[index] ?? '', a: lines[index + 1] ?? '' });
    }
    return { total: pairs.length, chunks: pairs.slice(0, 10) };
  }
  const cleaned = preprocessForPreview(text, ui);
  if (!cleaned) return { total: 0, chunks: [] };
  const params = importUiToImportParams(ui);
  const effective = resolveEffectiveChunkParams(params);
  if (ui.triggerType === 'minSize' && cleaned.length < ui.conditionLength) {
    return { total: 1, chunks: [{ q: cleaned, a: '' }] };
  }
  return buildPreviewChunks(cleaned, effective.chunkSize, effective.chunkOverlap);
}

export type ImportSubmitMode = 'skip' | 'submit' | 'retry-job' | 'resubmit';

/**
 * 失败重试分流：已有 jobId 的失败项走任务重试接口（重新入队，不重放旧幂等响应）；
 * 没有 jobId 的失败项换新幂等键重新提交；进行中的项保持等待。
 */
export function importSubmitMode(item: { status: string; jobId: string | null }): ImportSubmitMode {
  if (item.status === 'finish' || item.status === 'processing' || item.status === 'creating') {
    return 'skip';
  }
  if (item.status === 'error') return item.jobId ? 'retry-job' : 'resubmit';
  return 'submit';
}

/**
 * 删除向导来源项时是否要调用导入任务取消接口：
 * 仅「已创建并处于排队/处理中」的任务（向导 processing 且已有 jobId）需要终止；
 * 未提交（waiting）、创建中（creating）或已终态（finish/error）项无需取消。
 */
export function importSourceCancelJobId(item: {
  status: string;
  jobId: string | null;
}): string | null {
  if (item.status !== 'processing' || !item.jobId) return null;
  return item.jobId;
}

/** 首次提交保持原键格式；无 jobId 重提时递增 attempt 生成新键，避免旧幂等响应回放。 */
export function importIdempotencyKey(
  kind: 'upload' | 'custom',
  itemId: string,
  policy: DuplicatePolicy,
  attempt = 0,
): string {
  const prefix = kind === 'upload' ? 'import' : 'import-custom';
  const base = `${prefix}-${itemId}-${policy}`;
  return attempt > 0 ? `${base}-retry-${attempt}` : base;
}
