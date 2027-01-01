import { expect } from 'vitest';
import { NoticeStrip } from '@/components/ui/notice_strip';
import {
  ShowcaseSurface,
  Specimen,
  computed,
  element,
  forcePseudoStates,
  registerShowcase,
} from './showcase_harness';

const noop = () => undefined;

function NoticeStripShowcase() {
  return (
    <ShowcaseSurface>
      <Specimen label="success · 默认">
        <NoticeStrip tone="success">站点配置已保存，新的显示名称将立即生效。</NoticeStrip>
      </Specimen>
      <Specimen label="info · 默认">
        <NoticeStrip tone="info">当前使用本地存储适配器，生产环境请切换到对象存储。</NoticeStrip>
      </Specimen>
      <Specimen label="warning · 默认">
        <NoticeStrip tone="warning">尚未配置对话模型，新对话将无法发送。</NoticeStrip>
      </Specimen>
      <Specimen label="error · 默认">
        <NoticeStrip tone="error">模型连接测试失败，请检查 API Key 与接口地址。</NoticeStrip>
      </Specimen>
      <Specimen label="可关闭 · 悬停 close" testId="notice-hover">
        <NoticeStrip tone="info" onDismiss={noop}>
          清理任务已完成，本次共回收 3 个过期临时文件。
        </NoticeStrip>
      </Specimen>
      <Specimen label="长文案 · 聚焦 focus-visible close" testId="notice-focus">
        <NoticeStrip tone="error" onDismiss={noop}>
          部分资料解析失败：2024—2025
          学年数据仓库与数据挖掘课程实验指导书（修订版）.pdf、扫描版教材.pdf
          均未能提取有效文本，请检查文件是否加密或为纯图片扫描件后重新上传。
        </NoticeStrip>
      </Specimen>
    </ShowcaseSurface>
  );
}

async function assertNoticeStripStates() {
  const successColor = computed('[data-specimen="success · 默认"] .alert-strip', 'color');
  const infoColor = computed('[data-specimen="info · 默认"] .alert-strip', 'color');
  const warningBg = computed('[data-specimen="warning · 默认"] .alert-strip', 'backgroundColor');
  const successBg = computed('[data-specimen="success · 默认"] .alert-strip', 'backgroundColor');
  const errorColor = computed('[data-specimen="error · 默认"] .alert-strip', 'color');
  const warningColor = computed('[data-specimen="warning · 默认"] .alert-strip', 'color');
  expect(successColor).not.toBe(infoColor);
  expect(warningBg).not.toBe(successBg);
  expect(errorColor).not.toBe(warningColor);
  expect(
    element('[data-testid="notice-hover"] .alert-strip-close').getAttribute('aria-label'),
  ).toBe('关闭提示');
  const baseCloseOpacity = computed('[data-testid="notice-hover"] .alert-strip-close', 'opacity');
  expect(baseCloseOpacity).toBe('0.78');

  await forcePseudoStates([
    { selector: '[data-testid="notice-hover"] .alert-strip-close', states: ['hover'] },
    {
      selector: '[data-testid="notice-focus"] .alert-strip-close',
      states: ['focus', 'focus-visible'],
    },
  ]);
  expect(computed('[data-testid="notice-hover"] .alert-strip-close', 'opacity')).not.toBe(
    baseCloseOpacity,
  );
  expect(computed('[data-testid="notice-hover"] .alert-strip-close', 'opacity')).toBe('1');
  expect(computed('[data-testid="notice-focus"] .alert-strip-close', 'outlineStyle')).toBe('solid');
  expect(computed('[data-testid="notice-focus"] .alert-strip-close', 'outlineWidth')).toBe('2px');
}

registerShowcase('notice-strip', NoticeStripShowcase, assertNoticeStripStates);
