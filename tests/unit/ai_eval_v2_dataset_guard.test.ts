import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

interface EvalPoint {
  label: string;
  includesAny: string[];
}

interface EvalCase {
  id: string;
  category: string;
  question: string;
  expected_behavior: 'answer' | 'refuse_no_hit';
  expected_docs: string[];
  points: EvalPoint[];
  mustNotInclude?: string[];
}

interface EvalDocument {
  id: string;
  name: string;
  format: string;
  content: string;
}

interface EvalDataset {
  version: string;
  generated_by: string;
  generated_at: string;
  documents: EvalDocument[];
  cases: EvalCase[];
}

function loadDataset(): EvalDataset {
  return JSON.parse(
    readFileSync(join(process.cwd(), 'tests/fixtures/ai_eval_v2.json'), 'utf8'),
  ) as EvalDataset;
}

describe('ai_eval_v2 dataset guard', () => {
  const dataset = loadDataset();

  it('contains at least three long-form documents with hierarchy headings and tables', () => {
    expect(dataset.version).toBe('v2');
    expect(dataset.documents.length).toBeGreaterThanOrEqual(3);
    for (const doc of dataset.documents) {
      const cjkChars = (doc.content.match(/[\u4e00-\u9fff]/g) ?? []).length;
      expect(cjkChars, `${doc.name} CJK chars`).toBeGreaterThanOrEqual(5000);
      expect(
        doc.content.replace(/\s/g, '').length,
        `${doc.name} non-whitespace chars`,
      ).toBeGreaterThanOrEqual(5000);
      expect(doc.content, `${doc.name} h1`).toMatch(/^# .+/m);
      expect(doc.content, `${doc.name} h2`).toMatch(/^## .+/m);
      expect(doc.content, `${doc.name} h3`).toMatch(/^### .+/m);
      expect(doc.content, `${doc.name} markdown table`).toMatch(/\|\s*---\s*\|/);
    }
  });

  it('covers table, hierarchy, cross-document and no-hit categories', () => {
    const categories = new Set(dataset.cases.map((item) => item.category));
    expect(categories.has('table')).toBe(true);
    expect(categories.has('hierarchy')).toBe(true);
    expect(categories.has('cross_doc')).toBe(true);
    expect(categories.has('no_hit')).toBe(true);
    expect(dataset.cases.length).toBeGreaterThanOrEqual(30);
    expect(dataset.cases.length).toBeLessThanOrEqual(50);
  });

  it('assigns at least ten answer questions to every document', () => {
    for (const doc of dataset.documents) {
      const count = dataset.cases.filter(
        (item) => item.expected_behavior === 'answer' && item.expected_docs.includes(doc.name),
      ).length;
      expect(count, `${doc.name} question count`).toBeGreaterThanOrEqual(10);
    }
  });

  it('keeps cross-document cases tied to multiple docs and no-hit cases empty', () => {
    const docNames = new Set(dataset.documents.map((doc) => doc.name));
    const ids = new Set<string>();
    for (const item of dataset.cases) {
      expect(ids.has(item.id), `duplicate id ${item.id}`).toBe(false);
      ids.add(item.id);
      for (const docName of item.expected_docs) {
        expect(docNames.has(docName), `${item.id} unknown doc ${docName}`).toBe(true);
      }
      if (item.expected_behavior === 'refuse_no_hit') {
        expect(item.category).toBe('no_hit');
        expect(item.expected_docs).toEqual([]);
        expect(item.points).toEqual([]);
      } else {
        expect(item.expected_docs.length).toBeGreaterThan(0);
        expect(item.points.length).toBeGreaterThan(0);
        for (const point of item.points) {
          expect(point.includesAny.length).toBeGreaterThan(0);
        }
      }
      if (item.category === 'cross_doc') {
        expect(item.expected_docs.length).toBeGreaterThanOrEqual(2);
      }
    }
    expect(
      dataset.cases.filter((item) => item.category === 'no_hit').length,
    ).toBeGreaterThanOrEqual(3);
  });
});
