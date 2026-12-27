import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (relative: string) => readFile(resolve(root, relative), 'utf8');

async function collectTsx(dir: string): Promise<string[]> {
  const entries = await readdir(resolve(root, dir), { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const relative = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await collectTsx(relative)));
    else if (entry.name.endsWith('.tsx')) files.push(relative);
  }
  return files;
}

describe('提示与反馈实现契约', () => {
  it('Toast 支持四级语义、错误警示角色和手动关闭，不直接展示请求编号', async () => {
    const toast = await read('src/components/ui/toast.tsx');
    const policy = await read('src/lib/ui/toast_policy.ts');
    const icons = await read('src/components/icons.tsx');
    const api = await read('src/lib/ui/api_client.ts');
    expect(policy).toContain("'success' | 'warning' | 'error' | 'info'");
    expect(toast).toContain('alert-triangle');
    expect(toast).toContain('aria-label="关闭提示"');
    expect(toast).not.toContain('toast-request-id');
    expect(toast).not.toContain('请求编号');
    expect(api).not.toContain('（请求编号：');
    expect(toast).toContain('TOAST_MAX_VISIBLE');
    expect(icons).toContain("'alert-triangle'");
  });

  it('错误与警告样式使用语义令牌且不再残留硬编码浅色值', async () => {
    const css = await read('src/app/globals.css');
    // 令牌定义块本身允许出现字面色值；这里剥离所有 :root 块后再检查，避免依赖行号
    const body = css.replace(/:root[^{}]*\{[^{}]*\}/g, '');
    for (const hardcoded of ['#b42318', '#d92d20', '#f53f3f', '#b54708', '#fff5f5', '#fdeceb']) {
      expect(body).not.toContain(hardcoded);
    }
    expect(css).toContain('.toast.warning');
    expect(css).toContain('var(--color-warning)');
    expect(css).toContain('.alert-strip.warning');
    expect(css).toContain('.page-error-state');
    // 侧栏收起改为宽度归零：不再有 64px 图标轨，折叠键常驻主内容区左上
    expect(css).toContain('.sidebar.is-hidden');
    expect(css).toContain('.page-topbar');
    expect(css).toContain('.sb-toggle');
    expect(css).not.toContain('.sidebar.collapsed');
    // 侧栏内折叠键只在窄屏覆盖抽屉里出现
    expect(css).toMatch(/\.sidebar-collapse \{[^}]*display: none/);
    expect(css).toMatch(
      /\.sidebar\.mobile-expanded \.sidebar-collapse \{[^}]*display: inline-flex/,
    );
  });

  it('顶栏是内容区布局行、只留一颗折叠键，图标随状态镜像翻转', async () => {
    const css = await read('src/app/globals.css');
    // 顶栏不再是 absolute 浮层：内容区第一条布局行，且不画下分界线
    expect(css).toMatch(/\.page-topbar \{[^}]*position: relative/);
    expect(css).not.toMatch(/\.page-topbar \{[^}]*position: absolute/);
    expect(css).not.toMatch(/\.page-topbar \{[^}]*border-bottom/);
    // 顶栏键与抽屉内出口键同尺寸，抽屉键不描边
    expect(css).toMatch(/\.sb-toggle \{[^}]*width: 32px[^}]*height: 32px/);
    expect(css).toMatch(/\.sidebar-collapse \{[^}]*width: 32px[^}]*height: 32px/);
    expect(css).toMatch(/\.sidebar-collapse \{[^}]*border: 0/);
    // 抽屉展开时顶栏隐去，抽屉内那颗键成为唯一出口
    expect(css).toContain('.sidebar.mobile-expanded ~ .main .page-topbar');
    // 业务页头不再为浮层折叠键让出 52px
    expect(css).not.toContain('padding: 16px 52px');
    expect(css).not.toContain('padding: 14px 14px 8px 52px');
    expect(css).not.toContain('padding: 16px 16px 12px 52px');
    expect(css).not.toContain('padding: 12px 14px 12px 52px');
    // 同类"为浮层折叠键让位"的历史补丁一并清除（知识库页头 60、模型服务导航 54/50、设置页 ≤360 50）
    expect(css).not.toContain('padding: 22px 28px 12px 60px');
    expect(css).not.toContain('padding: 8px 8px 8px 54px');
    expect(css).not.toContain('padding-left: 50px');
    expect(css).not.toContain('padding: 10px 12px 10px 50px');
    // 图标按侧栏可见性在 panel-left / panel-right 之间翻转，壳层不再用三条横线
    const shell = await read('src/components/shell/app_shell.tsx');
    expect(shell).toContain("sidebarVisible ? 'panel-left' : 'panel-right'");
    expect(shell).not.toContain('<Icon name="menu"');
    const icons = await read('src/components/icons.tsx');
    expect(icons).toContain("'panel-right'");
    expect(icons).toContain("'M9 4v16'");
    expect(icons).toContain("'M15 4v16'");
  });

  it('浅色表面体系：静态分区白或近白，灰只留描边、文字与瞬时反馈', async () => {
    const css = await read('src/app/globals.css');
    // 令牌：页面外壳与静态分区都抬到近白，旧灰 #eef1f5 不得回到浅色主题
    expect(css).toContain('--color-surface: #fff');
    expect(css).toContain('--color-bg: #ffffff');
    expect(css).toContain('--color-surface-low: #ffffff');
    expect(css).not.toContain('#eef1f5');
    // 设置页分段控件：白/透明轨道 + 描边选中项，不再用灰轨道托白块
    expect(css).toMatch(/\.rag-settings-nav \{[^}]*background: var\(--color-surface\)/);
    expect(css).toMatch(/\.rag-settings-seg \{[^}]*background: transparent/);
    expect(css).toMatch(
      /\.rag-settings-seg button\.on \{[^}]*border-color: var\(--color-border-strong\)/,
    );
    expect(css).toMatch(
      /\.rag-settings-navitem\.on \{[^}]*box-shadow: inset 0 0 0 1px var\(--color-border-strong\)/,
    );
    // 设置页宽容器左对齐，不再用 margin:0 auto 把内容推到中间留白
    expect(css).not.toMatch(/\.rag-settings-(topin|wrap|savebar) \{[^}]*margin: 0 auto/);
    // 禁用底令牌只服务 :disabled，选中态不得复用
    expect(css).not.toMatch(/\.fg-cs-workspace \.fg-cs-navitem\.active \{[^}]*--color-disabled-bg/);
    // 无状态规则不得拿页面底色或半透明灰当背景（页面外壳与深色覆盖除外）
    const shellAllowed = new Set([
      'body',
      '.public-page',
      '.auth-page',
      '.auth-gate',
      '.public-doc-page',
    ]);
    const offenders: string[] = [];
    const cssNoComment = css.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of cssNoComment.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const selector = ((m[1] ?? '').split('{').pop() ?? '').trim();
      const decls = m[2] ?? '';
      if (!/background(-color)?\s*:\s*var\(--color-(bg|surface-high)\)/.test(decls)) continue;
      if (/data-theme|:hover|:active|:focus|:disabled|\[data-|\.is-|\.on\b/.test(selector))
        continue;
      if (shellAllowed.has(selector)) continue;
      offenders.push(selector);
    }
    expect(offenders, `静态区块仍在用灰面：${offenders.join(' | ')}`).toEqual([]);
  });

  it('页面错误态统一为“重试”并接入统一组件', async () => {
    const pageDir = 'src/app/(app)';
    const files = await collectTsx(pageDir);
    for (const file of files) {
      const content = await read(file);
      expect(content, file).not.toContain('重新加载');
    }
    const kb = await read('src/app/(app)/knowledge-bases/knowledge_bases_client.tsx');
    const items = await read('src/app/(app)/knowledge-items/knowledge_items_client.tsx');
    const usage = await read('src/app/(app)/usage/usage_client.tsx');
    const ai = await read('src/app/(app)/ai-services/ai_services_client.tsx');
    for (const content of [kb, items, usage, ai]) {
      expect(content).toContain('PageErrorState');
    }
  });

  it('登录字段错误下沉到字段、限流有倒计时与恢复入口，退出支持全部设备', async () => {
    const login = await read('src/app/(auth)/login/login_form.tsx');
    expect(login).toContain('loginEmailError');
    expect(login).toContain('loginPasswordError');
    expect(login).toContain('loginCodeError');
    expect(login).toContain('rateLimitRemaining');
    expect(login).toContain('auth_notice');
    expect(login).toContain('variant="block"');
    expect(login).not.toContain('找回密码');
    expect(login).toContain('忘记密码');
    expect(login).not.toContain('flashMessage');
    expect(login).toContain('showToast(statusMessage');
    const page = await read('src/app/(auth)/login/page.tsx');
    expect(page).toContain('已安全退出登录');
    const shell = await read('src/components/shell/app_shell.tsx');
    expect(shell).toContain('/api/v1/auth/logout-all');
    expect(shell).toContain('退出全部设备');
    expect(shell).toContain('rail-logout');
    expect(shell).toContain('page-topbar');
    expect(shell).toContain('is-hidden');
    expect(shell).toContain('aria-modal');
    const detail = await read(
      'src/app/(app)/knowledge-bases/[id]/knowledge_base_detail_client.tsx',
    );
    expect(detail).toContain('NoticeStrip');
  });

  it('保存失败只走单一内联载体，不再叠加同义 Toast', async () => {
    const site = await read('src/app/(app)/admin/site-config/site_config_client.tsx');
    expect(site).not.toContain("showToast('保存失败，请检查填写内容后重试'");
    expect(site).not.toContain("showToast('Logo 上传失败'");
    const chat = await read('src/app/(app)/chat/[id]/chat_client.tsx');
    expect(chat).not.toContain('streamErrorToast');
  });
});

describe('第二轮反馈整改：单一载体与字段关联', () => {
  it('知识库导入的校验与门禁写入字段/行内错误，并关联控件', async () => {
    const importPage = await read(
      'src/app/(app)/knowledge-bases/[id]/import/knowledge_base_import_client.tsx',
    );
    expect(importPage).toContain('fgiLocalError');
    expect(importPage).toContain('aria-describedby={localError ?');
    expect(importPage).toContain('fgi-row-error');
    expect(importPage).toContain('fgiLinksError');
    expect(importPage).toContain('fgiCustomError');
    expect(importPage).not.toContain("showToast('文件仍在上传中，请稍候'");
    expect(importPage).not.toContain("showToast('请先上传文件'");
    expect(importPage).not.toContain("showToast('重复文件已全部跳过，未导入'");
    expect(importPage).not.toContain("showToast('已达到最大文件数量'");
    expect(importPage).not.toContain("showToast('单次最多导入 5 个文件'");
    expect(importPage).toContain('重试');
    // 数量上限只由拖拽区状态承载，不再写入内联错误条（避免同屏两处播报）。
    expect(importPage).not.toContain("setLocalError('已达到最大文件数量')");
    expect(importPage).not.toContain('本次仅保留前');
    expect(importPage).toContain('已达 5 个文件上限');
    expect(importPage).toContain('aria-disabled={sources.length >= 5}');
    expect(importPage).toContain('allFailed');
    const importLib = await read('src/lib/ui/kb_import.ts');
    expect(importLib).toContain('全部重试');
  });

  it('知识库列表与详情的动作失败使用常驻错误条，不再叠加 Toast', async () => {
    const list = await read('src/app/(app)/knowledge-bases/knowledge_bases_client.tsx');
    expect(list).toContain('listActionError');
    expect(list).toContain('kb-action-error');
    expect(list).not.toContain(
      'showToast(`已移入回收站 ${succeeded.length} 个，${failed.length} 个失败`',
    );
    expect(list).not.toContain("showToast('批量删除失败，请稍后重试', 'error'");
    expect(list).not.toContain("'恢复失败，请稍后在数据与备份中重试'");
    // 删除结果只由撤销条播报，不再追加同义成功 Toast。
    expect(list).not.toContain("showToast('已移入回收站，可撤销恢复'");
    expect(list).not.toContain('showToast(`已移入回收站 ${succeeded.length} 个知识库`');
    // 部分失败后重新拉取需剔除已成功项，避免陈旧响应把已删项带回列表。
    expect(list).toContain('await loadList(query.trim());');

    const detail = await read(
      'src/app/(app)/knowledge-bases/[id]/knowledge_base_detail_client.tsx',
    );
    expect(detail).toContain('docActionError');
    expect(detail).not.toContain("showToast(getApiErrorMessage(error), 'error')");
    expect(detail).not.toContain("showToast('该资料已被删除', 'error')");
  });

  it('数据与备份的导入失败只保留确认弹窗错误，开关不再弹提示', async () => {
    const data = await read('src/app/(app)/settings/data/settings_data_client.tsx');
    expect(data).toContain('importConfirmError');
    expect(data).not.toContain('setImportConfirmError(message);\n        setBackupError(message);');
    expect(data).not.toContain("showToast(next ? '导出备份时将包含回收站'");
  });

  it('模型服务的启停、删除、绑定失败走单一常驻消息', async () => {
    const ai = await read('src/app/(app)/ai-services/ai_services_client.tsx');
    expect(ai).toContain('fgAiBindingError');
    expect(ai).not.toContain("showToast(`停用被阻止：${message}`, 'error')");
    expect(ai).not.toContain("showToast(`删除被阻止：${message}`, 'error')");
    expect(ai).not.toContain("showToast(message, 'error');");
    expect(ai).not.toContain("showToast('请先保存服务并添加模型后再检查连接', 'info')");
  });

  it('用量与重建索引不再用 Toast 承载未开放或门禁说明', async () => {
    const usage = await read('src/app/(app)/usage/usage_client.tsx');
    // 用量页只做只读统计，任何“未开放/暂不支持”的说明都在页面内呈现，
    // 不再靠 Toast 播报。
    expect(usage).not.toContain('useToast');
    expect(usage).toContain('每日活动');
    expect(usage).toContain('请求明细');

    const reindex = await read(
      'src/app/(app)/knowledge-items/[id]/reindex/knowledge_item_reindex_client.tsx',
    );
    expect(reindex).toContain('optionNotice');
    expect(reindex).toContain('submitError');
    expect(reindex).not.toContain("showToast('该参数暂未开放");
    expect(reindex).not.toContain("showToast('资料正在处理中，暂不可重新处理', 'error')");
  });

  it('资料管理门禁与分块编辑失败使用内联说明，对话反馈失败落在消息内', async () => {
    const items = await read('src/app/(app)/knowledge-items/knowledge_items_client.tsx');
    expect(items).toContain('gateNotice');
    expect(items).not.toContain("showToast('请先创建知识库，再导入资料', 'warning')");

    const itemDetail = await read(
      'src/app/(app)/knowledge-items/[id]/knowledge_item_detail_client.tsx',
    );
    expect(itemDetail).toContain('chunkNotice');
    expect(itemDetail).not.toContain("showToast('数据索引中，暂不可编辑', 'error')");
    expect(itemDetail).not.toContain("showToast('插入分块暂未开放', 'info')");

    const chat = await read('src/app/(app)/chat/[id]/chat_client.tsx');
    expect(chat).toContain('chat-feedback-error');
    expect(chat).not.toContain(
      "showToast(getApiErrorMessage(error, '提交反馈失败，请稍后重试'), 'error')",
    );
  });

  it('禁用态统一使用中性灰令牌，不再出现白字压浅蓝', async () => {
    const css = await read('src/app/globals.css');
    expect(css).toContain('--color-disabled-bg');
    expect(css).toContain('--color-disabled-text');
    expect(css).not.toContain('#b9cdf8');
    const authCss = await read('src/app/(auth)/auth.module.css');
    expect(authCss).toContain('var(--color-disabled-bg)');
    expect(authCss).toContain('formAlertBlock');
  });

  it('动作错误条按内容收缩，未开放说明使用中性提示而非告警色', async () => {
    const css = await read('src/app/globals.css');
    const bannerRule = css.slice(css.indexOf('.kb-action-error {'));
    const bannerBlock = bannerRule.slice(0, bannerRule.indexOf('}'));
    expect(bannerBlock).toContain('width: fit-content');
    expect(bannerBlock).toContain('max-width: 100%');

    expect(css).toContain('.ri-param-notice');
    const noticeBlock = css
      .slice(css.indexOf('.ri-param-notice {'))
      .slice(0, css.slice(css.indexOf('.ri-param-notice {')).indexOf('}') + 1);
    expect(noticeBlock).not.toContain('--color-danger');

    const reindex = await read(
      'src/app/(app)/knowledge-items/[id]/reindex/knowledge_item_reindex_client.tsx',
    );
    expect(reindex).toContain('ri-param-notice');
  });

  it('模型绑定保存失败落在对应角色行内，不再用区块级共用错误条', async () => {
    const ai = await read('src/app/(app)/ai-services/ai_services_client.tsx');
    expect(ai).toContain('setBindingError({ key, message:');
    expect(ai).toContain('const roleError = bindingError?.key === bindingKey');
    expect(ai).toContain("aria-describedby={roleError ? 'fgAiBindingError' : undefined}");
    expect(ai).toContain('className="kb-action-error fg-ai-binderror"');
    expect(ai).not.toContain('aria-describedby={bindingError ?');
  });

  it('未定价模型在用量页给出去配置的入口，而不是只提示失败', async () => {
    const usage = await read('src/app/(app)/usage/usage_client.tsx');
    expect(usage).toContain('fg-usage-unpriced');
    expect(usage).toContain('/ai-services?model=');
    expect(usage).not.toContain('useToast');
  });

  it('认证错误红统一为 --auth-danger，且不再引用不存在的设计令牌', async () => {
    const css = await read('src/app/globals.css');
    expect(css).toContain('--auth-danger: #b42318');
    expect(css).not.toContain('--color-surface-muted');
    expect(css).not.toContain('--color-text-secondary');

    const authCss = await read('src/app/(auth)/auth.module.css');
    expect(authCss).toContain('var(--auth-danger)');

    const kbList = await read('src/app/(app)/knowledge-bases/knowledge_bases_client.tsx');
    expect(kbList).not.toContain('--color-surface-muted');
    expect(kbList).not.toContain('--color-text-secondary');
  });
});
