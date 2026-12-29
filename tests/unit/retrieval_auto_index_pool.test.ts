import { describe, expect, it } from 'vitest';
import { resolveAutoIndexAliases, type MergedCandidateRow } from '@/lib/retrieval/service';

function sourceRow(chunkIndex: number, vectorScore: number): MergedCandidateRow {
  const id = `src-${chunkIndex}`;
  return {
    chunkId: id,
    documentId: 'doc-1',
    kbId: 'kb-1',
    chunkIndex,
    tokenCount: 10,
    text: `source chunk ${chunkIndex}`,
    metadata: { chunkIndex },
    documentName: 'doc.txt',
    keywordScore: 0,
    vectorScore,
    matchedVia: 'chunk',
  };
}

function aliasRow(
  id: string,
  sourceChunk: number,
  vectorScore: number,
  kind: 'question' | 'summary' = 'question',
): MergedCandidateRow {
  return {
    chunkId: id,
    documentId: 'doc-1',
    kbId: 'kb-1',
    chunkIndex: 100000,
    tokenCount: 8,
    text: `alias ${id}`,
    metadata: {
      chunkIndex: 100000,
      auto_index_kind: kind,
      auto_index_source_chunk: sourceChunk,
    },
    documentName: 'doc.txt',
    keywordScore: 0,
    vectorScore,
    matchedVia: 'chunk',
  };
}

describe('batch 13 T47 - auto-index alias pool isolation', () => {
  it('resolves aliases only onto qualified source candidates without deleting or adding sources', () => {
    const merged = new Map<string, MergedCandidateRow>();
    const qualifiedBaseScores = new Map<string, number>();
    for (let index = 0; index < 29; index += 1) {
      const row = sourceRow(index, 0.6);
      merged.set(row.chunkId, row);
      qualifiedBaseScores.set(row.chunkId, 0.6);
    }
    const weak = sourceRow(29, 0.2);
    merged.set(weak.chunkId, weak);
    qualifiedBaseScores.delete(weak.chunkId);

    const aliases = new Map<string, MergedCandidateRow>();
    for (let index = 0; index < 40; index += 1) {
      const row = aliasRow(
        `alias-${index}`,
        index % 29,
        0.9,
        index % 2 === 0 ? 'question' : 'summary',
      );
      aliases.set(row.chunkId, row);
    }
    const weakAlias = aliasRow('alias-weak', 29, 0.99);
    aliases.set(weakAlias.chunkId, weakAlias);

    const applied = resolveAutoIndexAliases({
      merged,
      aliases,
      qualifiedBaseScores,
      scoreOptions: { mode: 'vector' },
      threshold: 0.35,
      applyRankingBoost: true,
    });

    expect(applied).toBe(40);
    expect(merged.size).toBe(30);
    expect([...merged.values()].every((row) => row.chunkIndex < 100000)).toBe(true);
    const boosted = merged.get('src-0')!;
    expect(boosted.rankingScore).toBeCloseTo(0.9, 5);
    expect(boosted.matchedVia).toBe('auto_index_summary');
    expect(merged.get('src-1')!.matchedVia).toBe('auto_index_question');
    expect(merged.get('src-29')!.rankingScore).toBeUndefined();
    expect(merged.get('src-29')!.matchedVia).toBe('chunk');
  });

  it('keeps rerank mode observation-only and ignores aliases below threshold', () => {
    const merged = new Map<string, MergedCandidateRow>();
    const source = sourceRow(0, 0.6);
    merged.set(source.chunkId, source);
    const qualifiedBaseScores = new Map([[source.chunkId, 0.6]]);
    const aliases = new Map<string, MergedCandidateRow>([
      ['alias-ok', aliasRow('alias-ok', 0, 0.8)],
      ['alias-low', aliasRow('alias-low', 0, 0.2, 'summary')],
    ]);

    const appliedRerank = resolveAutoIndexAliases({
      merged,
      aliases,
      qualifiedBaseScores,
      scoreOptions: { mode: 'vector' },
      threshold: 0.35,
      applyRankingBoost: false,
    });
    expect(appliedRerank).toBe(1);
    expect(merged.get('src-0')!.rankingScore).toBeUndefined();
    expect(merged.get('src-0')!.matchedVia).toBe('auto_index_question');

    const mergedLowOnly = new Map<string, MergedCandidateRow>([['src-0', sourceRow(0, 0.6)]]);
    const appliedLow = resolveAutoIndexAliases({
      merged: mergedLowOnly,
      aliases: new Map([['alias-low', aliasRow('alias-low', 0, 0.2, 'summary')]]),
      qualifiedBaseScores: new Map([['src-0', 0.6]]),
      scoreOptions: { mode: 'vector' },
      threshold: 0.35,
      applyRankingBoost: true,
    });
    expect(appliedLow).toBe(0);
    expect(mergedLowOnly.get('src-0')!.rankingScore).toBeUndefined();
    expect(mergedLowOnly.get('src-0')!.matchedVia).toBe('chunk');
  });
});
