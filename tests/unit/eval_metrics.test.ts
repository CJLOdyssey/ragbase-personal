import { describe, expect, it } from 'vitest';
import {
  aggregateRetrievalMetrics,
  computeQuestionRetrievalMetrics,
  groupRetrievalMetricsByCategory,
} from '../../scripts/eval_metrics';

describe('question retrieval metrics', () => {
  it('computes recall@1/3/5 and MRR for multi-document expectations', () => {
    const metrics = computeQuestionRetrievalMetrics(
      ['doc_a', 'doc_b'],
      ['doc_x', 'doc_a', 'doc_x', 'doc_b', 'doc_y'],
    );
    expect(metrics).toEqual({
      recall_at_1: 0,
      recall_at_3: 0.5,
      recall_at_5: 1,
      hit_at_1: false,
      hit_at_3: true,
      hit_at_5: true,
      reciprocal_rank: 0.5,
    });
  });

  it('uses the earliest rank when the same document is cited repeatedly', () => {
    const metrics = computeQuestionRetrievalMetrics(['doc_a'], ['doc_a', 'doc_a', 'doc_a']);
    expect(metrics.recall_at_1).toBe(1);
    expect(metrics.reciprocal_rank).toBe(1);
    expect(metrics.hit_at_1).toBe(true);
  });

  it('scores zero when expected documents are absent or expected list is empty', () => {
    const missing = computeQuestionRetrievalMetrics(['doc_a'], ['doc_x', 'doc_y']);
    expect(missing.recall_at_1).toBe(0);
    expect(missing.recall_at_5).toBe(0);
    expect(missing.hit_at_5).toBe(false);
    expect(missing.reciprocal_rank).toBe(0);

    const empty = computeQuestionRetrievalMetrics([], ['doc_x']);
    expect(empty).toEqual({
      recall_at_1: null,
      recall_at_3: null,
      recall_at_5: null,
      hit_at_1: null,
      hit_at_3: null,
      hit_at_5: null,
      reciprocal_rank: null,
    });
  });
});

describe('aggregate retrieval metrics', () => {
  it('averages answer cases and computes no-hit accuracy per category', () => {
    const candidateCases = [
      {
        category: 'table',
        expected_behavior: 'answer' as const,
        expected_docs: ['doc_a'],
        retrieved_document_names: ['doc_a', 'doc_x'],
        no_hit_correct: null,
      },
      {
        category: 'table',
        expected_behavior: 'answer' as const,
        expected_docs: ['doc_a', 'doc_b'],
        retrieved_document_names: ['doc_x', 'doc_a', 'doc_b'],
        no_hit_correct: null,
      },
      {
        category: 'no_hit',
        expected_behavior: 'refuse_no_hit' as const,
        expected_docs: [],
        retrieved_document_names: [],
        no_hit_correct: true,
      },
      {
        category: 'no_hit',
        expected_behavior: 'refuse_no_hit' as const,
        expected_docs: [],
        retrieved_document_names: ['doc_a'],
        no_hit_correct: false,
      },
    ];

    const aggregate = aggregateRetrievalMetrics(candidateCases);
    expect(aggregate).toEqual({
      answer_case_count: 2,
      no_hit_case_count: 2,
      recall_at_1: 0.5,
      recall_at_3: 1,
      recall_at_5: 1,
      mrr: 0.75,
      hit_at_1: 0.5,
      hit_at_3: 1,
      hit_at_5: 1,
      no_hit_accuracy: 0.5,
    });

    const byCategory = groupRetrievalMetricsByCategory(candidateCases);
    expect(byCategory.table?.recall_at_1).toBe(0.5);
    expect(byCategory.table?.mrr).toBe(0.75);
    expect(byCategory.no_hit?.no_hit_accuracy).toBe(0.5);
    expect(byCategory.no_hit?.recall_at_5).toBeNull();
  });
});
