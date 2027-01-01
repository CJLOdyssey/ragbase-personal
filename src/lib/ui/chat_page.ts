/**
 * Pure view-model and transport helpers for the real chat session page.
 * Historical runs, SSE frames, citation tokens and handoff parsing stay
 * framework-free so edge cases can be verified with focused unit tests.
 */

export const CHAT_QUESTION_MAX_LENGTH = 4000;
export const CHAT_ATTACHMENT_MAX = 5;
export const ACTIVE_RUN_STATUSES = ['pending', 'retrieving', 'generating'] as const;

export type ChatRunStatus =
  'pending' | 'retrieving' | 'generating' | 'completed' | 'failed' | 'partial' | 'cancelled';

export interface ChatCitationItem {
  kb_id: string;
  document_id: string;
  chunk_id: string;
  document_name: string;
  chunk_index: number;
  similarity: number;
  text: string;
  metadata: Record<string, unknown>;
  document_deleted: boolean;
}

export interface ChatMemoryRefItem {
  id: string;
  content: string;
}

export interface ChatRunAttachmentItem {
  document_id: string;
  name: string;
  size_bytes?: number | null;
}

export interface ChatRunItem {
  id: string;
  session_id: string;
  question: string;
  answer: string | null;
  thinking: string | null;
  memory_refs: ChatMemoryRefItem[];
  answer_type: 'rag' | 'direct' | 'no_hit';
  status: ChatRunStatus | string;
  citations: ChatCitationItem[];
  model_id: string | null;
  provider_fallback: boolean;
  error_code: string | null;
  latency_ms: number | null;
  created_at: string;
  attachments?: ChatRunAttachmentItem[];
}

export interface ChatSessionItem {
  id: string;
  title: string;
  kb_ids: string[];
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ParsedSseFrame {
  event: string;
  data: unknown;
  done: boolean;
}

export interface CitationToken {
  type: 'text' | 'citation';
  value: string;
  index?: number;
}

export function isActiveRunStatus(status: string): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(status);
}

export function isTerminalRunStatus(status: string): boolean {
  return ['completed', 'failed', 'partial', 'cancelled'].includes(status);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function firstQueryValue(raw: string | string[] | undefined): string | null {
  if (Array.isArray(raw)) {
    return raw.find((item) => item.trim().length > 0) ?? null;
  }
  return raw && raw.trim().length > 0 ? raw : null;
}

/** Parses the `/chat/{id}?ask=...&attachments=...` handoff produced by the home composer. */
export function parseChatHandoff(input: {
  ask?: string | string[] | undefined;
  attachments?: string | string[] | undefined;
}): { question: string | null; attachmentIds: string[] } {
  const question = firstQueryValue(input.ask);
  const rawList = Array.isArray(input.attachments)
    ? input.attachments.join(',')
    : (input.attachments ?? '');
  const ids: string[] = [];
  for (const part of rawList.split(',')) {
    const id = part.trim().toLowerCase();
    if (!id || !UUID_PATTERN.test(id) || ids.includes(id)) {
      continue;
    }
    ids.push(id);
    if (ids.length >= CHAT_ATTACHMENT_MAX) {
      break;
    }
  }
  return { question: question?.trim() ?? null, attachmentIds: ids };
}

/** Splits a raw SSE frame (`event:` + `data:`) into structured data. */
export function parseSseFrame(frame: string): ParsedSseFrame | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of frame.split(/\r?\n/)) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim() || 'message';
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) {
    return null;
  }
  const rawData = dataLines.join('\n');
  if (rawData === '[DONE]') {
    return { event, data: null, done: true };
  }
  try {
    return { event, data: JSON.parse(rawData) as unknown, done: false };
  } catch {
    return { event, data: rawData, done: false };
  }
}

/** Consumes a chunk into complete SSE frames and the trailing partial buffer. */
export function consumeSseBuffer(
  buffer: string,
  chunk: string,
): { frames: ParsedSseFrame[]; rest: string } {
  const combined = buffer + chunk;
  const parts = combined.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? '';
  const frames: ParsedSseFrame[] = [];
  for (const part of parts) {
    if (!part.trim()) {
      continue;
    }
    const parsed = parseSseFrame(part);
    if (parsed) {
      frames.push(parsed);
    }
  }
  return { frames, rest };
}

/** Splits answer text into visual paragraphs separated by blank lines. */
export function splitAnswerParagraphs(answer: string): string[] {
  const normalized = answer.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [];
  }
  return normalized
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Tokenizes inline `[n]` markers only when the citation index exists. */
export function tokenizeCitations(paragraph: string, citationCount: number): CitationToken[] {
  const tokens: CitationToken[] = [];
  const pattern = /\[(\d{1,2})\]/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(paragraph)) !== null) {
    const index = Number(match[1]);
    if (index < 1 || index > citationCount) {
      continue;
    }
    if (match.index > cursor) {
      tokens.push({ type: 'text', value: paragraph.slice(cursor, match.index) });
    }
    tokens.push({ type: 'citation', value: match[0], index });
    cursor = match.index + match[0].length;
  }
  if (cursor < paragraph.length) {
    tokens.push({ type: 'text', value: paragraph.slice(cursor) });
  }
  return tokens.length > 0 ? tokens : [{ type: 'text', value: paragraph }];
}

export function formatCitationPercent(similarity: number): number {
  if (!Number.isFinite(similarity)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(similarity * 100)));
}

/** Formats the modal match percentage with one decimal, matching the prototype modal. */
export function formatCitationPercentPrecise(similarity: number): string {
  if (!Number.isFinite(similarity)) {
    return '0.0';
  }
  const percent = Math.max(0, Math.min(100, similarity * 100));
  return percent.toFixed(1);
}

/** Builds the real retrieval rationale shown while streaming / after a refresh. */
export function buildRetrievalSummary(input: { hitCount: number; selectedCount: number }): string {
  if (input.hitCount <= 0 || input.selectedCount <= 0) {
    return '';
  }
  return `检索到 ${input.hitCount} 条相关资料，按相关度排序后选取 ${input.selectedCount} 条用于回答。`;
}

export interface RetrievalScope {
  /** Distinct knowledge bases the cited chunks came from. */
  kbCount: number;
  /** Number of cited chunks. */
  chunkCount: number;
  /** Ready-to-render label, e.g. `2 个知识库 · 3 条资料`. */
  label: string;
}

/**
 * Scope badge for the answer header: which knowledge bases were actually used.
 * Renders nothing when the answer cites no chunk, so "无依据" stays silent.
 */
export function resolveRetrievalScope(
  citations: readonly Pick<ChatCitationItem, 'kb_id'>[],
): RetrievalScope | null {
  if (citations.length === 0) {
    return null;
  }
  const kbCount = new Set(citations.map((item) => item.kb_id).filter(Boolean)).size;
  const chunkCount = citations.length;
  const label = kbCount > 0 ? `${kbCount} 个知识库 · ${chunkCount} 条资料` : `${chunkCount} 条资料`;
  return { kbCount, chunkCount, label };
}

export function resolveChatRunThinking(
  run: Pick<ChatRunItem, 'thinking' | 'citations' | 'answer_type' | 'status'>,
): string | null {
  const explicit = run.thinking?.trim();
  if (explicit) {
    return explicit;
  }
  if (
    run.answer_type === 'rag' &&
    run.citations.length > 0 &&
    ['completed', 'partial', 'cancelled'].includes(run.status)
  ) {
    return `已选取 ${run.citations.length} 条相关资料用于回答。`;
  }
  return null;
}

export function resolveChatErrorText(errorCode: string | null): string {
  switch (errorCode) {
    case 'MODEL_NOT_CONFIGURED':
      return '尚未配置可用的对话模型，请先在模型服务中完成配置。';
    case 'MODEL_TIMEOUT':
      return '模型响应超时，请稍后重试。';
    case 'STREAM_TIMEOUT':
      return '模型长时间没有返回内容，已停止等待，请点击重新生成。';
    case 'STREAM_INTERRUPTED':
      return '回答传输中断，请点击重新生成。';
    case 'RETRIEVAL_FAILED':
      return '知识库检索失败，请稍后重试。';
    case 'MODEL_UNAVAILABLE':
    case 'PROVIDER_ERROR':
    case 'UPSTREAM_ERROR':
      return '模型服务暂时不可用，请稍后重试。';
    case 'MODEL_CREDENTIAL_UNAVAILABLE':
      return '模型服务凭据不可用，请在模型服务中重新填写 API Key。';
    case 'OUTPUT_COMPLIANCE_BLOCKED':
      return '回答未通过内容合规检查，已拦截。';
    default:
      return '回答生成失败，请稍后重试。';
  }
}

export function formatChatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** Only terminal runs with an answer can be regenerated. */
export function canRegenerateRun(run: Pick<ChatRunItem, 'status'>): boolean {
  return isTerminalRunStatus(run.status);
}

export interface RichInlineToken {
  type: 'text' | 'citation' | 'bold' | 'code' | 'link';
  value: string;
  index?: number;
  href?: string;
}

/** Renders prototype `fgMd` inline markdown: bold, inline code, links and in-range citations. */
export function tokenizeRichInline(paragraph: string, citationCount: number): RichInlineToken[] {
  const tokens: RichInlineToken[] = [];
  const pattern =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((?:https?:\/\/|\/)[^)\s]+\)|\[\d{1,2}\])/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(paragraph)) !== null) {
    const raw = match[0];
    const isLink = raw.startsWith('[') && raw.includes('](');
    const isCitation = raw.startsWith('[') && !isLink;
    if (isCitation) {
      const candidate = Number(raw.slice(1, -1));
      if (candidate < 1 || candidate > citationCount) {
        continue;
      }
    }
    if (match.index > cursor) {
      tokens.push({ type: 'text', value: paragraph.slice(cursor, match.index) });
    }
    if (raw.startsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('**')) {
      tokens.push({ type: 'bold', value: raw.slice(2, -2) });
    } else if (isLink) {
      const close = raw.indexOf('](');
      tokens.push({ type: 'link', value: raw.slice(1, close), href: raw.slice(close + 2, -1) });
    } else {
      tokens.push({ type: 'citation', value: raw, index: Number(raw.slice(1, -1)) });
    }
    cursor = match.index + raw.length;
  }
  if (cursor < paragraph.length) {
    tokens.push({ type: 'text', value: paragraph.slice(cursor) });
  }
  return tokens.length > 0 ? tokens : [{ type: 'text', value: paragraph }];
}

export type ThinkingState = 'thinking' | 'done' | 'interrupted';
export type ChatFeedbackRating = 'good' | 'bad';

/** Prototype fgThinkState: active → 正在思考；cancelled → 思考中断；其余 → 思考完成。 */
export function resolveThinkingState(
  run: Pick<ChatRunItem, 'status'> & { streaming?: boolean },
): ThinkingState {
  if (run.streaming || isActiveRunStatus(run.status)) {
    return 'thinking';
  }
  if (run.status === 'cancelled') {
    return 'interrupted';
  }
  return 'done';
}

export function thinkingStateLabel(state: ThinkingState): string {
  if (state === 'thinking') return '正在思考';
  if (state === 'interrupted') return '思考中断';
  return '思考完成';
}

/** Prototype fgThinkSec：进行中实时计时（可为 0），完成/中断至少 1 秒。 */
export function resolveThinkingSeconds(
  run: Pick<ChatRunItem, 'status' | 'created_at' | 'latency_ms'> & { streaming?: boolean },
  nowMs: number,
): number {
  const state = resolveThinkingState(run);
  if (state === 'thinking') {
    const started = new Date(run.created_at).getTime();
    if (!Number.isFinite(started)) return 0;
    return Math.max(0, Math.floor((nowMs - started) / 1000));
  }
  if (typeof run.latency_ms === 'number' && Number.isFinite(run.latency_ms)) {
    return Math.max(1, Math.floor(run.latency_ms / 1000));
  }
  const started = new Date(run.created_at).getTime();
  if (!Number.isFinite(started)) return 1;
  return Math.max(1, Math.floor((nowMs - started) / 1000));
}

/** Prototype fgRunDuration：延迟毫秒转为 `3.40s`。 */
export function formatRunDuration(latencyMs: number | null | undefined): string | null {
  if (typeof latencyMs !== 'number' || !Number.isFinite(latencyMs) || latencyMs < 0) return null;
  return `${(latencyMs / 1000).toFixed(2)}s`;
}

export interface QuoteChipItem {
  index: number;
  document_id: string;
  document_name: string;
  kb_id: string;
}

/** Prototype fgQuoteChips：按文档名去重，保留首次出现的引用序号。 */
export function resolveQuoteChips(citations: readonly ChatCitationItem[]): QuoteChipItem[] {
  const seen = new Set<string>();
  const chips: QuoteChipItem[] = [];
  citations.forEach((citation, idx) => {
    const name = (citation.document_name || '').trim() || '未命名文档';
    const key = name;
    if (seen.has(key)) return;
    seen.add(key);
    chips.push({
      index: idx + 1,
      document_id: citation.document_id,
      document_name: name,
      kb_id: citation.kb_id,
    });
  });
  return chips;
}

/** 反馈点击切换：再次点击同一评价取消（DELETE），否则保存/切换（POST）。 */
export function resolveFeedbackAction(
  current: ChatFeedbackRating | null,
  clicked: ChatFeedbackRating,
): { next: ChatFeedbackRating | null; action: 'create' | 'remove' } {
  if (current === clicked) {
    return { next: null, action: 'remove' };
  }
  return { next: clicked, action: 'create' };
}

/** Prototype 抽屉的综合排名：按相似度降序，并列时按原序号。 */
export function resolveCitationRank(citations: readonly ChatCitationItem[], index: number): number {
  const target = citations[index - 1];
  if (!target) return 1;
  return citations.filter((item) => item.similarity > target.similarity).length + 1;
}
