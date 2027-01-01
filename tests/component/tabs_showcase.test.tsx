import { expect } from 'vitest';
import { Tabs } from '@/components/ui/tabs';
import {
  ShowcaseSurface,
  Specimen,
  computed,
  element,
  forcePseudoStates,
  registerShowcase,
} from './showcase_harness';

const noop = () => undefined;

function TabsShowcase() {
  return (
    <ShowcaseSurface>
      <Specimen label="默认 · 激活 tab 与悬停 tab">
        <div data-testid="tabs-main">
          <Tabs
            ariaLabel="知识库详情示例"
            activeId="overview"
            onChange={noop}
            tabs={[
              { id: 'overview', label: '概览' },
              { id: 'docs', label: '资料' },
              { id: 'chunks', label: '分块' },
              { id: 'settings', label: '设置' },
            ]}
          />
        </div>
      </Specimen>
      <Specimen label="聚焦 focus-visible">
        <div data-testid="tabs-focus">
          <Tabs
            ariaLabel="聚焦态示例"
            activeId="chunks"
            onChange={noop}
            tabs={[
              { id: 'docs', label: '资料' },
              { id: 'chunks', label: '分块' },
              { id: 'settings', label: '设置' },
            ]}
          />
        </div>
      </Specimen>
      <Specimen label="长标签 · 5 个同级页签">
        <div data-testid="tabs-long">
          <Tabs
            ariaLabel="长标签示例"
            activeId="search-test"
            onChange={noop}
            tabs={[
              { id: 'overview', label: '知识库概览' },
              { id: 'files', label: '资料与文件' },
              { id: 'chunks', label: '分块与索引' },
              { id: 'search-test', label: '检索测试记录' },
              { id: 'training', label: '训练参数配置' },
            ]}
          />
        </div>
      </Specimen>
    </ShowcaseSurface>
  );
}

async function assertTabsStates() {
  const activeTab = element('[data-testid="tabs-main"] [role="tab"][aria-selected="true"]');
  expect(activeTab.textContent).toBe('概览');
  expect(
    computed('[data-testid="tabs-main"] [role="tab"][aria-selected="true"]', 'fontWeight'),
  ).toBe('600');
  const idleTabColor = computed('[data-testid="tabs-main"] [role="tab"]:nth-child(2)', 'color');
  const activeColor = computed(
    '[data-testid="tabs-main"] [role="tab"][aria-selected="true"]',
    'color',
  );
  expect(idleTabColor).not.toBe(activeColor);
  const longTabs = element('[data-testid="tabs-long"]');
  expect(longTabs.querySelectorAll('[role="tab"]').length).toBe(5);
  expect(longTabs.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
    '检索测试记录',
  );

  await forcePseudoStates([
    { selector: '[data-testid="tabs-main"] [role="tab"]:nth-child(2)', states: ['hover'] },
    {
      selector: '[data-testid="tabs-focus"] [role="tab"][aria-selected="true"]',
      states: ['focus', 'focus-visible'],
    },
  ]);
  expect(computed('[data-testid="tabs-main"] [role="tab"]:nth-child(2)', 'color')).not.toBe(
    idleTabColor,
  );
  expect(
    computed('[data-testid="tabs-focus"] [role="tab"][aria-selected="true"]', 'outlineStyle'),
  ).toBe('solid');
  expect(
    computed('[data-testid="tabs-focus"] [role="tab"][aria-selected="true"]', 'outlineWidth'),
  ).toBe('2px');
}

registerShowcase('tabs', TabsShowcase, assertTabsStates);
