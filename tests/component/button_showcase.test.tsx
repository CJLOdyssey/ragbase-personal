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

function ButtonShowcase() {
  return (
    <ShowcaseSurface>
      <ShowcaseGrid columns={3}>
        <Specimen label="主按钮 · 默认">
          <button type="button" className="btn btn-primary" data-testid="btn-primary-default">
            <Icon name="check" size={14} />
            保存更改
          </button>
        </Specimen>
        <Specimen label="主按钮 · 悬停 hover">
          <button type="button" className="btn btn-primary" data-testid="btn-primary-hover">
            保存更改
          </button>
        </Specimen>
        <Specimen label="主按钮 · 聚焦 focus-visible">
          <button type="button" className="btn btn-primary" data-testid="btn-primary-focus">
            保存更改
          </button>
        </Specimen>
        <Specimen label="次按钮 · 默认">
          <button type="button" className="btn btn-outline" data-testid="btn-outline-default">
            取消
          </button>
        </Specimen>
        <Specimen label="次按钮 · 悬停 hover">
          <button type="button" className="btn btn-outline" data-testid="btn-outline-hover">
            取消
          </button>
        </Specimen>
        <Specimen label="危险按钮 · 默认">
          <button type="button" className="btn btn-danger" data-testid="btn-danger-default">
            <Icon name="trash" size={14} />
            删除知识库
          </button>
        </Specimen>
        <Specimen label="危险按钮 · 禁用 disabled">
          <button
            type="button"
            className="btn btn-danger"
            disabled
            data-testid="btn-danger-disabled"
          >
            删除知识库
          </button>
        </Specimen>
        <Specimen label="小尺寸 · btn-sm">
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm btn-primary">
              确定
            </button>
            <button type="button" className="btn btn-sm btn-outline">
              取消
            </button>
          </div>
        </Specimen>
        <Specimen label="长文案">
          <button type="button" className="btn btn-primary">
            导入并重建全部资料索引
          </button>
        </Specimen>
      </ShowcaseGrid>
    </ShowcaseSurface>
  );
}

async function assertButtonStates() {
  const primaryBg = computed('[data-testid="btn-primary-default"]', 'backgroundColor');
  const outlineBorder = computed('[data-testid="btn-outline-default"]', 'borderColor');
  const dangerBg = computed('[data-testid="btn-danger-default"]', 'backgroundColor');
  const disabled = element<HTMLButtonElement>('[data-testid="btn-danger-disabled"]');
  expect(disabled.disabled).toBe(true);
  expect(disabled.matches(':disabled')).toBe(true);
  expect(computed('[data-testid="btn-danger-disabled"]', 'cursor')).toBe('not-allowed');
  expect(computed('[data-testid="btn-danger-disabled"]', 'backgroundColor')).not.toBe(dangerBg);
  disabled.focus();
  expect(document.activeElement).not.toBe(disabled);

  await forcePseudoStates([
    { selector: '[data-testid="btn-primary-hover"]', states: ['hover'] },
    { selector: '[data-testid="btn-outline-hover"]', states: ['hover'] },
    { selector: '[data-testid="btn-primary-focus"]', states: ['focus', 'focus-visible'] },
  ]);
  expect(computed('[data-testid="btn-primary-hover"]', 'backgroundColor')).not.toBe(primaryBg);
  expect(computed('[data-testid="btn-outline-hover"]', 'borderColor')).not.toBe(outlineBorder);
  expect(computed('[data-testid="btn-primary-focus"]', 'outlineStyle')).toBe('solid');
  expect(computed('[data-testid="btn-primary-focus"]', 'outlineWidth')).toBe('2px');
}

registerShowcase('button', ButtonShowcase, assertButtonStates);
