import type { SearchMode } from './validation';

export const MAX_KEYWORD_TERMS = 32;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

/**
 * Extracts deterministic keyword terms from a normalized query.
 *
 * Latin/digit words stay whole, while contiguous CJK runs become overlapping
 * bigrams (a single CJK character stays a unigram). This gives Chinese
 * substring matching without changing the `simple` PostgreSQL text-search
 * configuration used by the stored GIN index.
 */
export function extractKeywordTerms(query: string): string[] {
  const normalized = query.normalize('NFKC').toLowerCase();
  const terms: string[] = [];
  const seen = new Set<string>();
  const add = (term: string) => {
    if (term.length > 0 && !seen.has(term) && terms.length < MAX_KEYWORD_TERMS) {
      seen.add(term);
      terms.push(term);
    }
  };

  for (const match of normalized.matchAll(/[a-z0-9]+/g)) {
    add(match[0]);
  }
  for (const match of normalized.matchAll(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g)) {
    const run = Array.from(match[0]);
    if (run.length === 1) {
      add(run[0] as string);
      continue;
    }
    for (let index = 0; index < run.length - 1; index += 1) {
      add(`${run[index]}${run[index + 1]}`);
    }
  }
  return terms;
}

/** Computes the fraction of distinct query terms that occur in the chunk text. */
export function keywordCoverage(text: string, terms: readonly string[]): number {
  if (terms.length === 0) {
    return 0;
  }
  const normalizedText = text.normalize('NFKC').toLowerCase();
  let matched = 0;
  for (const term of new Set(terms)) {
    if (term.length > 0 && normalizedText.includes(term)) {
      matched += 1;
    }
  }
  return matched / new Set(terms).size;
}

/**
 * Fuses normalized keyword and vector scores with relative configured weights.
 *
 * Weights are normalized by their sum so a configuration such as 0.35/0.65 or
 * 1/2 yields a final score in [0, 1]. If both weights are zero, the arithmetic
 * mean is used as a deterministic fallback.
 */
export function fuseScores(input: {
  keywordScore: number;
  vectorScore: number;
  keywordWeight: number;
  vectorWeight: number;
}): number {
  const keyword = clamp01(input.keywordScore);
  const vector = clamp01(input.vectorScore);
  const keywordWeight =
    Number.isFinite(input.keywordWeight) && input.keywordWeight > 0 ? input.keywordWeight : 0;
  const vectorWeight =
    Number.isFinite(input.vectorWeight) && input.vectorWeight > 0 ? input.vectorWeight : 0;
  const total = keywordWeight + vectorWeight;
  if (total <= 0) {
    return (keyword + vector) / 2;
  }
  return (keywordWeight * keyword + vectorWeight * vector) / total;
}

/** 索引增强命中的排序增益权重：最高 +0.08，不改变阈值准入。 */
export const ALIAS_RANKING_BOOST_WEIGHT = 0.08;

/** 通过阈值后的最终展示分：基础分 + 索引增强增益，封顶 1。 */
export function applyRankingBoost(baseScore: number, rankingScore?: number): number {
  return clamp01(baseScore + ALIAS_RANKING_BOOST_WEIGHT * clamp01(rankingScore ?? 0));
}

export interface RankableCandidate {
  chunkId: string;
  chunkIndex: number;
  keywordScore?: number;
  vectorScore?: number;
  /**
   * 排序增强分（如索引增强命中的潜在问题/摘要强度）：只影响通过阈值后的排序与展示分，
   * 不参与阈值准入，避免生成索引把原本低于阈值的源分块拉进命中集。
   */
  rankingScore?: number;
  /** 候选正文；提供后参与去重（完全相同或高包含度的重复分块不重复占 topK）。 */
  text?: string;
}

export interface CandidateScoreOptions {
  mode: SearchMode;
  keywordWeight?: number;
  vectorWeight?: number;
}

/** 按检索模式计算候选的基础相关度分（阈值准入只看该分）。 */
export function scoreCandidateBase(
  candidate: Pick<RankableCandidate, 'keywordScore' | 'vectorScore'>,
  options: CandidateScoreOptions,
): number {
  const keywordScore = clamp01(candidate.keywordScore ?? 0);
  const vectorScore = clamp01(candidate.vectorScore ?? 0);
  return options.mode === 'keyword'
    ? keywordScore
    : options.mode === 'vector'
      ? vectorScore
      : fuseScores({
          keywordScore,
          vectorScore,
          keywordWeight: options.keywordWeight ?? 0.35,
          vectorWeight: options.vectorWeight ?? 0.65,
        });
}

export interface RankedCandidate<T extends RankableCandidate> {
  candidate: T;
  keywordScore: number;
  vectorScore: number;
  score: number;
}

/** 去重比较用的归一化：全半角统一、去空白与常见标点。 */
export function normalizeForDedup(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。；：、！？!?,.;:'"“”‘’()（）\[\]【】<>《》\-_/|]/g, '');
}

function charShingles(value: string): Set<string> {
  const chars = Array.from(value);
  if (chars.length <= 3) {
    return new Set([value]);
  }
  const shingles = new Set<string>();
  for (let index = 0; index + 3 <= chars.length; index += 2) {
    shingles.add(chars.slice(index, index + 3).join(''));
  }
  return shingles;
}

/**
 * 判定两段分块正文是否重复。
 *
 * 先比归一化后的整串与高长度包含（重复导入/重复段落常是整段复制），再比字符
 * 3-gram 的包含度 ≥ 0.9（近似重复的改写/拼接）。过短文本不按近似判定，避免误杀。
 */
export function isDuplicateChunkText(left: string, right: string): boolean {
  const a = normalizeForDedup(left);
  const b = normalizeForDedup(right);
  if (!a || !b) {
    return false;
  }
  if (a === b) {
    return true;
  }
  if (a.length >= 20 && b.length >= 20 && (a.includes(b) || b.includes(a))) {
    return true;
  }
  const leftShingles = charShingles(a);
  const rightShingles = charShingles(b);
  if (leftShingles.size < 6 || rightShingles.size < 6) {
    return false;
  }
  let shared = 0;
  for (const shingle of leftShingles) {
    if (rightShingles.has(shingle)) {
      shared += 1;
    }
  }
  return shared / Math.min(leftShingles.size, rightShingles.size) >= 0.9;
}

/** 去掉与更高排序候选重复的条目，保留原顺序与原始对象。 */
export function dedupeRankedCandidates<T extends RankableCandidate>(
  ranked: readonly RankedCandidate<T>[],
): RankedCandidate<T>[] {
  const accepted: string[] = [];
  const result: RankedCandidate<T>[] = [];
  for (const item of ranked) {
    const text = item.candidate.text;
    if (typeof text === 'string' && text.trim().length > 0) {
      if (accepted.some((existing) => isDuplicateChunkText(existing, text))) {
        continue;
      }
      accepted.push(text);
    }
    result.push(item);
  }
  return result;
}

/** 统计候选池中会被去重折叠掉的重复条目数（用于观测）。 */
export function countDuplicateCandidates<T extends RankableCandidate>(
  candidates: readonly T[],
): number {
  const accepted: string[] = [];
  let duplicates = 0;
  for (const candidate of candidates) {
    const text = candidate.text;
    if (typeof text !== 'string' || text.trim().length === 0) {
      continue;
    }
    if (accepted.some((existing) => isDuplicateChunkText(existing, text))) {
      duplicates += 1;
      continue;
    }
    accepted.push(text);
  }
  return duplicates;
}

/**
 * 检索结果质量分（0–1，越大越可信）。
 *
 * 由三部分组成：相关度分（0.80，同 ranking score/重排分）、来源结构完整度
 * （0.12：正文是否充分 + 是否带标题/页码/表格表头等定位元数据）与双路一致性
 * （0.08：关键词/向量两路都有命中且分数较高时更高）。仅作结果排序质量观测与
 * 置信度输入，不改变既有阈值判定口径。
 */
export function computeQualityScore(input: {
  similarity: number;
  keywordScore?: number;
  vectorScore?: number;
  metadata?: Record<string, unknown>;
  text?: string;
}): number {
  const relevance = clamp01(input.similarity);
  const trimmed = (input.text ?? '').trim();
  const lengthPart = trimmed.length >= 60 ? 1 : trimmed.length >= 20 ? 0.5 : 0;
  const metadata = input.metadata ?? {};
  const hasStructure = ['heading', 'page', 'slide', 'sheet', 'table_header', 'region'].some(
    (key) => metadata[key] !== undefined && metadata[key] !== null && metadata[key] !== '',
  );
  const completeness = 0.5 * lengthPart + 0.5 * (hasStructure ? 1 : 0);
  const keyword = clamp01(input.keywordScore ?? 0);
  const vector = clamp01(input.vectorScore ?? 0);
  const agreement =
    input.keywordScore === undefined && input.vectorScore === undefined
      ? 0.5
      : 0.5 + 0.5 * Math.max(keyword, vector);
  return (
    Math.round((0.8 * relevance + 0.12 * completeness + 0.08 * agreement) * 1_000_000) / 1_000_000
  );
}

/**
 * Applies mode scoring, inclusive threshold filtering, deterministic ordering
 * and TopK truncation without mutating the input collection.
 */
export function rankRetrievalCandidates<T extends RankableCandidate>(
  candidates: readonly T[],
  options: {
    mode: SearchMode;
    topK: number;
    threshold: number;
    keywordWeight?: number;
    vectorWeight?: number;
  },
): RankedCandidate<T>[] {
  const keywordWeight = options.keywordWeight ?? 0.35;
  const vectorWeight = options.vectorWeight ?? 0.65;
  const scored = candidates.map((candidate) => {
    const keywordScore = clamp01(candidate.keywordScore ?? 0);
    const vectorScore = clamp01(candidate.vectorScore ?? 0);
    const baseScore = scoreCandidateBase(candidate, {
      mode: options.mode,
      keywordWeight,
      vectorWeight,
    });
    // 索引增强只做小幅加权增益，基础相关度仍占主导，避免生成摘要/问题压过直接命中。
    const score = applyRankingBoost(baseScore, candidate.rankingScore);
    return { candidate, keywordScore, vectorScore, baseScore, score };
  });

  const threshold = Number.isFinite(options.threshold) ? options.threshold : 0;
  const ranked = scored
    .filter((item) => item.baseScore >= threshold)
    .sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score;
      }
      if (right.keywordScore !== left.keywordScore) {
        return right.keywordScore - left.keywordScore;
      }
      if (right.vectorScore !== left.vectorScore) {
        return right.vectorScore - left.vectorScore;
      }
      if (left.candidate.chunkIndex !== right.candidate.chunkIndex) {
        return left.candidate.chunkIndex - right.candidate.chunkIndex;
      }
      return left.candidate.chunkId.localeCompare(right.candidate.chunkId);
    });
  return dedupeRankedCandidates(ranked).slice(0, Math.max(0, options.topK));
}
