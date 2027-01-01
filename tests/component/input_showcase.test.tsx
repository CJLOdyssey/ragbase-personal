import { expect } from 'vitest';
import { InlineError } from '@/components/ui/inline_error';
import {
  ShowcaseGrid,
  ShowcaseSurface,
  Specimen,
  computed,
  element,
  forcePseudoStates,
  registerShowcase,
} from './showcase_harness';

function InputShowcase() {
  return (
    <ShowcaseSurface>
      <ShowcaseGrid columns={3}>
        <Specimen label="默认空态">
          <label className="fg-field-label" htmlFor="showcase-input-default">
            知识库名称
          </label>
          <input
            id="showcase-input-default"
            className="fg-input"
            placeholder="例如：产品需求文档库"
            data-testid="input-default"
          />
          <span className="fg-field-hint">最多 60 个字符</span>
        </Specimen>
        <Specimen label="已填写">
          <label className="fg-field-label" htmlFor="showcase-input-filled">
            知识库名称
          </label>
          <input
            id="showcase-input-filled"
            className="fg-input"
            defaultValue="数据仓库与数据挖掘课程资料"
          />
        </Specimen>
        <Specimen label="聚焦 focus">
          <label className="fg-field-label" htmlFor="showcase-input-focus">
            检索测试问题
          </label>
          <input
            id="showcase-input-focus"
            className="fg-input"
            defaultValue="混合检索的权重如何配置？"
            data-testid="input-focus"
          />
        </Specimen>
        <Specimen label="悬停 hover（无独立 hover 样式）">
          <label className="fg-field-label" htmlFor="showcase-input-hover">
            索引模型
          </label>
          <input
            id="showcase-input-hover"
            className="fg-input"
            defaultValue="已选模型：bge-m3"
            data-testid="input-hover"
          />
        </Specimen>
        <Specimen label="禁用 disabled">
          <label className="fg-field-label" htmlFor="showcase-input-disabled">
            账号邮箱
          </label>
          <input
            id="showcase-input-disabled"
            className="fg-input"
            defaultValue="student@example.test"
            disabled
            data-testid="input-disabled"
          />
          <span className="fg-field-hint">账号信息不可在此修改</span>
        </Specimen>
        <Specimen label="错误态 + InlineError" testId="input-error">
          <label className="fg-field-label" htmlFor="showcase-input-error">
            索引模型
          </label>
          <input
            id="showcase-input-error"
            className="fg-input"
            placeholder="请选择已启用的索引模型"
            aria-invalid="true"
          />
          <div style={{ marginTop: 6 }}>
            <InlineError>请选择已启用的索引模型</InlineError>
          </div>
        </Specimen>
        <Specimen label="长占位符（窄列）">
          <input
            className="fg-input"
            placeholder="请描述该知识库的用途、覆盖的资料范围与期望的检索效果"
          />
        </Specimen>
        <Specimen label="多行文本域">
          <label className="fg-field-label" htmlFor="showcase-textarea">
            知识库介绍
          </label>
          <textarea
            id="showcase-textarea"
            className="fg-textarea"
            rows={3}
            defaultValue="用于存放《数据仓库与数据挖掘》课程的课件、实验指导与期末复习资料，支持按章节检索。"
          />
          <span className="fg-field-hint">建议 200 字以内，支持换行</span>
        </Specimen>
        <Specimen label="错误文本域">
          <textarea
            className="fg-textarea"
            rows={3}
            defaultValue=""
            placeholder="请输入知识库介绍"
          />
          <div style={{ marginTop: 6 }}>
            <InlineError>介绍不能为空</InlineError>
          </div>
        </Specimen>
      </ShowcaseGrid>
    </ShowcaseSurface>
  );
}

async function assertInputStates() {
  const baseBorder = computed('[data-testid="input-default"]', 'borderColor');
  const baseShadow = computed('[data-testid="input-default"]', 'boxShadow');
  const baseHoverBorder = computed('[data-testid="input-hover"]', 'borderColor');
  const disabled = element<HTMLInputElement>('[data-testid="input-disabled"]');
  expect(disabled.disabled).toBe(true);
  expect(disabled.matches(':disabled')).toBe(true);
  disabled.focus();
  expect(document.activeElement).not.toBe(disabled);
  const errorColor = computed('[data-testid="input-error"] .inline-error', 'color');
  expect(errorColor).not.toBe(computed('[data-testid="input-default"]', 'color'));

  await forcePseudoStates([
    { selector: '[data-testid="input-focus"]', states: ['focus'] },
    { selector: '[data-testid="input-hover"]', states: ['hover'] },
  ]);
  expect(computed('[data-testid="input-focus"]', 'borderColor')).not.toBe(baseBorder);
  expect(computed('[data-testid="input-focus"]', 'boxShadow')).not.toBe(baseShadow);
  // 输入框当前没有独立 hover 规则；断言悬停不改变描边，避免误加样式而无人知晓。
  expect(computed('[data-testid="input-hover"]', 'borderColor')).toBe(baseHoverBorder);
}

registerShowcase('input', InputShowcase, assertInputStates);
