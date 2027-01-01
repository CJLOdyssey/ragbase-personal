import { expect } from 'vitest';
import { Icon } from '@/components/icons';
import {
  ShowcaseGrid,
  ShowcaseSurface,
  Specimen,
  computed,
  element,
  forcePseudoStates,
  registerShowcase,
} from './showcase_harness';

function KnowledgeCard({
  name,
  description,
  testId,
  selected = false,
  error,
}: {
  name: string;
  description: string;
  testId: string;
  selected?: boolean;
  error?: string;
}) {
  return (
    <article
      className={`fg-kb-card${selected ? ' selected' : ''}`}
      role={selected ? 'checkbox' : 'link'}
      aria-checked={selected ? true : undefined}
      aria-label={selected ? `选择知识库 ${name}` : `打开知识库 ${name}`}
      tabIndex={0}
      data-testid={testId}
    >
      <div className="fg-kb-card-head">
        <span className="fg-kb-avatar">
          <Icon name="book-open" size={16} />
        </span>
        <span className="fg-kb-name" title={name}>
          {name}
        </span>
      </div>
      <div className="fg-kb-intro">{description}</div>
      {error ? (
        <div className="kb-field-error" role="status">
          {error}
        </div>
      ) : null}
      <div className="fg-kb-foot">
        <div className="fg-kb-foot-left">
          <span className="fg-mini-user">
            <Icon name="file-text" size={12} />
            <span>12 份资料</span>
          </span>
        </div>
        <div className="fg-kb-foot-right">
          <span className="fg-kb-time">
            <Icon name="clock" size={11} />2 小时前
          </span>
          <button
            type="button"
            className="fg-kb-more"
            aria-label={`更多操作：${name}`}
            title="更多操作"
          >
            <Icon name="more-horizontal" size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}

function CardShowcase() {
  return (
    <ShowcaseSurface>
      <ShowcaseGrid columns={3} gap={16}>
        <Specimen label="默认">
          <KnowledgeCard
            testId="card-default"
            name="数据仓库与数据挖掘"
            description="课程课件、实验指导与期末复习资料。"
          />
        </Specimen>
        <Specimen label="悬停 hover（隐藏时间）">
          <KnowledgeCard
            testId="card-hover"
            name="软件工程课程资料"
            description="需求文档、设计说明与答辩模板。"
          />
        </Specimen>
        <Specimen label="聚焦 focus-visible">
          <KnowledgeCard
            testId="card-focus"
            name="数据库原理复习"
            description="SQL 练习、事务与索引专题。"
          />
        </Specimen>
        <Specimen label="选中 selected（批量模式）">
          <KnowledgeCard
            testId="card-selected"
            name="机器学习基础"
            description="已加入批量操作选择。"
            selected
          />
        </Specimen>
        <Specimen label="缺失索引模型错误态">
          <KnowledgeCard
            testId="card-error"
            name="待配置知识库"
            description="尚未绑定索引模型，无法开始导入。"
            error="索引模型未配置，请编辑知识库选择已启用的索引模型"
          />
        </Specimen>
        <Specimen label="长文本（名称省略 + 介绍截断）">
          <KnowledgeCard
            testId="card-long"
            name="2024—2025 学年数据仓库与数据挖掘课程全量资料与实验案例汇编"
            description="包含数据仓库建模、ETL 流程、多维分析、数据挖掘算法、课程实验指导书、历年期末试题及参考答案，并补充了教师课堂演示脚本与数据集说明文档，用于混合检索与问答评测。"
          />
        </Specimen>
      </ShowcaseGrid>
    </ShowcaseSurface>
  );
}

async function assertCardStates() {
  const defaultCard = element('[data-testid="card-default"]');
  const baseBorder = computed('[data-testid="card-default"]', 'borderColor');
  const baseTimeDisplay = computed('[data-testid="card-hover"] .fg-kb-time', 'display');
  expect(computed('[data-testid="card-default"] .fg-kb-more', 'display')).toBe('grid');
  const selected = element('[data-testid="card-selected"]');
  expect(selected.getAttribute('aria-checked')).toBe('true');
  expect(computed('[data-testid="card-selected"]', 'borderColor')).not.toBe(baseBorder);
  expect(computed('[data-testid="card-error"] .kb-field-error', 'color')).not.toBe(
    computed('[data-testid="card-default"] .fg-kb-intro', 'color'),
  );
  const longName = element('[data-testid="card-long"] .fg-kb-name');
  expect(longName.scrollWidth).toBeGreaterThan(longName.clientWidth);
  expect(computed('[data-testid="card-long"] .fg-kb-intro', 'overflow')).toBe('hidden');

  await forcePseudoStates([
    { selector: '[data-testid="card-hover"]', states: ['hover'] },
    { selector: '[data-testid="card-focus"]', states: ['focus', 'focus-visible'] },
  ]);
  expect(computed('[data-testid="card-hover"]', 'borderColor')).not.toBe(baseBorder);
  expect(computed('[data-testid="card-hover"] .fg-kb-more', 'display')).toBe('grid');
  expect(computed('[data-testid="card-hover"] .fg-kb-time', 'display')).not.toBe(baseTimeDisplay);
  expect(computed('[data-testid="card-hover"] .fg-kb-time', 'display')).toBe('none');
  expect(computed('[data-testid="card-focus"]', 'outlineStyle')).toBe('solid');
  expect(computed('[data-testid="card-focus"]', 'outlineWidth')).toBe('2px');
  expect(defaultCard).toBeTruthy();
}

registerShowcase('card', CardShowcase, assertCardStates);
