import { expect } from 'vitest';
import { DropdownMenu } from '@/components/ui/dropdown_menu';
import type { MenuEntry } from '@/components/ui/dropdown_menu';
import {
  ShowcaseGrid,
  ShowcaseSurface,
  Specimen,
  computed,
  element,
  forcePseudoStates,
  registerShowcase,
} from './showcase_harness';

const noop = () => undefined;

let disabledSelectCount = 0;

const defaultItems: readonly MenuEntry[] = [
  { id: 'profile', label: '个人资料', icon: 'settings' },
  { id: 'preferences', label: '偏好设置', icon: 'sliders-horizontal' },
  {
    id: 'usage',
    label: '用量统计（维护中）',
    icon: 'bar-chart',
    disabled: true,
    onSelect: () => {
      disabledSelectCount += 1;
    },
  },
  { id: 'export', label: '导出数据', icon: 'download' },
  { id: 'logout', label: '退出登录', icon: 'log-out', danger: true, dividerBefore: true },
];

const longItems: readonly MenuEntry[] = [
  { id: 'profile', label: '个人资料', icon: 'settings' },
  { id: 'export-all', label: '导出全部数据（含知识库）', icon: 'download' },
  { id: 'logout', label: '退出登录', icon: 'log-out', danger: true, dividerBefore: true },
];

function MenuScene({
  testId,
  label,
  items,
}: {
  testId: string;
  label: string;
  items: readonly MenuEntry[];
}) {
  return (
    <Specimen label={label}>
      <div style={{ position: 'relative', height: 280 }}>
        <div
          data-testid={testId}
          style={{ position: 'absolute', left: 24, bottom: 0, width: 224, height: 1 }}
        >
          <DropdownMenu open label={label} items={items} onClose={noop} onNavigate={noop} />
        </div>
      </div>
    </Specimen>
  );
}

function DropdownMenuShowcase() {
  return (
    <ShowcaseSurface>
      <ShowcaseGrid columns={2} gap={24}>
        <MenuScene
          testId="menu-default"
          label="默认 · 图标 / 禁用 / 分隔线 / 危险项"
          items={defaultItems}
        />
        <MenuScene testId="menu-long" label="长文案 · 聚焦 focus-visible" items={longItems} />
      </ShowcaseGrid>
    </ShowcaseSurface>
  );
}

async function assertDropdownMenuStates() {
  disabledSelectCount = 0;
  const disabledItem = element<HTMLButtonElement>('[data-testid="menu-default"] button:disabled');
  expect(disabledItem.disabled).toBe(true);
  expect(disabledItem.matches(':disabled')).toBe(true);
  expect(computed('[data-testid="menu-default"] button:disabled', 'cursor')).toBe('not-allowed');
  disabledItem.click();
  expect(disabledSelectCount).toBe(0);
  disabledItem.focus();
  expect(document.activeElement).not.toBe(disabledItem);

  const normalItemColor = computed('[data-testid="menu-default"] .menu-item', 'color');
  const dangerItemColor = computed('[data-testid="menu-default"] .menu-item.danger', 'color');
  expect(dangerItemColor).not.toBe(normalItemColor);
  expect(element('[data-testid="menu-default"] [role="separator"]')).toBeTruthy();

  const longLabel = element(
    '[data-testid="menu-long"] .context-menu > div:nth-child(2) .menu-item span',
  );
  expect(longLabel.scrollWidth).toBeLessThanOrEqual(longLabel.clientWidth);
  const hoverItemSelector =
    '[data-testid="menu-default"] .context-menu > div:nth-child(2) .menu-item';
  const focusItemSelector = '[data-testid="menu-long"] .context-menu > div:nth-child(1) .menu-item';
  const baseHoverBg = computed(hoverItemSelector, 'backgroundColor');
  const baseFocusOutline = computed(focusItemSelector, 'outlineStyle');
  expect(baseFocusOutline).toBe('none');

  await forcePseudoStates([
    { selector: hoverItemSelector, states: ['hover'] },
    { selector: focusItemSelector, states: ['focus', 'focus-visible'] },
  ]);
  expect(computed(hoverItemSelector, 'backgroundColor')).not.toBe(baseHoverBg);
  expect(computed(focusItemSelector, 'outlineStyle')).toBe('solid');
  expect(computed(focusItemSelector, 'outlineWidth')).toBe('2px');
}

registerShowcase('dropdown-menu', DropdownMenuShowcase, assertDropdownMenuStates);
