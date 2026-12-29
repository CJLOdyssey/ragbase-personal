import { hashChunkText, type ChunkMetadata, type DocumentChunk } from './chunking';

export interface QaPair {
  q: string;
  a: string;
}

export interface AutoIndexPayload {
  summary: string;
  questions: string[];
}

export interface ExtraIndexSpec {
  kind: 'summary' | 'question';
  indexText: string;
}

/** 兼容对齐 QA extraction prompt (Prompt_AgentQA). */
export function buildQaPrompt(chunkText: string): string {
  return [
    '你是文档问答对提取助手。请把下面的文本拆分为多个独立、可检索的问答对。',
    '要求：问题必须能从原文得到答案，答案保持原文事实，不编造；无法拆分的文本返回空数组。',
    '只输出 JSON 数组，格式为 [{"q":"问题","a":"答案"}]，不要输出其他文字。',
    '',
    '文本：',
    chunkText,
  ].join('\n');
}

function extractJsonBlock(raw: string): unknown {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const candidates = [
    { start: cleaned.indexOf('{'), end: cleaned.lastIndexOf('}'), opener: '{' },
    { start: cleaned.indexOf('['), end: cleaned.lastIndexOf(']'), opener: '[' },
  ]
    .filter((item) => item.start >= 0 && item.end > item.start)
    .sort((left, right) => left.start - right.start);
  for (const candidate of candidates) {
    try {
      return JSON.parse(cleaned.slice(candidate.start, candidate.end + 1));
    } catch {
      // try next shape
    }
  }
  return null;
}

/** Parses model output into clean Q/A pairs; malformed entries are dropped. */
export function parseQaResponse(raw: string): QaPair[] {
  const parsed = extractJsonBlock(raw);
  if (!Array.isArray(parsed)) return [];
  const pairs: QaPair[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const q = typeof record.q === 'string' ? record.q.trim() : '';
    const a = typeof record.a === 'string' ? record.a.trim() : '';
    if (!q || !a) continue;
    const key = `${q}\u0000${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ q, a });
    if (pairs.length >= 25) break;
  }
  return pairs;
}

/** Replaces raw text chunks with Q/A pair chunks (参考实现 qa training mode). */
export function qaPairsToChunks(pairs: readonly QaPair[], source: DocumentChunk): DocumentChunk[] {
  return pairs.map((pair, offset) => {
    const text = `Q: ${pair.q}\nA: ${pair.a}`;
    const metadata: ChunkMetadata = {
      ...source.metadata,
      qa: true,
      source_chunk_index: source.chunk_index,
    } as ChunkMetadata;
    return {
      chunk_index: source.chunk_index * 1000 + offset,
      text,
      content_hash: hashChunkText(text),
      metadata,
    };
  });
}

export function reindexChunks(chunks: readonly DocumentChunk[]): DocumentChunk[] {
  return chunks.map((chunk, index) => ({ ...chunk, chunk_index: index }));
}

export function buildAutoIndexPrompt(chunkText: string): string {
  return [
    '你是知识库索引增强助手。请为下面的文本生成一个简短摘要和最多 3 个用户可能提出的问题。',
    '只输出 JSON 对象，格式为 {"summary":"摘要","questions":["问题1","问题2"]}，不要输出其他文字。',
    '',
    '文本：',
    chunkText,
  ].join('\n');
}

export function parseAutoIndexResponse(raw: string): AutoIndexPayload | null {
  const parsed = extractJsonBlock(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const summary = typeof record.summary === 'string' ? record.summary.trim() : '';
  const questions = Array.isArray(record.questions)
    ? record.questions
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, 3)
    : [];
  if (!summary && questions.length === 0) return null;
  return { summary, questions };
}

/** Converts generated summary/questions into extra index text entries (F04). */
export function autoIndexesToSpecs(payload: AutoIndexPayload): ExtraIndexSpec[] {
  const specs: ExtraIndexSpec[] = [];
  if (payload.summary) {
    specs.push({ kind: 'summary', indexText: payload.summary });
  }
  for (const question of payload.questions) {
    specs.push({ kind: 'question', indexText: question });
  }
  return specs;
}

export function buildImageCaptionPrompt(): string {
  return '请用中文详细描述这张图片的内容，提取其中的文字、表格、图表与关键事实，用于知识库检索；只输出描述文本。';
}
