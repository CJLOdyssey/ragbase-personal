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

function RecentItem({
  title,
  active = false,
  testId,
}: {
  title: string;
  active?: boolean;
  testId?: string;
}) {
  return (
    <a
      className={`recent-item${active ? ' active' : ''}`}
      href="#showcase-session"
      aria-current={active ? 'page' : undefined}
      tabIndex={0}
      data-testid={testId}
      onClick={(event) => event.preventDefault()}
    >
      <span className="recent-ico">
        <Icon name="message-dots" size={14} strokeWidth={2} />
      </span>
      <span className="recent-label">{title}</span>
    </a>
  );
}

function ListItemShowcase() {
  return (
    <ShowcaseSurface>
      <ShowcaseGrid columns={3} gap={16}>
        <Specimen label="默认">
          <RecentItem title="如何配置混合检索权重？" testId="recent-default" />
        </Specimen>
        <Specimen label="悬停 hover">
          <RecentItem title="检索测试失败的原因" testId="recent-hover" />
        </Specimen>
        <Specimen label="当前 active">
          <RecentItem title="知识库导入向导说明" active testId="recent-active" />
        </Specimen>
        <Specimen label="聚焦 focus-visible">
          <RecentItem title="上下文引用规则" testId="recent-focus" />
        </Specimen>
        <Specimen label="长标题（省略号）">
          <RecentItem
            title="关于 2024—2025 学年数据仓库与数据挖掘课程资料整理与混合检索参数调整的讨论记录"
            testId="recent-long"
          />
        </Specimen>
        <Specimen label="长标题 + 当前 active">
          <RecentItem
            title="关于 2024—2025 学年数据仓库与数据挖掘课程实验报告及期末复习提纲汇总与检索评测记录整理"
            active
            testId="recent-long-active"
          />
        </Specimen>
      </ShowcaseGrid>
    </ShowcaseSurface>
  );
}

async function assertListItemStates() {
  const baseBg = computed('[data-testid="recent-default"]', 'backgroundColor');
  const baseIconBg = computed('[data-testid="recent-default"] .recent-ico', 'backgroundColor');
  const activeBg = computed('[data-testid="recent-active"]', 'backgroundColor');
  expect(activeBg).not.toBe(baseBg);
  expect(element('[data-testid="recent-active"]').getAttribute('aria-current')).toBe('page');
  const longLabel = element('[data-testid="recent-long"] .recent-label');
  expect(longLabel.scrollWidth).toBeGreaterThan(longLabel.clientWidth);
  expect(computed('[data-testid="recent-long"] .recent-label', 'textOverflow')).toBe('ellipsis');
  const longActive = element('[data-testid="recent-long-active"]');
  expect(longActive.getAttribute('aria-current')).toBe('page');
  expect(computed('[data-testid="recent-long-active"]', 'backgroundColor')).toBe(activeBg);
  const longActiveLabel = element('[data-testid="recent-long-active"] .recent-label');
  expect(longActiveLabel.scrollWidth).toBeGreaterThan(longActiveLabel.clientWidth);

  await forcePseudoStates([
    { selector: '[data-testid="recent-hover"]', states: ['hover'] },
    { selector: '[data-testid="recent-focus"]', states: ['focus', 'focus-visible'] },
  ]);
  expect(computed('[data-testid="recent-hover"]', 'backgroundColor')).not.toBe(baseBg);
  expect(computed('[data-testid="recent-hover"] .recent-ico', 'backgroundColor')).not.toBe(
    baseIconBg,
  );
  expect(computed('[data-testid="recent-focus"]', 'outlineStyle')).toBe('solid');
  expect(computed('[data-testid="recent-focus"]', 'outlineWidth')).toBe('2px');
}

registerShowcase('list-item', ListItemShowcase, assertListItemStates);
