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

function IconButtonShowcase() {
  return (
    <ShowcaseSurface>
      <ShowcaseGrid columns={4}>
        <Specimen label="默认">
          <button
            type="button"
            className="icon-btn"
            aria-label="更多操作"
            data-testid="icon-default"
          >
            <Icon name="more-horizontal" size={17} />
          </button>
        </Specimen>
        <Specimen label="悬停 hover">
          <button type="button" className="icon-btn" aria-label="编辑" data-testid="icon-hover">
            <Icon name="pencil" size={17} />
          </button>
        </Specimen>
        <Specimen label="聚焦 focus-visible">
          <button type="button" className="icon-btn" aria-label="下一页" data-testid="icon-focus">
            <Icon name="chevron-right" size={17} />
          </button>
        </Specimen>
        <Specimen label="禁用 disabled">
          <button
            type="button"
            className="icon-btn"
            aria-label="删除"
            disabled
            data-testid="icon-disabled"
          >
            <Icon name="trash" size={17} />
          </button>
        </Specimen>
        <Specimen label="图标组 · 关闭 / 复制 / 预览 / 刷新">
          <div style={{ display: 'flex', gap: 4 }}>
            <button type="button" className="icon-btn" aria-label="关闭">
              <Icon name="x" size={17} />
            </button>
            <button type="button" className="icon-btn" aria-label="复制">
              <Icon name="copy" size={17} />
            </button>
            <button type="button" className="icon-btn" aria-label="预览">
              <Icon name="eye" size={17} />
            </button>
            <button type="button" className="icon-btn" aria-label="刷新">
              <Icon name="refresh-cw" size={17} />
            </button>
          </div>
        </Specimen>
      </ShowcaseGrid>
    </ShowcaseSurface>
  );
}

async function assertIconButtonStates() {
  const baseBg = computed('[data-testid="icon-default"]', 'backgroundColor');
  const baseColor = computed('[data-testid="icon-default"]', 'color');
  const disabled = element<HTMLButtonElement>('[data-testid="icon-disabled"]');
  expect(disabled.disabled).toBe(true);
  expect(disabled.matches(':disabled')).toBe(true);
  expect(computed('[data-testid="icon-disabled"]', 'opacity')).toBe('0.45');
  expect(computed('[data-testid="icon-disabled"]', 'cursor')).toBe('not-allowed');
  disabled.focus();
  expect(document.activeElement).not.toBe(disabled);

  await forcePseudoStates([
    { selector: '[data-testid="icon-hover"]', states: ['hover'] },
    { selector: '[data-testid="icon-focus"]', states: ['focus', 'focus-visible'] },
  ]);
  expect(computed('[data-testid="icon-hover"]', 'backgroundColor')).not.toBe(baseBg);
  expect(computed('[data-testid="icon-hover"]', 'color')).not.toBe(baseColor);
  expect(computed('[data-testid="icon-focus"]', 'outlineStyle')).toBe('solid');
  expect(computed('[data-testid="icon-focus"]', 'outlineWidth')).toBe('2px');
}

registerShowcase('icon-button', IconButtonShowcase, assertIconButtonStates);
