import { expect } from 'vitest';
import { Icon } from '@/components/icons';
import {
  ShowcaseSurface,
  computed,
  computedPseudo,
  element,
  forcePseudoStates,
  registerShowcase,
} from './showcase_harness';

function TableRowShowcase() {
  return (
    <ShowcaseSurface>
      <div
        className="fg-coll-tablewrap"
        style={{ flex: 'none', overflow: 'visible', marginTop: 0 }}
      >
        <table className="fg-coll-table" aria-label="资料表格行状态 Showcase">
          <colgroup>
            <col style={{ width: 78 }} />
            <col style={{ width: 42 }} />
            <col />
            <col style={{ width: 88 }} />
            <col style={{ width: 68 }} />
            <col style={{ width: 122 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 64 }} />
            <col style={{ width: 52 }} />
          </colgroup>
          <thead>
            <tr>
              <th>示例态</th>
              <th />
              <th>名称</th>
              <th>处理模式</th>
              <th>数据量</th>
              <th>更新时间</th>
              <th>状态</th>
              <th>启用</th>
              <th className="col-more" aria-label="更多操作" />
            </tr>
          </thead>
          <tbody>
            <tr data-testid="row-default">
              <td>默认</td>
              <td className="col-check" />
              <td>
                <div className="fg-coll-namewrap">
                  <div className="fg-coll-name">
                    <span className="fg-file-ico folder">
                      <Icon name="folder" size={18} />
                    </span>
                    <span className="name" title="课程资料">
                      课程资料
                    </span>
                  </div>
                </div>
              </td>
              <td />
              <td />
              <td>
                <div className="fg-coll-time">
                  2026-12-28 10:24
                  <br />
                  2026-12-30 16:08
                </div>
              </td>
              <td />
              <td />
              <td className="col-more">
                <button
                  type="button"
                  className="fg-row-more"
                  aria-label="更多操作：课程资料"
                  title="更多"
                >
                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                </button>
              </td>
            </tr>
            <tr data-testid="row-hover">
              <td>悬停</td>
              <td className="col-check">
                <button
                  type="button"
                  className="fg-checkbox"
                  aria-label="选择 数据仓库课程讲义.pdf"
                  aria-pressed="false"
                />
              </td>
              <td>
                <div className="fg-coll-namewrap">
                  <div className="fg-coll-name">
                    <span className="fg-file-ico">
                      <Icon name="file-text" size={18} />
                    </span>
                    <span className="name" title="数据仓库课程讲义.pdf">
                      数据仓库课程讲义.pdf
                    </span>
                  </div>
                </div>
              </td>
              <td>常规解析</td>
              <td>128</td>
              <td>
                <div className="fg-coll-time">
                  2026-12-27 09:10
                  <br />
                  2026-12-30 15:42
                </div>
              </td>
              <td>
                <span className="fg-status ready">
                  <span className="dot" />
                  <span>已就绪</span>
                </span>
              </td>
              <td>
                <button
                  type="button"
                  className="fg-switch on"
                  aria-label="禁用 数据仓库课程讲义.pdf"
                  aria-pressed="true"
                />
              </td>
              <td className="col-more">
                <button
                  type="button"
                  className="fg-row-more"
                  aria-label="更多操作：数据仓库课程讲义.pdf"
                  title="更多"
                >
                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                </button>
              </td>
            </tr>
            <tr data-testid="row-selected">
              <td>选中</td>
              <td className="col-check">
                <button
                  type="button"
                  className="fg-checkbox on"
                  aria-label="选择 期末复习提纲.docx"
                  aria-pressed="true"
                >
                  <Icon name="check" size={11} />
                </button>
              </td>
              <td>
                <div className="fg-coll-namewrap">
                  <div className="fg-coll-name">
                    <span className="fg-file-ico">
                      <Icon name="file-text" size={18} />
                    </span>
                    <span className="name" title="期末复习提纲.docx">
                      期末复习提纲.docx
                    </span>
                  </div>
                </div>
              </td>
              <td>常规解析</td>
              <td>64</td>
              <td>
                <div className="fg-coll-time">
                  2026-12-26 14:30
                  <br />
                  2026-12-29 20:15
                </div>
              </td>
              <td>
                <span className="fg-status ready">
                  <span className="dot" />
                  <span>已就绪</span>
                </span>
              </td>
              <td>
                <button
                  type="button"
                  className="fg-switch on"
                  aria-label="禁用 期末复习提纲.docx"
                  aria-pressed="true"
                />
              </td>
              <td className="col-more">
                <button
                  type="button"
                  className="fg-row-more"
                  aria-label="更多操作：期末复习提纲.docx"
                  title="更多"
                >
                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                </button>
              </td>
            </tr>
            <tr data-testid="row-long">
              <td>长名称</td>
              <td className="col-check" />
              <td>
                <div className="fg-coll-namewrap">
                  <div className="fg-coll-name">
                    <span className="fg-file-ico">
                      <Icon name="file-text" size={18} />
                    </span>
                    <span
                      className="name"
                      title="2024—2025 学年数据仓库与数据挖掘课程实验指导书（修订版）及配套数据集说明文件汇编.pdf"
                    >
                      2024—2025
                      学年数据仓库与数据挖掘课程实验指导书（修订版）及配套数据集说明文件汇编.pdf
                    </span>
                  </div>
                </div>
              </td>
              <td>常规解析</td>
              <td>96</td>
              <td>
                <div className="fg-coll-time">
                  2026-12-25 11:02
                  <br />
                  2026-12-29 18:20
                </div>
              </td>
              <td>
                <span className="fg-status ready">
                  <span className="dot" />
                  <span>已就绪</span>
                </span>
              </td>
              <td>
                <button
                  type="button"
                  className="fg-switch on"
                  aria-label="禁用 实验指导书"
                  aria-pressed="true"
                />
              </td>
              <td className="col-more">
                <button
                  type="button"
                  className="fg-row-more"
                  aria-label="更多操作：实验指导书"
                  title="更多"
                >
                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                </button>
              </td>
            </tr>
            <tr data-testid="row-error">
              <td>失败</td>
              <td className="col-check" />
              <td>
                <div className="fg-coll-namewrap">
                  <div className="fg-coll-name">
                    <span className="fg-file-ico">
                      <Icon name="file-text" size={18} />
                    </span>
                    <span className="name" title="扫描版教材.pdf">
                      扫描版教材.pdf
                    </span>
                  </div>
                </div>
              </td>
              <td>高精度解析</td>
              <td>0</td>
              <td>
                <div className="fg-coll-time">
                  2026-12-24 08:45
                  <br />
                  2026-12-28 21:36
                </div>
              </td>
              <td>
                <button type="button" className="fg-status error expandable" title="查看处理状态">
                  <span className="dot" />
                  <span>解析失败</span>
                  <Icon name="chevron-right" size={11} />
                </button>
              </td>
              <td>
                <button
                  type="button"
                  className="fg-switch on"
                  aria-label="禁用 扫描版教材.pdf"
                  aria-pressed="true"
                />
              </td>
              <td className="col-more">
                <button
                  type="button"
                  className="fg-row-more"
                  aria-label="更多操作：扫描版教材.pdf"
                  title="更多"
                >
                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                </button>
              </td>
            </tr>
            <tr data-testid="row-disabled">
              <td>禁用</td>
              <td className="col-check" />
              <td>
                <div className="fg-coll-namewrap">
                  <div className="fg-coll-name">
                    <span className="fg-file-ico">
                      <Icon name="file-text" size={18} />
                    </span>
                    <span className="name" title="课堂录音转写.txt">
                      课堂录音转写.txt
                    </span>
                  </div>
                </div>
              </td>
              <td>常规解析</td>
              <td>18</td>
              <td>
                <div className="fg-coll-time">
                  2026-12-23 16:12
                  <br />
                  2026-12-28 12:04
                </div>
              </td>
              <td>
                <span className="fg-status waiting">
                  <span className="dot" />
                  <span>等待解析</span>
                </span>
              </td>
              <td>
                <button
                  type="button"
                  className="fg-switch on"
                  disabled
                  aria-label="切换 课堂录音转写.txt"
                  aria-pressed="true"
                  data-testid="switch-disabled"
                />
              </td>
              <td className="col-more">
                <button
                  type="button"
                  className="fg-row-more"
                  aria-label="更多操作：课堂录音转写.txt"
                  title="更多"
                >
                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                </button>
              </td>
            </tr>
            <tr data-testid="row-focus">
              <td>聚焦</td>
              <td className="col-check" />
              <td>
                <div className="fg-coll-namewrap">
                  <div className="fg-coll-name">
                    <span className="fg-file-ico">
                      <Icon name="file-text" size={18} />
                    </span>
                    <span className="name" title="检索测试记录.json">
                      检索测试记录.json
                    </span>
                  </div>
                </div>
              </td>
              <td>常规解析</td>
              <td>8</td>
              <td>
                <div className="fg-coll-time">
                  2026-12-22 10:00
                  <br />
                  2026-12-27 09:31
                </div>
              </td>
              <td>
                <span className="fg-status running">
                  <span className="dot" />
                  <span>处理中</span>
                </span>
              </td>
              <td>
                <button
                  type="button"
                  className="fg-switch on"
                  aria-label="禁用 检索测试记录.json"
                  aria-pressed="true"
                />
              </td>
              <td className="col-more">
                <button
                  type="button"
                  className="fg-row-more"
                  aria-label="更多操作：检索测试记录.json"
                  title="更多"
                  data-testid="row-more-focus"
                >
                  <Icon name="more-horizontal" size={16} strokeWidth={3.2} />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </ShowcaseSurface>
  );
}

async function assertTableRowStates() {
  const baseRowBg = computed('[data-testid="row-default"] td', 'backgroundColor');
  const uncheckedBg = computedPseudo(
    '[data-testid="row-hover"] .fg-checkbox',
    'backgroundColor',
    '::before',
  );
  const checkedBg = computedPseudo(
    '[data-testid="row-selected"] .fg-checkbox',
    'backgroundColor',
    '::before',
  );
  const readyColor = computed('[data-testid="row-hover"] .fg-status', 'color');
  const errorColor = computed('[data-testid="row-error"] .fg-status', 'color');
  expect(checkedBg).not.toBe(uncheckedBg);
  expect(errorColor).not.toBe(readyColor);
  expect(element('[data-testid="row-selected"] .fg-checkbox').getAttribute('aria-pressed')).toBe(
    'true',
  );
  const longName = element('[data-testid="row-long"] .name');
  expect(longName.scrollWidth).toBeGreaterThan(longName.clientWidth);

  const disabledSwitch = element<HTMLButtonElement>('[data-testid="switch-disabled"]');
  expect(disabledSwitch.disabled).toBe(true);
  expect(disabledSwitch.matches(':disabled')).toBe(true);
  expect(computed('[data-testid="switch-disabled"]', 'opacity')).toBe('0.45');
  expect(computed('[data-testid="switch-disabled"]', 'cursor')).toBe('not-allowed');
  disabledSwitch.focus();
  expect(document.activeElement).not.toBe(disabledSwitch);

  await forcePseudoStates([
    { selector: '[data-testid="row-hover"]', states: ['hover'] },
    { selector: '[data-testid="row-more-focus"]', states: ['focus', 'focus-visible'] },
  ]);
  expect(computed('[data-testid="row-hover"] td', 'backgroundColor')).not.toBe(baseRowBg);
  expect(computed('[data-testid="row-more-focus"]', 'outlineStyle')).toBe('solid');
  expect(computed('[data-testid="row-more-focus"]', 'outlineWidth')).toBe('2px');
}

registerShowcase('table-row', TableRowShowcase, assertTableRowStates);
