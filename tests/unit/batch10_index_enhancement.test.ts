import { describe, expect, it } from 'vitest';
import {
  computeAnswerConfidence,
  countValidCitationMarkers,
  LOW_CONFIDENCE_NOTICE,
  parseStoredConfidence,
} from '@/lib/chat/confidence';
import { chunkWithImportParams } from '@/lib/ingestion/chunk_pipeline';
import { parseUploadForm } from '@/lib/ingestion/validation';
import {
  computeQualityScore,
  countDuplicateCandidates,
  dedupeRankedCandidates,
  isDuplicateChunkText,
  rankRetrievalCandidates,
  type RankableCandidate,
} from '@/lib/retrieval/scoring';
import { DEFAULT_IMPORT_PARAMS, normalizeImportParams } from '@/lib/shared/import_params';

describe('batch 10 T46 - retrieval dedupe and quality score', () => {
  it('drops duplicate chunk text from topK and keeps the higher-ranked original', () => {
    const base: RankableCandidate = {
      chunkId: 'c1',
      chunkIndex: 0,
      keywordScore: 0.9,
      vectorScore: 0.9,
      text: '退款申请提交后 3 个工作日内原路退回。',
    };
    const ranked = rankRetrievalCandidates(
      [
        base,
        {
          chunkId: 'c2',
          chunkIndex: 1,
          keywordScore: 0.8,
          vectorScore: 0.8,
          text: '  退款申请提交后3个工作日内原路退回。 ',
        },
        {
          chunkId: 'c3',
          chunkIndex: 2,
          keywordScore: 0.5,
          vectorScore: 0.5,
          text: '发票抬头需填写公司全称。',
        },
      ],
      { mode: 'hybrid', topK: 5, threshold: 0, keywordWeight: 0.35, vectorWeight: 0.65 },
    );
    expect(ranked.map((item) => item.candidate.chunkId)).toEqual(['c1', 'c3']);
    expect(countDuplicateCandidates([base, { ...base, chunkId: 'c2' }])).toBe(1);
  });

  it('keeps distinct text even when short and only folds near-identical long chunks', () => {
    expect(isDuplicateChunkText('年假 5 天', '年假 10 天')).toBe(false);
    const long =
      '客户在签收商品之日起七日内可无理由退货，退货商品需保持原包装完整且不影响二次销售，赠品需一并退回。';
    expect(isDuplicateChunkText(long, `${long}赠品需一并退回。`)).toBe(true);
    const ranked = dedupeRankedCandidates([
      {
        candidate: { chunkId: 'a', chunkIndex: 0, text: long },
        score: 0.9,
        keywordScore: 0,
        vectorScore: 0.9,
      },
      {
        candidate: { chunkId: 'b', chunkIndex: 1, text: long },
        score: 0.8,
        keywordScore: 0,
        vectorScore: 0.8,
      },
    ]);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.candidate.chunkId).toBe('a');
  });

  it('never lets an auto-index ranking boost admit a below-threshold source chunk', () => {
    const below = rankRetrievalCandidates(
      [
        {
          chunkId: 'below',
          chunkIndex: 0,
          keywordScore: 0.2,
          vectorScore: 0.4,
          rankingScore: 0.95,
        },
        { chunkId: 'ok', chunkIndex: 1, keywordScore: 0.6, vectorScore: 0.6 },
      ],
      { mode: 'vector', topK: 5, threshold: 0.5, keywordWeight: 0.35, vectorWeight: 0.65 },
    );
    expect(below.map((item) => item.candidate.chunkId)).toEqual(['ok']);
    const boosted = rankRetrievalCandidates(
      [
        { chunkId: 'a', chunkIndex: 0, keywordScore: 0.72, vectorScore: 0.72 },
        { chunkId: 'b', chunkIndex: 1, keywordScore: 0.7, vectorScore: 0.7, rankingScore: 0.95 },
      ],
      { mode: 'vector', topK: 5, threshold: 0.5, keywordWeight: 0.35, vectorWeight: 0.65 },
    );
    expect(boosted.map((item) => item.candidate.chunkId)).toEqual(['b', 'a']);
    expect(boosted[0]?.score).toBeCloseTo(0.7 + 0.08 * 0.95, 5);
  });

  it('computes a bounded quality score rising with similarity and structural metadata', () => {
    const low = computeQualityScore({ similarity: 0.4, text: '短文本' });
    const high = computeQualityScore({
      similarity: 0.9,
      keywordScore: 0.8,
      vectorScore: 0.9,
      metadata: { heading: '退款政策', page: 2 },
      text: '客户在签收商品之日起七日内可无理由退货，退货商品需保持原包装完整且不影响二次销售。',
    });
    expect(low).toBeGreaterThanOrEqual(0);
    expect(high).toBeLessThanOrEqual(1);
    expect(high).toBeGreaterThan(low + 0.3);
    expect(
      computeQualityScore({
        similarity: 0.9,
        metadata: { heading: 'x' },
        text: '充足的正文内容'.repeat(10),
      }),
    ).toBeGreaterThan(computeQualityScore({ similarity: 0.9, text: '短' }));
  });
});

describe('batch 10 T46 - answer confidence', () => {
  it('returns none for direct/no-hit answers without citations', () => {
    expect(
      computeAnswerConfidence({ answerType: 'direct', answer: '你好', citations: [] }),
    ).toEqual({ level: 'none', score: null, reason: 'not_applicable', notice: null });
    expect(
      computeAnswerConfidence({ answerType: 'rag', answer: '没有找到', citations: [] }).level,
    ).toBe('none');
  });

  it('grades strong evidence with a valid citation marker as high and weak evidence as low with notice', () => {
    const strong = computeAnswerConfidence({
      answerType: 'rag',
      answer: '退货期限为 7 日 [1]。',
      citations: [{ similarity: 0.92, quality_score: 0.9 }],
    });
    expect(strong.level).toBe('high');
    expect(strong.notice).toBeNull();

    const weak = computeAnswerConfidence({
      answerType: 'rag',
      answer: '大概是 7 日 [1]。',
      citations: [{ similarity: 0.42, quality_score: 0.4 }],
    });
    expect(weak.level).toBe('low');
    expect(weak.notice).toBe(LOW_CONFIDENCE_NOTICE);
    expect(weak.score ?? 1).toBeLessThan(0.6);
  });

  it('discounts answers that never cite a valid marker and validates persisted snapshots', () => {
    expect(countValidCitationMarkers('见 [1] 与 [3]', 2)).toBe(1);
    const uncited = computeAnswerConfidence({
      answerType: 'rag',
      answer: '退货期限为 7 日。',
      citations: [{ similarity: 0.92, quality_score: 0.9 }],
    });
    const cited = computeAnswerConfidence({
      answerType: 'rag',
      answer: '退货期限为 7 日 [1]。',
      citations: [{ similarity: 0.92, quality_score: 0.9 }],
    });
    expect(uncited.score ?? 1).toBeLessThan(cited.score ?? 0);
    expect(
      parseStoredConfidence({ level: 'low', score: 0.4, reason: 'weak_evidence', notice: 'x' }),
    ).not.toBeNull();
    expect(parseStoredConfidence({ level: 'bogus' })).toBeNull();
    expect(parseStoredConfidence(null)).toBeNull();
  });
});

describe('batch 10 T44/T46 - import defaults and chunk split rules', () => {
  const longText = [
    '第一段：会员积分可在下单时抵扣现金，抵扣比例为每 100 积分抵 1 元。'.repeat(2),
    '第二段：积分自获得之日起 12 个月内有效，逾期自动清零且不可恢复。'.repeat(2),
    '第三段：退货成功后对应积分将按原比例扣回，已抵扣订单不再补发。'.repeat(2),
  ].join('\n');

  it('defaults auto_indexes to on and normalizes sentence/heading split modes', () => {
    expect(DEFAULT_IMPORT_PARAMS.auto_indexes).toBe(true);
    expect(normalizeImportParams({}).auto_indexes).toBe(true);
    expect(
      normalizeImportParams({ chunk_setting_mode: 'custom', chunk_split_mode: 'sentence' })
        .chunk_split_mode,
    ).toBe('sentence');
    expect(
      normalizeImportParams({ chunk_setting_mode: 'custom', chunk_split_mode: 'heading' })
        .chunk_split_mode,
    ).toBe('heading');
  });

  it('splits on sentence boundaries while keeping block metadata and rewrites from form', () => {
    const params = normalizeImportParams({
      training_type: 'chunk',
      chunk_setting_mode: 'custom',
      chunk_size: 200,
      chunk_overlap: 0,
      chunk_trigger_type: 'forceChunk',
      chunk_split_mode: 'sentence',
    });
    const chunks = chunkWithImportParams(
      [{ text: longText, metadata: { page: 3, heading: '积分规则' } }],
      params,
    );
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.metadata.page).toBe(3);
      expect(chunk.metadata.heading).toBe('积分规则');
      expect(chunk.text.length).toBeLessThanOrEqual(200);
    }
    expect(chunks[0]?.text).toMatch(/。$/);

    const formConfig = { maxFilesPerImport: 5, defaultChunkSize: 1000, defaultChunkOverlap: 200 };
    const form = new FormData();
    form.set('files', new File(['hello world'], 'demo.txt', { type: 'text/plain' }));
    form.set('chunk_split_mode', 'sentence');
    const parsed = parseUploadForm(form, formConfig);
    expect(parsed.params.chunk_split_mode).toBe('sentence');
    const bad = new FormData();
    bad.set('files', new File(['hello world'], 'demo.txt', { type: 'text/plain' }));
    bad.set('chunk_split_mode', 'unknown_mode');
    expect(() => parseUploadForm(bad, formConfig)).toThrow(/请求参数校验失败/);
  });

  it('splits markdown heading sections and records heading metadata without losing source metadata', () => {
    const markdown = [
      '前言说明：本手册适用于所有注册会员账号。'.repeat(4),
      '# 积分获取',
      '消费每满 1 元累计 1 积分，评价晒单额外奖励 50 积分。'.repeat(4),
      '# 积分使用',
      '积分可在结算页抵扣现金，亦可在积分商城兑换优惠券。'.repeat(4),
    ].join('\n');
    const params = normalizeImportParams({
      training_type: 'chunk',
      chunk_setting_mode: 'custom',
      chunk_size: 200,
      chunk_overlap: 0,
      chunk_trigger_type: 'forceChunk',
      chunk_split_mode: 'heading',
    });
    const chunks = chunkWithImportParams([{ text: markdown, metadata: { page: 1 } }], params);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    const headings = chunks.map((chunk) => chunk.metadata.heading);
    expect(headings).toContain('积分获取');
    expect(headings).toContain('积分使用');
    for (const chunk of chunks) {
      expect(chunk.metadata.page).toBe(1);
    }
  });
});
