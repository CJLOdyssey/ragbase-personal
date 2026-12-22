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

export interface RankableCandidate {
  chunkId: string;
  chunkIndex: number;
  keywordScore?: number;
  vectorScore?: number;
}

export interface RankedCandidate<T extends RankableCandidate> {
  candidate: T;
  keywordScore: number;
  vectorScore: number;
  score: number;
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
    const score =
      options.mode === 'keyword'
        ? keywordScore
        : options.mode === 'vector'
          ? vectorScore
          : fuseScores({ keywordScore, vectorScore, keywordWeight, vectorWeight });
    return { candidate, keywordScore, vectorScore, score };
  });

  const threshold = Number.isFinite(options.threshold) ? options.threshold : 0;
  return scored
    .filter((item) => item.score >= threshold)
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
    })
    .slice(0, Math.max(0, options.topK));
}
