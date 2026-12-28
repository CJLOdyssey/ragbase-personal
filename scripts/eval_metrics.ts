/**
 * Retrieval metrics for the AI evaluation dataset.
 *
 * Recall@k and MRR operate on document names in ranked citation order:
 * - recall_at_k: fraction of expected documents that appear in the top-k citations,
 *   averaged over answer cases with non-empty expected_docs.
 * - mrr: mean reciprocal rank of the first expected document (0 when absent).
 * - hit_at_k: fraction of answer cases with at least one expected document in top-k.
 * - no_hit_accuracy: fraction of refuse_no_hit cases correctly refused.
 */

export const RECALL_K_VALUES = [1, 3, 5] as const;

export type ExpectedBehavior = 'answer' | 'refuse_no_hit';

export interface RetrievalMetricCase {
  category?: string;
  expected_behavior: ExpectedBehavior;
  expected_docs: readonly string[];
  retrieved_document_names: readonly string[];
  no_hit_correct?: boolean | null;
}

export interface QuestionRetrievalMetrics {
  recall_at_1: number | null;
  recall_at_3: number | null;
  recall_at_5: number | null;
  hit_at_1: boolean | null;
  hit_at_3: boolean | null;
  hit_at_5: boolean | null;
  reciprocal_rank: number | null;
}

export interface RetrievalAggregateMetrics {
  answer_case_count: number;
  no_hit_case_count: number;
  recall_at_1: number | null;
  recall_at_3: number | null;
  recall_at_5: number | null;
  mrr: number | null;
  hit_at_1: number | null;
  hit_at_3: number | null;
  hit_at_5: number | null;
  no_hit_accuracy: number | null;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function meanOrNull(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return round4(values.reduce((sum, value) => sum + value, 0) / values.length);
}

/**
 * Computes per-question retrieval metrics against expected document names.
 * Repeated citations of the same document use the earliest rank. Returns null
 * metrics when the question has no expected documents (for example no_hit cases).
 */
export function computeQuestionRetrievalMetrics(
  expectedDocs: readonly string[],
  rankedDocumentNames: readonly string[],
): QuestionRetrievalMetrics {
  const uniqueExpected = Array.from(new Set(expectedDocs.filter((name) => name.length > 0)));
  const firstRankByDoc = new Map<string, number>();
  rankedDocumentNames.forEach((name, index) => {
    if (name.length > 0 && !firstRankByDoc.has(name)) {
      firstRankByDoc.set(name, index + 1);
    }
  });

  if (uniqueExpected.length === 0) {
    return {
      recall_at_1: null,
      recall_at_3: null,
      recall_at_5: null,
      hit_at_1: null,
      hit_at_3: null,
      hit_at_5: null,
      reciprocal_rank: null,
    };
  }

  const hitsAt = (k: number): number =>
    uniqueExpected.filter((doc) => {
      const rank = firstRankByDoc.get(doc);
      return rank !== undefined && rank <= k;
    }).length;

  const ranks = uniqueExpected
    .map((doc) => firstRankByDoc.get(doc))
    .filter((rank): rank is number => rank !== undefined);
  const bestRank = ranks.length > 0 ? Math.min(...ranks) : null;

  const recallAt = (k: number): number => round4(hitsAt(k) / uniqueExpected.length);
  const hitAt = (k: number): boolean => hitsAt(k) > 0;

  return {
    recall_at_1: recallAt(1),
    recall_at_3: recallAt(3),
    recall_at_5: recallAt(5),
    hit_at_1: hitAt(1),
    hit_at_3: hitAt(3),
    hit_at_5: hitAt(5),
    reciprocal_rank: bestRank === null ? 0 : round4(1 / bestRank),
  };
}

/** Aggregates answer-case retrieval metrics and no-hit refusal accuracy. */
export function aggregateRetrievalMetrics(
  cases: readonly RetrievalMetricCase[],
): RetrievalAggregateMetrics {
  const answerCases = cases.filter(
    (item) => item.expected_behavior === 'answer' && item.expected_docs.length > 0,
  );
  const noHitCases = cases.filter((item) => item.expected_behavior === 'refuse_no_hit');
  const perCase = answerCases.map((item) =>
    computeQuestionRetrievalMetrics(item.expected_docs, item.retrieved_document_names),
  );

  return {
    answer_case_count: answerCases.length,
    no_hit_case_count: noHitCases.length,
    recall_at_1: meanOrNull(perCase.map((item) => item.recall_at_1 ?? 0)),
    recall_at_3: meanOrNull(perCase.map((item) => item.recall_at_3 ?? 0)),
    recall_at_5: meanOrNull(perCase.map((item) => item.recall_at_5 ?? 0)),
    mrr: meanOrNull(perCase.map((item) => item.reciprocal_rank ?? 0)),
    hit_at_1: meanOrNull(perCase.map((item) => (item.hit_at_1 ? 1 : 0))),
    hit_at_3: meanOrNull(perCase.map((item) => (item.hit_at_3 ? 1 : 0))),
    hit_at_5: meanOrNull(perCase.map((item) => (item.hit_at_5 ? 1 : 0))),
    no_hit_accuracy:
      noHitCases.length > 0
        ? round4(
            noHitCases.filter((item) => item.no_hit_correct === true).length / noHitCases.length,
          )
        : null,
  };
}

/** Groups aggregate retrieval metrics by case category. */
export function groupRetrievalMetricsByCategory(
  cases: readonly RetrievalMetricCase[],
): Record<string, RetrievalAggregateMetrics> {
  const groups = new Map<string, RetrievalMetricCase[]>();
  for (const item of cases) {
    const category = item.category ?? 'uncategorized';
    const bucket = groups.get(category);
    if (bucket) {
      bucket.push(item);
    } else {
      groups.set(category, [item]);
    }
  }
  const result: Record<string, RetrievalAggregateMetrics> = {};
  for (const [category, items] of groups) {
    result[category] = aggregateRetrievalMetrics(items);
  }
  return result;
}
