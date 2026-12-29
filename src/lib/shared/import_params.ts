/**
 * Shared import parameter model used by API validation, the import worker and
 * the browser preview. Semantics mirror 参考实现 chunk settings:
 * - auto mode fixes chunk size to 1000 / 20% overlap and splits by paragraph;
 * - custom mode honours user chunk_size / chunk_overlap / split mode;
 * - trigger minSize only splits when text length exceeds the threshold,
 *   forceChunk always splits.
 */
export const MIN_CHUNK_SIZE = 200;
export const MAX_CHUNK_SIZE = 4000;
export const MIN_CHUNK_OVERLAP = 0;
export const MAX_CHUNK_OVERLAP = 400;
export const MIN_CHUNK_TRIGGER_SIZE = 100;
export const MAX_CHUNK_TRIGGER_SIZE = 100_000;
export const FASTGPT_AUTO_CHUNK_SIZE = 1000;
export const FASTGPT_DEFAULT_TRIGGER_SIZE = 1000;
export const FASTGPT_AUTO_CHUNK_OVERLAP = 200;

export type ImportTrainingType = 'chunk' | 'qa';
export type ChunkSettingMode = 'auto' | 'custom';
export type ChunkTriggerType = 'minSize' | 'forceChunk';
export type ChunkSplitMode = 'auto' | 'paragraph' | 'size' | 'char' | 'sentence' | 'heading';

export interface ImportParams {
  training_type: ImportTrainingType;
  chunk_setting_mode: ChunkSettingMode;
  chunk_size: number;
  chunk_overlap: number;
  chunk_trigger_type: ChunkTriggerType;
  chunk_trigger_min_size: number;
  index_prefix_title: boolean;
  auto_indexes: boolean;
  image_index: boolean;
  chunk_split_mode: ChunkSplitMode;
  chunk_splitter: string;
  pre_clean_space: boolean;
  pre_remove_url: boolean;
  pre_trim_empty: boolean;
  custom_pdf_parse: boolean;
}

export interface EffectiveChunkParams {
  chunkSize: number;
  chunkOverlap: number;
  chunkSplitMode: Exclude<ChunkSplitMode, 'auto'>;
}

export const DEFAULT_IMPORT_PARAMS: ImportParams = {
  training_type: 'chunk',
  chunk_setting_mode: 'auto',
  chunk_size: FASTGPT_AUTO_CHUNK_SIZE,
  chunk_overlap: FASTGPT_AUTO_CHUNK_OVERLAP,
  chunk_trigger_type: 'minSize',
  chunk_trigger_min_size: FASTGPT_DEFAULT_TRIGGER_SIZE,
  index_prefix_title: false,
  auto_indexes: true,
  image_index: false,
  chunk_split_mode: 'auto',
  chunk_splitter: '',
  pre_clean_space: true,
  pre_remove_url: false,
  pre_trim_empty: true,
  custom_pdf_parse: false,
};

/** 参考实现 aligns chunk overlap to 20% of chunk size by default. */
export function defaultChunkOverlap(chunkSize: number = FASTGPT_AUTO_CHUNK_SIZE): number {
  const safeSize =
    Number.isFinite(chunkSize) && chunkSize > 0 ? Math.round(chunkSize) : FASTGPT_AUTO_CHUNK_SIZE;
  return Math.min(MAX_CHUNK_OVERLAP, Math.max(MIN_CHUNK_OVERLAP, Math.round(safeSize * 0.2)));
}

export function resolveEffectiveChunkParams(
  input: Partial<ImportParams> | null | undefined,
): EffectiveChunkParams {
  const params = { ...DEFAULT_IMPORT_PARAMS, ...(input ?? {}) };
  if (params.chunk_setting_mode !== 'custom') {
    return {
      chunkSize: FASTGPT_AUTO_CHUNK_SIZE,
      chunkOverlap: FASTGPT_AUTO_CHUNK_OVERLAP,
      chunkSplitMode: 'paragraph',
    };
  }
  const rawSize = Number(params.chunk_size);
  const chunkSize =
    Number.isInteger(rawSize) && rawSize >= MIN_CHUNK_SIZE && rawSize <= MAX_CHUNK_SIZE
      ? rawSize
      : FASTGPT_AUTO_CHUNK_SIZE;
  const hasExplicitOverlap = input?.chunk_overlap !== undefined && input?.chunk_overlap !== null;
  const rawOverlap = Number(params.chunk_overlap);
  const chunkOverlap =
    hasExplicitOverlap &&
    Number.isInteger(rawOverlap) &&
    rawOverlap >= MIN_CHUNK_OVERLAP &&
    rawOverlap <= MAX_CHUNK_OVERLAP &&
    rawOverlap < chunkSize
      ? rawOverlap
      : defaultChunkOverlap(chunkSize);
  const mode = params.chunk_split_mode === 'auto' ? 'paragraph' : params.chunk_split_mode;
  return { chunkSize, chunkOverlap, chunkSplitMode: mode };
}

function boolValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function numberInRange(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

/** Fills missing or malformed persisted values with 兼容对齐 defaults. */
export function normalizeImportParams(raw: unknown): ImportParams {
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const trainingType = record.training_type === 'qa' ? 'qa' : 'chunk';
  const hasExplicitChunkFields =
    record.chunk_size !== undefined || record.chunk_overlap !== undefined;
  const settingMode =
    record.chunk_setting_mode === 'custom' ||
    (record.chunk_setting_mode === undefined && hasExplicitChunkFields)
      ? 'custom'
      : 'auto';
  const triggerType = record.chunk_trigger_type === 'forceChunk' ? 'forceChunk' : 'minSize';
  const splitMode: ChunkSplitMode =
    record.chunk_split_mode === 'paragraph' ||
    record.chunk_split_mode === 'size' ||
    record.chunk_split_mode === 'char' ||
    record.chunk_split_mode === 'sentence' ||
    record.chunk_split_mode === 'heading'
      ? record.chunk_split_mode
      : 'auto';
  const chunkSize = numberInRange(
    record.chunk_size,
    MIN_CHUNK_SIZE,
    MAX_CHUNK_SIZE,
    FASTGPT_AUTO_CHUNK_SIZE,
  );
  const chunkOverlapRaw = numberInRange(
    record.chunk_overlap,
    MIN_CHUNK_OVERLAP,
    MAX_CHUNK_OVERLAP,
    defaultChunkOverlap(chunkSize),
  );
  const chunkOverlap =
    chunkOverlapRaw >= chunkSize ? defaultChunkOverlap(chunkSize) : chunkOverlapRaw;
  return {
    training_type: trainingType,
    chunk_setting_mode: settingMode,
    chunk_size: chunkSize,
    chunk_overlap: chunkOverlap,
    chunk_trigger_type: triggerType,
    chunk_trigger_min_size: numberInRange(
      record.chunk_trigger_min_size,
      MIN_CHUNK_TRIGGER_SIZE,
      MAX_CHUNK_TRIGGER_SIZE,
      FASTGPT_DEFAULT_TRIGGER_SIZE,
    ),
    index_prefix_title: boolValue(record.index_prefix_title, false),
    auto_indexes: boolValue(record.auto_indexes, DEFAULT_IMPORT_PARAMS.auto_indexes),
    image_index: boolValue(record.image_index, false),
    chunk_split_mode: splitMode,
    chunk_splitter:
      typeof record.chunk_splitter === 'string' ? record.chunk_splitter.trim().slice(0, 100) : '',
    pre_clean_space: boolValue(record.pre_clean_space, DEFAULT_IMPORT_PARAMS.pre_clean_space),
    pre_remove_url: boolValue(record.pre_remove_url, DEFAULT_IMPORT_PARAMS.pre_remove_url),
    pre_trim_empty: boolValue(record.pre_trim_empty, DEFAULT_IMPORT_PARAMS.pre_trim_empty),
    custom_pdf_parse: boolValue(record.custom_pdf_parse, false),
  };
}

/** Persists the effective chunk fields alongside the full 对齐参考实现 config. */
export function importParamsToParseConfig(params: ImportParams): Record<string, unknown> {
  const effective = resolveEffectiveChunkParams(params);
  return {
    ...params,
    chunk_size: effective.chunkSize,
    chunk_overlap: effective.chunkOverlap,
  };
}
