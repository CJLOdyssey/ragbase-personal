/**
 * 页面锚层（L2）状态触发表。
 *
 * 每个 screens.json 里的 trigger 名都在这里对应一个函数：
 *   async ({ page, baseUrl, entry }) => void
 * 采集脚本负责先导航到 entry.route（已登录态），再调用对应触发做交互，
 * 最后等画面稳定并截图。trigger 只做「真实用户会做的点击/输入」，不往 DOM 塞假数据。
 */

async function settle(page, timeout = 120) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForTimeout(timeout);
}

async function clickPlus(page) {
  await page.locator('button[aria-label^="添加文件或选择知识库"]').first().click();
  await page.locator('.cmp-pop').first().waitFor({ state: 'visible', timeout: 8000 });
  await settle(page);
}

async function clickModelPill(page) {
  await page
    .locator('button[aria-label^="当前模型："], button[aria-label^="当前模型"]')
    .first()
    .click();
  await page.locator('.cmp-pop.is-model').first().waitFor({ state: 'visible', timeout: 8000 });
  await settle(page);
}

async function openKnowledgeBaseSubmenu(page) {
  await clickPlus(page);
  await page
    .getByRole('menuitem', { name: /选择知识库/ })
    .first()
    .click();
  await page.locator('.cmp-pop.is-sub').first().waitFor({ state: 'visible', timeout: 8000 });
  await settle(page);
}

async function openKnowledgeBaseMoreMenu(page) {
  // 卡片右上角「更多操作」只在 hover / focus-within 时出现（CSS display:none → grid）。
  await page.locator('.fg-kb-card').filter({ hasText: '产品手册' }).first().hover();
  await page.locator('button[aria-label="更多操作：产品手册"]').first().click();
  await page.locator('.kb-context-menu').first().waitFor({ state: 'visible', timeout: 8000 });
  await settle(page);
}

async function openDocMoreMenu(page) {
  await page.locator('button[aria-label^="更多操作："]').first().click();
  await page.locator('[role="menu"]').first().waitFor({ state: 'visible', timeout: 8000 });
  await settle(page);
}

export const triggers = {
  /** 默认态：无交互，采集脚本只做路由导航。 */
  default: async ({ page }) => {
    await settle(page, 250);
  },

  // ── 首页（输入区浮层） ────────────────────────────────────────────────
  home_plus_menu: async ({ page }) => {
    await clickPlus(page);
  },
  home_kb_menu: async ({ page }) => {
    await openKnowledgeBaseSubmenu(page);
  },
  home_model_menu: async ({ page }) => {
    await clickModelPill(page);
  },

  // ── 会话页 ────────────────────────────────────────────────────────────
  chat_plus_menu: async ({ page }) => {
    await clickPlus(page);
  },
  chat_model_menu: async ({ page }) => {
    await clickModelPill(page);
  },
  chat_sources_modal: async ({ page }) => {
    const token = page.locator('button[aria-label^="查看第 1 条参考资料"]').first();
    if ((await token.count()) > 0) {
      await token.click();
    } else {
      await page.locator('.source-item').first().click();
    }
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },
  chat_memory_modal: async ({ page }) => {
    await clickPlus(page);
    await page
      .getByRole('menuitem', { name: /长期记忆/ })
      .first()
      .click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },

  // ── 知识库列表 ────────────────────────────────────────────────────────
  kb_list_search_empty: async ({ page }) => {
    const search = page.locator('input[aria-label="搜索知识库"]').first();
    await search.fill('不存在的关键词 zzz');
    await page.waitForTimeout(600);
    await settle(page);
  },
  kb_list_batch_mode: async ({ page }) => {
    await page.getByText('批量管理').first().click();
    await page.locator('button[aria-label="选择 产品手册"]').first().click();
    await page.waitForTimeout(250);
    await settle(page);
  },
  kb_list_create_modal: async ({ page }) => {
    const create = page
      .locator('.fg-kb-head button, .fg-kb-topbar button')
      .filter({ hasText: '新建' })
      .first();
    await create.click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },
  kb_list_more_menu: async ({ page }) => {
    await openKnowledgeBaseMoreMenu(page);
  },
  kb_list_delete_confirm: async ({ page }) => {
    await openKnowledgeBaseMoreMenu(page);
    await page
      .locator('.kb-context-menu [role="menuitem"]')
      .filter({ hasText: '删除' })
      .first()
      .click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },

  // ── 知识库详情 ────────────────────────────────────────────────────────
  kb_detail_doc_more_menu: async ({ page }) => {
    await openDocMoreMenu(page);
  },
  kb_detail_rename_modal: async ({ page }) => {
    await openDocMoreMenu(page);
    await page
      .getByRole('menuitem', { name: /重命名/ })
      .first()
      .click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },
  kb_detail_edit_info_modal: async ({ page }) => {
    await page.locator('button[aria-label="编辑知识库信息"]').first().click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },
  kb_detail_search_results: async ({ page }) => {
    await page
      .getByRole('tab', { name: /搜索测试/ })
      .first()
      .click();
    const input = page.locator('textarea').first();
    await input.fill('如何导入资料');
    await page
      .getByRole('button', { name: /^测试$/ })
      .first()
      .click();
    await page
      .locator('.fg-kb-search-result, .kb-test-result')
      .first()
      .waitFor({ state: 'visible', timeout: 15000 })
      .catch(() => {});
    await page.waitForTimeout(1200);
    await settle(page);
  },
  kb_detail_search_empty: async ({ page }) => {
    await page
      .getByRole('tab', { name: /搜索测试/ })
      .first()
      .click();
    const input = page.locator('textarea').first();
    await input.fill('量子纠缠火箭发动机');
    await page
      .getByRole('button', { name: /^测试$/ })
      .first()
      .click();
    await page.waitForTimeout(1500);
    await settle(page);
  },

  // ── 模型服务 ──────────────────────────────────────────────────────────
  ai_services_add_model_modal: async ({ page }) => {
    let add = page.locator('button[aria-label="添加模型"]:visible').first();
    if ((await add.count()) === 0) {
      // 手机端默认只列服务商，进入服务详情后才出现「添加模型」。
      await page.getByText('DeepSeek 主账号').first().click();
      add = page.locator('button[aria-label="添加模型"]:visible').first();
    }
    await add.click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },
  ai_services_default_models: async ({ page }) => {
    await page
      .locator('#fgAiNavDefault, [data-nav="default"]')
      .first()
      .click()
      .catch(async () => {
        await page
          .getByText(/默认模型/)
          .first()
          .click();
      });
    await settle(page, 400);
  },

  // ── 设置 / 数据 ───────────────────────────────────────────────────────
  settings_data_clear_trash_confirm: async ({ page }) => {
    const clear = page.getByRole('button', { name: /清空/ }).first();
    await clear.click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },
  settings_data_export_modal: async ({ page }) => {
    const exportBtn = page.getByRole('button', { name: /导出加密备份/ }).first();
    await exportBtn.click();
    await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },

  // ── 通用外壳 ──────────────────────────────────────────────────────────
  shell_user_menu: async ({ page }) => {
    // 手机端侧栏收在抽屉里，先从顶栏打开导航。
    const opener = page.locator('button[aria-label="打开导航"]:visible').first();
    if ((await opener.count()) > 0) {
      await opener.click();
      await page.waitForTimeout(250);
    }
    await page.locator('button[title="账户菜单"]').first().click();
    await page.locator('.user-menu').first().waitFor({ state: 'visible', timeout: 8000 });
    await settle(page);
  },
};

export default triggers;
