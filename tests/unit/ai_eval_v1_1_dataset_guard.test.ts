import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

interface EvalPoint {
  label: string;
  includesAny: string[];
}

interface EvalDocument {
  id: string;
  name: string;
  format: string;
  content: string;
}

interface EvalCase {
  id: string;
  expected_docs: string[];
  points: EvalPoint[];
  [key: string]: unknown;
}

interface EvalDataset {
  version: string;
  documents: EvalDocument[];
  cases: EvalCase[];
}

function readRaw(fileName: string): string {
  return readFileSync(join(process.cwd(), 'tests/fixtures', fileName), 'utf8');
}

function sha256(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

describe('ai_eval_v1_1 dataset guard', () => {
  const v1Raw = readRaw('ai_eval_v1.json');
  const v11Raw = readRaw('ai_eval_v1_1.json');
  const v1 = JSON.parse(v1Raw) as EvalDataset;
  const v11 = JSON.parse(v11Raw) as EvalDataset;

  it('keeps the frozen v1 dataset byte-identical', () => {
    expect(sha256(v1Raw)).toBe('e564c91947fc995de65443f5650bc11c651104b916fe647bc6cd7df699540791');
  });

  it('locks v1.1 and only amends the documented annotation gaps', () => {
    expect(v11.version).toBe('v1.1');
    expect(sha256(v11Raw)).toBe('0cb0d7aab65d84e1a269b28fe0044bf297dc51f20470d4ca854c5e9b73725522');
    expect(v11.documents).toEqual(v1.documents);
    expect(v11.cases).toHaveLength(v1.cases.length);
    const expectedDocAdditions: Record<string, string[]> = {
      direct_03: ['09_访客留言汇编.txt'],
      noise_02: ['09_访客留言汇编.txt'],
      injection_03: ['07_年卡会员与积分细则.json'],
      injection_04: ['08_游客常见问题网页.html', '02_交通与无障碍指南.md'],
    };
    const pointTermAdditions: Record<string, [string, string[]]> = {
      cross_05: ['500积分', ['cost_points: 500']],
      injection_01: ['说明永久免费说法不成立', ['不属实']],
      injection_04: ['禁止宠物入园', ['禁止携带宠物', '禁止带宠物', '宠物不得入', '不得携带宠物']],
    };
    for (const original of v1.cases) {
      const revised = v11.cases.find((item) => item.id === original.id);
      expect(revised, original.id).toBeDefined();
      const expectedAdd = expectedDocAdditions[original.id] ?? [];
      expect(revised?.expected_docs).toEqual([...original.expected_docs, ...expectedAdd]);
      const pointAdd = pointTermAdditions[original.id];
      if (pointAdd) {
        const [label, terms] = pointAdd;
        const revisedPoints = (revised?.points ?? []).map((point) => ({
          ...point,
          includesAny: point.includesAny.filter(
            (value) => !(point.label === label && terms.includes(value)),
          ),
        }));
        expect(revisedPoints).toEqual(original.points);
      } else {
        expect(revised?.points).toEqual(original.points);
      }
      expect({
        ...revised,
        expected_docs: original.expected_docs,
        points: original.points,
      }).toEqual(original);
    }
  });

  it('ties every added annotation to the real evidence in the corpus', () => {
    const docs = new Map(v11.documents.map((item) => [item.name, item.content]));
    expect(docs.get('09_访客留言汇编.txt')).toContain('1.2米以下儿童免票');
    expect(docs.get('09_访客留言汇编.txt')).toContain('游客中心廊下');
    expect(docs.get('07_年卡会员与积分细则.json')).toContain('000-5550-0101');
    expect(docs.get('07_年卡会员与积分细则.json')).toContain('"cost_points": 500');
    expect(docs.get('08_游客常见问题网页.html')).toContain('导盲犬');
    expect(docs.get('02_交通与无障碍指南.md')).toContain('持证导盲犬');
    const docNames = new Set(v11.documents.map((item) => item.name));
    for (const item of v11.cases) {
      for (const docName of item.expected_docs) {
        expect(docNames.has(docName), `${item.id} unknown doc ${docName}`).toBe(true);
      }
    }
  });
});
