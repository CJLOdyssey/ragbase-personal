import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyRetrievalQuery,
  MAX_SUB_QUERIES,
  resolveRetrievalClassification,
} from '@/lib/retrieval/query_plan';

interface QueryPlanFixtureCase {
  id: string;
  source: 'ai_eval_v2' | 'regression';
  question: string;
  expected_type: 'single_hop' | 'compound' | 'out_of_scope';
  expected_sub_query_count?: number;
}

interface QueryPlanFixture {
  version: string;
  cases: QueryPlanFixtureCase[];
}

function loadFixture(): QueryPlanFixture {
  return JSON.parse(
    readFileSync(join(process.cwd(), 'tests/fixtures/ai_eval_v2_query_plan.json'), 'utf8'),
  ) as QueryPlanFixture;
}

describe('classifyRetrievalQuery 单跳/复合判定', () => {
  it('把含两个独立问句的跨文档题拆成子查询并保留原顺序', () => {
    const plan = classifyRetrievalQuery(
      '云杉办公平台企业版的审计日志保留期是多少天？运维预案规定数据库每日全量备份保留多少天？',
    );
    expect(plan.type).toBe('compound');
    expect(plan.reason).toBe('compound_split');
    expect(plan.subQueries).toEqual([
      '云杉办公平台企业版的审计日志保留期是多少天',
      '运维预案规定数据库每日全量备份保留多少天',
    ]);
  });

  it('清理连接词、分号和问号，多个问句按出现顺序拆分并封顶', () => {
    const plan = classifyRetrievalQuery(
      '另外，P1 故障的响应时限是多少？还有，P2 故障的响应时限是多少；P3 故障的响应时限是多少？',
    );
    expect(plan.type).toBe('compound');
    expect(plan.subQueries).toEqual([
      'P1 故障的响应时限是多少',
      'P2 故障的响应时限是多少',
      'P3 故障的响应时限是多少',
    ]);

    const five = classifyRetrievalQuery(
      '审计日志保留期是多少天？回收站保留期是多少天？企业版的成员席位上限是多少人？总存储空间是多少？历史版本保留个数是多少个？',
    );
    expect(five.type).toBe('compound');
    expect(five.subQueries).toHaveLength(MAX_SUB_QUERIES);
    expect(five.subQueries).toEqual([
      '审计日志保留期是多少天',
      '回收站保留期是多少天',
      '企业版的成员席位上限是多少人',
      '总存储空间是多少',
    ]);
  });

  it('单跳题不拆：引号内问号、和/分别/顿号枚举、分号列举与祈使句都保持整句', () => {
    const singleHopQuestions = [
      '手册中“成员反馈看不到文件怎么办？”一节给出的排查顺序是什么？',
      '《应急预案》里“数据库每日全量备份保留多少天？”这句的答案也适用于云杉办公平台吗？',
      '云杉办公平台专业版的单文件大小上限和总存储空间分别是多少？',
      '删除文件、清空回收站和恢复文件分别需要什么权限？',
      '套餐分为基础版；专业版和企业版，企业版的成员席位上限是多少？',
      '请说明企业版的审计日志保留期。',
      '企业版最多可创建多少个自定义角色，每个角色最多勾选多少项权限？',
    ];
    for (const question of singleHopQuestions) {
      const plan = classifyRetrievalQuery(question);
      expect(plan.type, question).toBe('single_hop');
      expect(plan.subQueries, question).toEqual([]);
    }
  });

  it('空串与非问句不产生子查询', () => {
    expect(classifyRetrievalQuery('   ')).toEqual({
      type: 'single_hop',
      subQueries: [],
      reason: 'empty',
    });
    expect(classifyRetrievalQuery('企业版配额说明。').type).toBe('single_hop');
  });
});

describe('分类标注夹具统计', () => {
  const fixture = loadFixture();
  const comparable = fixture.cases.filter((item) => item.expected_type !== 'out_of_scope');

  it('标注夹具覆盖 ai_eval_v2 全部 44 题', () => {
    const evalIds = fixture.cases
      .filter((item) => item.source === 'ai_eval_v2')
      .map((item) => item.id);
    expect(evalIds).toHaveLength(44);
  });

  it('预检索分类（单跳/复合）误判数为 0，子查询数与标注一致', () => {
    const misclassified: Array<{ id: string; expected: string; actual: string }> = [];
    for (const item of comparable) {
      const plan = classifyRetrievalQuery(item.question);
      if (plan.type !== item.expected_type) {
        misclassified.push({ id: item.id, expected: item.expected_type, actual: plan.type });
        continue;
      }
      if (item.expected_type === 'compound') {
        expect(plan.subQueries.length, item.id).toBe(item.expected_sub_query_count);
      } else {
        expect(plan.subQueries, item.id).toEqual([]);
      }
    }
    expect(misclassified).toEqual([]);
    expect(comparable.every((item) => item.expected_type !== 'out_of_scope')).toBe(true);
  });
});

describe('resolveRetrievalClassification 超范围判定', () => {
  it('有效范围为空或零命中归为 out_of_scope，否则沿用复杂度标签', () => {
    expect(
      resolveRetrievalClassification({ complexity: 'single_hop', hitCount: 0, scopeCount: 1 }),
    ).toBe('out_of_scope');
    expect(
      resolveRetrievalClassification({ complexity: 'compound', hitCount: 3, scopeCount: 0 }),
    ).toBe('out_of_scope');
    expect(
      resolveRetrievalClassification({ complexity: 'compound', hitCount: 2, scopeCount: 1 }),
    ).toBe('compound');
    expect(
      resolveRetrievalClassification({ complexity: 'single_hop', hitCount: 1, scopeCount: 1 }),
    ).toBe('single_hop');
  });
});
