import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * 对话页可见状态守卫：
 * 1) 新建会话的默认名必须带创建时刻，避免侧栏出现多个完全相同的「新对话」；
 * 2) 输入区信息架构只保留 ＋ / 模型 / 发送，附件卡在卡外上方，浮窗内容与空态可读。
 */
// 这些用例需要一台已建好账号与数据的实例；CI 不提供浏览器可用的实例时跳过，
// 本机验收用 BRAND_CHECK_BASE_URL=http://127.0.0.1:3122 显式开启。
const BASE = process.env.BRAND_CHECK_BASE_URL ?? 'http://127.0.0.1:3122';
test.skip(
  !process.env.BRAND_CHECK_BASE_URL,
  '未设置 BRAND_CHECK_BASE_URL：跳过需要真实实例与账号的界面验收',
);

test.use({
  launchOptions: process.env.BRAND_CHECK_CHROMIUM
    ? { executablePath: process.env.BRAND_CHECK_CHROMIUM }
    : undefined,
});

async function login(page: Page): Promise<void> {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('#loginEmail', 'feedback.admin@local.test');
  await page.fill('#loginPassword', 'Local-Acceptance-Pass-2026');
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 });
  await page.waitForLoadState('networkidle');
}

test('侧栏会话标题必须可区分，不得出现重复', async ({ page }) => {
  await login(page);
  const titles = await page.evaluate(() =>
    [...document.querySelectorAll('a[href^="/chat/"]')].map((node) =>
      (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
    ),
  );
  expect(titles.length, '侧栏没有任何会话').toBeGreaterThan(0);
  const duplicated = titles.filter((title, index) => titles.indexOf(title) !== index);
  // 同名会话会让用户无法判断点进哪个；默认名必须带可区分信息或首问摘要。
  expect(duplicated, `侧栏存在重复会话名：${duplicated.join(' / ')}`).toEqual([]);
});

test('输入区只保留 ＋ / 模型 / 发送，且模型显示真实模型名', async ({ page }) => {
  await login(page);
  await page.waitForTimeout(2000);

  const tools = await page.evaluate(() =>
    [...document.querySelectorAll('.chat-toolbar > button')].map((node) => ({
      label: (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
      aria: node.getAttribute('aria-label') ?? '',
      active: node.classList.contains('is-active'),
      classes: node.className,
    })),
  );
  // 2026-12-26 信息架构：卡内工具行只保留 ＋、模型、发送，其余能力收进 ＋ 面板。
  expect(tools.length, '输入区工具行应只有三个控件').toBe(3);
  expect(
    tools.some((item) => item.classes.includes('chat-plus')),
    '缺少 ＋ 资料入口',
  ).toBe(true);
  const model = tools.find((item) => item.classes.includes('chat-model-pill'));
  expect(model, '缺少模型控件').toBeTruthy();
  // 模型控件必须显示真实模型名或「未配置模型」，不得出现无依据的档位词。
  expect((model?.label ?? '').length, '模型控件应显示真实模型名').toBeGreaterThan(0);
  for (const banned of ['快速', '专家', '进阶', '均衡', '深度']) {
    expect(model?.label ?? '', `模型控件不得出现无数据支撑的档位词「${banned}」`).not.toContain(
      banned,
    );
  }
  if (model && !(model.label ?? '').includes('未配置')) {
    expect(model.active, '已绑定模型但模型控件没有选中态').toBe(true);
  }
  expect(
    tools.some((item) => item.classes.includes('chat-send')),
    '缺少发送控件',
  ).toBe(true);

  // 附件轨道必须在输入卡片之外（卡片上方独立一行），且与卡片同属 composer-stack。
  const trackOutside = await page.evaluate(() => {
    const stack = document.querySelector('.composer-stack');
    if (!stack) return null;
    const track = stack.querySelector('.cmp-files');
    const card = stack.querySelector('.chat-input-card, .composer-float');
    if (!track || !card) return 'absent';
    const before = Boolean(track.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING);
    return track.parentElement === card.parentElement && before;
  });
  expect(
    trackOutside === null || trackOutside === 'absent' || trackOutside,
    '附件轨道必须位于输入卡片之外且在卡片之前',
  ).toBe(true);

  // ＋ 面板只保留两项（会话页可选第三项「长期记忆」），不得残留分组标题与旧资料多选。
  await page.click('.chat-toolbar .chat-plus');
  const plus = await page.evaluate(() => {
    const pop = document.querySelector('.cmp-pop');
    const trigger = document.querySelector('.chat-toolbar .chat-plus');
    if (!pop) return null;
    const popRect = pop.getBoundingClientRect();
    const triggerRect = trigger?.getBoundingClientRect();
    return {
      leftGap: triggerRect ? Math.round(Math.abs(popRect.left - triggerRect.left)) : null,
      bottomGap: triggerRect ? Math.round(triggerRect.top - popRect.bottom) : null,
      items: [...pop.querySelectorAll('.cmp-item')].map((node) =>
        (node.textContent ?? '').replace(/\s+/g, ' ').trim(),
      ),
      caption: (pop.querySelector('.cmp-pop-caption')?.textContent ?? '').trim(),
      hasDividerText: (pop.textContent ?? '').includes('关联已索引资料'),
      width: pop.getBoundingClientRect().width,
    };
  });
  expect(plus, '＋ 面板未展开').toBeTruthy();
  expect(
    plus?.items.some((text) => text.includes('上传文件或图片')),
    '缺少上传入口',
  ).toBe(true);
  expect(
    plus?.items.some((text) => text.includes('选择知识库')),
    '缺少知识库入口',
  ).toBe(true);
  // 主级顶部与豆包一致有一行说明「添加」；知识库列表内仍不得出现分组标题。
  expect(plus?.caption, '＋ 面板顶部说明应为「添加」').toBe('添加');
  expect(plus?.hasDividerText, '＋ 面板不应残留「关联已索引资料」').toBe(false);
  expect(plus?.width ?? 0, '＋ 面板宽度应贴合内容').toBeLessThanOrEqual(240);
  // 浮窗锚点是 ＋ 按钮本身，不是输入卡：左缘对齐，底部紧贴按钮上方。
  expect(plus?.leftGap ?? 999, '＋ 面板左缘应与 ＋ 按钮对齐').toBeLessThanOrEqual(2);
  expect(plus?.bottomGap ?? 999, '＋ 面板应紧贴 ＋ 按钮上方').toBeLessThanOrEqual(12);

  // 二级：知识库用面板内替换 + 复选，不再右浮出另一个面板。
  await page.click('.cmp-pop .cmp-item:nth-child(2)');
  const sub = await page.evaluate(() => {
    const pop = document.querySelector('.cmp-pop');
    if (!pop) return null;
    return {
      isSub: pop.classList.contains('is-sub'),
      hasBack: pop.querySelector('.cmp-sub-back') !== null,
      checks: pop.querySelectorAll('.cmp-check').length,
      pops: document.querySelectorAll('.cmp-pop').length,
    };
  });
  expect(sub?.isSub, '知识库应是面板内二级').toBe(true);
  expect(sub?.hasBack, '二级缺少返回行').toBe(true);
  expect(sub?.pops, '不应出现第二个浮窗').toBe(1);

  // 模型面板：模型列表 + 添加模型入口，条目右侧为选中勾。
  await page.keyboard.press('Escape');
  await page.click('.chat-toolbar .chat-model-pill');
  const modelPop = await page.evaluate(() => {
    const pop = document.querySelector('.cmp-pop.is-model');
    const trigger = document.querySelector('.chat-toolbar .chat-model-pill');
    const send = document.querySelector('.chat-toolbar .chat-send');
    if (!pop) return null;
    const popRect = pop.getBoundingClientRect();
    const triggerRect = trigger?.getBoundingClientRect();
    const sendRect = send?.getBoundingClientRect();
    return {
      rightGap: sendRect ? Math.round(Math.abs(popRect.right - sendRect.right)) : null,
      bottomGap: triggerRect ? Math.round(triggerRect.top - popRect.bottom) : null,
      hasAdd: (pop.textContent ?? '').includes('添加模型'),
      addHref: pop.querySelector('a[href="/ai-services"]')?.getAttribute('href') ?? '',
      hasEmpty: pop.querySelector('.cmp-empty') !== null,
      items: pop.querySelectorAll('[role="menuitemradio"]').length,
    };
  });
  expect(modelPop, '模型面板未展开').toBeTruthy();
  expect(modelPop?.hasAdd, '模型面板缺少「添加模型」入口').toBe(true);
  expect(modelPop?.addHref, '「添加模型」应跳到服务商页面').toBe('/ai-services');
  // 有模型时出现单选条目；没有模型时必须出现空态引导，而不是空白面板。
  expect((modelPop?.items ?? 0) > 0 || modelPop?.hasEmpty, '模型面板既没有模型也没有空态').toBe(
    true,
  );
  // 推理强度：有模型时底部必须有一行「推理强度」，展开是豆包同款五档，浮层贴该行上方。
  if ((modelPop?.items ?? 0) > 0) {
    const effortRow = page.locator('.cmp-pop.is-model .cmp-item.is-effort');
    await expect(effortRow).toHaveCount(1);
    await expect(effortRow).toContainText('推理强度');
    await effortRow.click();
    const effortPop = await page.evaluate(() => {
      const pop = document.querySelector('.cmp-pop.is-model .cmp-effort-pop');
      const row = document.querySelector('.cmp-pop.is-model .cmp-item.is-effort');
      if (!pop || !row) return null;
      const labels = [...pop.querySelectorAll('[role="menuitemradio"]')].map((el) =>
        (el.textContent ?? '').trim(),
      );
      return {
        labels,
        gap: Math.round(row.getBoundingClientRect().top - pop.getBoundingClientRect().bottom),
      };
    });
    expect(effortPop, '推理强度浮层未展开').toBeTruthy();
    expect(effortPop?.labels, '推理强度应为五档').toEqual(['低', '中', '高', '极高', '最高']);
    expect(effortPop?.gap ?? 99, '推理强度浮层应贴在该行上方').toBeLessThanOrEqual(6);
    await page.keyboard.press('Escape');
  }

  // 位置：右缘与发送按钮（= 模型胶囊右邻）对齐，底部紧贴模型胶囊上沿，不悬在输入卡顶部。
  expect(modelPop?.rightGap ?? 999, '模型面板右缘应与发送按钮右缘对齐').toBeLessThanOrEqual(2);
  expect(modelPop?.bottomGap ?? 999, '模型面板应紧贴模型控件上方').toBeLessThanOrEqual(12);
  expect(modelPop?.bottomGap ?? -999, '模型面板不得压住模型控件').toBeGreaterThanOrEqual(-1);
});
