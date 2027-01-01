import { expect } from 'vitest';
import { ConfirmDialog } from '@/components/ui/confirm_dialog';
import { Modal } from '@/components/ui/modal';
import { computed, element, forcePseudoStates, registerShowcase } from './showcase_harness';

const noop = () => undefined;

const MODAL_GALLERY_CSS = `
  body.showcase-modal-gallery {
    height: auto;
    min-height: 100vh;
    overflow: hidden;
    display: grid;
    grid-template-columns: 640px 420px;
    justify-content: center;
    align-content: start;
    gap: 16px 20px;
    padding: 20px;
    background: var(--color-bg);
    color: var(--color-text);
    transition: none;
  }
  body.showcase-modal-gallery > #showcase-host {
    display: none;
  }
  body.showcase-modal-gallery > .modal-backdrop {
    position: static;
    inset: auto;
    z-index: auto;
    display: block;
    padding: 0;
    background: transparent;
    backdrop-filter: none;
    animation: none;
  }
  body.showcase-modal-gallery > .modal-backdrop .modal {
    margin: 0 auto;
    max-height: none;
    animation: none;
  }
`;

function ModalShellShowcase() {
  return (
    <>
      <Modal
        open
        size="default"
        title="重命名知识库"
        description="修改后将同步更新资料列表与检索引用。"
        onClose={noop}
        panelClassName="showcase-modal-rename"
        footer={
          <>
            <button type="button" className="btn btn-outline">
              取消
            </button>
            <button type="button" className="btn btn-primary">
              保存
            </button>
          </>
        }
      >
        <label className="fg-field-label" htmlFor="modal-rename-input">
          知识库名称
        </label>
        <input id="modal-rename-input" className="fg-input" defaultValue="数据仓库与数据挖掘" />
        <span className="fg-field-hint">最多 60 个字符，重名时需调整名称</span>
      </Modal>

      <ConfirmDialog
        open
        danger
        title="删除知识库"
        description="删除后可在回收站恢复，关联分块将暂时不可检索。"
        confirmLabel="删除"
        cancelLabel="取消"
        onConfirm={noop}
        onCancel={noop}
      >
        <p className="modal-desc" style={{ margin: 0 }}>
          知识库「数据仓库与数据挖掘」及其 12 份资料将移入回收站。
        </p>
      </ConfirmDialog>

      <Modal
        open
        size="wide"
        title="导入完成"
        description="已处理 128 份资料，其中 124 份解析成功。"
        onClose={noop}
        panelClassName="showcase-modal-import"
        footer={
          <>
            <button type="button" className="btn btn-outline">
              查看失败项
            </button>
            <button type="button" className="btn btn-primary">
              查看资料
            </button>
          </>
        }
      >
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: 'var(--color-text-variant)' }}>
          本次导入包含课程课件、实验指导书与历年期末试题。系统已按章节完成切分，并写入混合检索索引；
          失败项通常由文件加密、扫描件无文本层或文件损坏导致。
        </p>
        <p
          style={{
            margin: '8px 0 0',
            fontSize: 13,
            lineHeight: 1.7,
            color: 'var(--color-text-muted)',
          }}
        >
          可前往资料列表查看失败原因，重新处理后再导入，不会产生重复分块。
        </p>
      </Modal>

      <ConfirmDialog
        open
        danger
        busy
        title="正在删除…"
        description="正在清理关联分块与向量索引，请稍候。"
        confirmLabel="删除"
        cancelLabel="取消"
        onConfirm={noop}
        onCancel={noop}
      >
        <p className="modal-desc" style={{ margin: 0 }}>
          正在回收 12 份资料及 486 个分块，期间请勿关闭页面。
        </p>
      </ConfirmDialog>

      <Modal
        open
        size="default"
        title="系统提示"
        description="当前账号尚未完成邮箱验证。"
        onClose={noop}
        hideClose
        panelClassName="showcase-modal-notice"
        footer={
          <button type="button" className="btn btn-outline">
            我知道了
          </button>
        }
      >
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: 'var(--color-text-variant)' }}>
          请前往「个人资料与账号」完成邮箱验证后再启用找回密码与数据导出。
        </p>
      </Modal>
    </>
  );
}

async function assertModalShellStates() {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  expect(dialogs.length).toBe(5);
  for (const dialog of dialogs) {
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
  }
  const rename = element<HTMLElement>('.showcase-modal-rename');
  const wide = element<HTMLElement>('.showcase-modal-import');
  const notice = element<HTMLElement>('.showcase-modal-notice');
  const danger = dialogs.find(
    (dialog) => dialog.querySelector('.modal-title')?.textContent === '删除知识库',
  );
  const busy = dialogs.find(
    (dialog) => dialog.querySelector('.modal-title')?.textContent === '正在删除…',
  );
  expect(danger).toBeTruthy();
  expect(busy).toBeTruthy();
  if (!danger || !busy) {
    throw new Error('缺少确认弹窗状态');
  }
  expect(Math.round(rename.getBoundingClientRect().width)).toBe(520);
  expect(Math.round(danger.getBoundingClientRect().width)).toBe(420);
  expect(Math.round(wide.getBoundingClientRect().width)).toBe(640);
  expect(notice.querySelector('.modal-head .icon-btn')).toBeNull();
  expect(busy.querySelector('.modal-head .icon-btn')).toBeNull();

  const busyButtons = Array.from(busy.querySelectorAll<HTMLButtonElement>('.modal-foot .btn'));
  expect(busyButtons.length).toBe(2);
  for (const button of busyButtons) {
    expect(button.disabled).toBe(true);
    expect(button.matches(':disabled')).toBe(true);
    expect(getComputedStyle(button).cursor).toBe('not-allowed');
  }
  busyButtons[0]?.focus();
  expect(document.activeElement).not.toBe(busyButtons[0]);

  const primarySelector = '.showcase-modal-rename .modal-foot .btn-primary';
  const closeSelector = '.showcase-modal-rename .modal-head .icon-btn';
  const primaryBg = computed(primarySelector, 'backgroundColor');
  const busyButtonBg = getComputedStyle(busyButtons[1] as HTMLElement).backgroundColor;
  expect(busyButtonBg).not.toBe(primaryBg);
  expect(computed(closeSelector, 'outlineStyle')).toBe('none');

  await forcePseudoStates([
    { selector: primarySelector, states: ['hover'] },
    { selector: closeSelector, states: ['focus', 'focus-visible'] },
  ]);
  expect(computed(primarySelector, 'backgroundColor')).not.toBe(primaryBg);
  expect(computed(closeSelector, 'outlineStyle')).toBe('solid');
  expect(computed(closeSelector, 'outlineWidth')).toBe('2px');
}

registerShowcase('modal-shell', ModalShellShowcase, assertModalShellStates, {
  screenshotPage: true,
  bodyClass: 'showcase-modal-gallery',
  styleCss: MODAL_GALLERY_CSS,
  hideHost: true,
});
