import { chromium } from 'playwright';

const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const file =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html';
const pvBase = file + '?pv=about-legal';
const browser = await chromium.launch({ executablePath: exe, headless: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));
};
const rgbLum = (s) => {
  const m = String(s).match(/[\d.]+/g) || [];
  const a = m
    .slice(0, 3)
    .map(Number)
    .map((v) => v / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
const contrast = (a, b) => {
  const l1 = rgbLum(a),
    l2 = rgbLum(b);
  return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2);
};
async function open(route, viewport = { width: 1440, height: 900 }, opts = {}) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    reducedMotion: opts.reducedMotion || 'no-preference',
  });
  if (opts.dark)
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('ragbase.theme', 'dark');
      } catch {}
    });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  await page.goto((opts.plain ? file : pvBase) + route);
  await page.waitForTimeout(480);
  return { ctx, page, errs };
}

// ===== 1. 关于页桌面基础 =====
{
  const { ctx, page, errs } = await open('#/about');
  check('about/desktop: no page errors', errs.length === 0, errs.join(';'));
  const a = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const qa = (s) => [...document.querySelectorAll(s)];
    const links = qa('.rb-about-linkrow').map((e) => ({
      href: e.getAttribute('href'),
      target: e.getAttribute('target'),
      rel: e.getAttribute('rel'),
      title: e.querySelector('b')?.textContent.trim(),
      desc: e.querySelector('small')?.textContent.trim(),
    }));
    return {
      topbar: q('main#main-content > .page-topbar')?.innerText.replace(/\s+/g, ' ').trim() || '',
      h1s: qa('h1').map((e) => e.textContent.trim()),
      h1: q('.rb-about-headtext h1')?.textContent.trim() || '',
      sub: q('.rb-about-sub')?.textContent.trim() || '',
      cards: qa('.rb-about-cardhead h2').map((e) => e.textContent.trim()),
      rows: qa('.rb-about-row').map((e) => [
        e.querySelector('dt')?.textContent.trim(),
        e.querySelector('dd')?.textContent.trim(),
      ]),
      version: q('.rb-about-ver')?.textContent.trim() || '',
      appVersion: window.RB_APP_INFO?.version || '',
      tag: q('.rb-about-tag')?.textContent.trim() || '',
      links,
      support: qa('.rb-about-srow').map((e) => [
        e.children[0]?.textContent.trim(),
        e.children[1]?.textContent.trim(),
      ]),
      mail: q('a[href^="mailto:"]')?.getAttribute('href') || '',
      logo: !!q('.rb-about-logotile svg, .rb-about-logotile img'),
      backBtn: q('.rb-about-backbtn')?.innerText.trim() || '',
      topBack: q('.page-topbar .rb-personal-back')?.getAttribute('aria-label') || '',
      bottomBackCount: qa('.rb-about-actions, .rb-about-backbtn').length,
      body: q('.rb-about-page')?.innerText || '',
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check('about/desktop: topbar keeps 关于与协议', a.topbar.includes('关于与协议'), a.topbar);
  check(
    'about/desktop: single h1 关于 RagBase',
    a.h1s.length === 1 && a.h1 === '关于 RagBase',
    JSON.stringify(a.h1s),
  );
  check(
    'about/desktop: version is 7.0.0 and matches app version',
    a.version === '7.0.0' && a.version === a.appVersion,
    a.version + '/' + a.appVersion,
  );
  check(
    'about/desktop: old v0.1.0 / 企业级知识库 copy removed',
    !a.body.includes('v0.1.0') && !a.body.includes('企业级知识库'),
    a.body.slice(0, 120),
  );
  check(
    'about/desktop: four sections in order',
    a.cards.join('|') === '产品信息|能力与限制|协议与政策|支持与反馈',
    a.cards.join('|'),
  );
  check('about/desktop: edition tag 个人版', a.tag === '个人版', a.tag);
  check(
    'about/desktop: privacy + terms rows',
    a.links.length === 2 &&
      a.links[0].href === '#/privacy' &&
      a.links[0].title === '隐私政策' &&
      a.links[1].href === '#/terms' &&
      a.links[1].title === '用户协议',
    JSON.stringify(a.links),
  );
  check(
    'about/desktop: default links are internal (no target)',
    a.links.every((l) => !l.target),
    JSON.stringify(a.links.map((l) => l.target)),
  );
  check(
    'about/desktop: support email + ICP + operator',
    a.mail === 'mailto:support@odopen.top' &&
      a.body.includes('support@odopen.top') &&
      a.body.includes('湘ICP备2026028528号-1') &&
      a.body.includes('RagBase（个人运营者）'),
    JSON.stringify(a.support),
  );
  check('about/desktop: product logo rendered', a.logo);
  check(
    'about/desktop: only topbar back remains (no bottom 返回对话)',
    a.topBack === '返回' && a.bottomBackCount === 0 && !a.body.includes('返回对话'),
    JSON.stringify({ topBack: a.topBack, bottomBackCount: a.bottomBackCount }),
  );
  check('about/desktop: no horizontal overflow', !a.overflow);
  // 关于页内容较长：须可在应用壳内滚动到底，末尾卡片可达
  await page.mouse.move(1000, 520);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(320);
  const sc = await page.evaluate(() => {
    const panel = document.querySelector('.page-shell__panel');
    const cards = [...document.querySelectorAll('.rb-about-card')];
    const last = cards[cards.length - 1].getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    return {
      ov: getComputedStyle(panel).overflowY,
      st: Math.round(panel.scrollTop),
      max: Math.round(panel.scrollHeight - panel.clientHeight),
      lastBottom: Math.round(last.bottom),
      panelBottom: Math.round(pr.bottom),
    };
  });
  check(
    'about/desktop: panel scrolls to reach bottom content',
    sc.ov === 'auto' && sc.st > 180 && sc.st === sc.max,
    JSON.stringify(sc),
  );
  check(
    'about/desktop: last card reachable inside panel viewport',
    sc.lastBottom <= sc.panelBottom + 1,
    JSON.stringify(sc),
  );
  // 回到顶部再点击隐私政策
  await page.evaluate(() => {
    document.querySelector('.page-shell__panel').scrollTop = 0;
  });
  await page.waitForTimeout(120);

  // 点击隐私政策可进入站内法律页
  await page.click('.rb-about-linkrow');
  await page.waitForTimeout(520);
  const after = await page.evaluate(() => ({
    hash: location.hash,
    h1: document.querySelector('.rb-legal h1')?.textContent.trim(),
    back: document.querySelector('.rb-legal-back')?.innerText.trim(),
  }));
  check(
    'about/desktop: privacy row navigates to #/privacy',
    after.hash === '#/privacy' && after.h1 === '隐私政策',
    JSON.stringify(after),
  );
  check('about/desktop: legal page back says 返回关于', after.back === '返回关于', after.back);
  await ctx.close();
}

// ===== 2. 隐私政策桌面（结构与目录交互） =====
{
  const { ctx, page, errs } = await open('#/privacy');
  check('privacy/desktop: no page errors', errs.length === 0, errs.join(';'));
  const p = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const qa = (s) => [...document.querySelectorAll(s)];
    const cs = (e) => getComputedStyle(e);
    return {
      h1s: qa('h1').map((e) => e.textContent.trim()),
      title: q('.rb-legal h1')?.textContent.trim(),
      brand: q('.rb-legal-brandname')?.textContent.trim(),
      brandHref: q('.rb-legal-brand')?.getAttribute('href'),
      backText: q('.rb-legal-back')?.innerText.trim(),
      backHref: q('.rb-legal-back')?.getAttribute('href'),
      eyebrow: q('.rb-legal-eyebrow')?.innerText.trim() || '',
      lead: q('.rb-legal-lead')?.textContent.trim() || '',
      meta: qa('.rb-legal-meta > div').map((e) => [
        e.querySelector('dt')?.textContent.trim(),
        e.querySelector('dd')?.textContent.trim(),
      ]),
      asideDisplay: cs(q('.rb-legal-aside')).display,
      tocDesktop: qa('.rb-legal-aside .rb-legal-toclink').length,
      detailsDisplay: cs(q('.rb-legal-tocm')).display,
      tocMobile: qa('.rb-legal-tocm .rb-legal-toclink').length,
      secIds: qa('.rb-doc-section').map((e) => e.id),
      secCount: qa('.rb-doc-section').length,
      h2s: qa('.rb-doc-section h2').map((e) => e.textContent.trim()),
      firstActive: q('.rb-legal-aside .rb-legal-toclink.is-active')?.textContent.trim() || '',
      activeAria:
        q('.rb-legal-aside .rb-legal-toclink.is-active')?.getAttribute('aria-current') || '',
      headerPos: cs(q('.rb-legal-header')).position,
      bodyText: q('.rb-legal-article')?.innerText || '',
      listStyle: cs(q('.rb-doc-section ul')).listStyleType,
      h2Tabindex: q('.rb-doc-section h2')?.getAttribute('tabindex'),
      footer: q('.rb-legal-footer')?.innerText.replace(/\s+/g, ' ').trim() || '',
      footLinks: qa('.rb-legal-footnav a').map((e) => [
        e.getAttribute('href'),
        e.textContent.trim(),
        e.getAttribute('aria-current'),
      ]),
      overflow: document.documentElement.scrollWidth > innerWidth,
      oldNotice: !!q('.public-doc-notice'),
    };
  });
  check(
    'privacy/desktop: H1 exactly 隐私政策',
    p.h1s.length === 1 && p.h1s[0] === '隐私政策',
    JSON.stringify(p.h1s),
  );
  check(
    'privacy/desktop: header brand + back (logged-in)',
    p.brand === 'RagBase' &&
      p.brandHref === '#/about' &&
      p.backText === '返回关于' &&
      p.backHref === '#/about',
    JSON.stringify({
      brand: p.brand,
      brandHref: p.brandHref,
      backText: p.backText,
      backHref: p.backHref,
    }),
  );
  check('privacy/desktop: eyebrow 合规与政策', p.eyebrow.includes('合规与政策'), p.eyebrow);
  check(
    'privacy/desktop: lead retained',
    p.lead.startsWith('我们重视你的个人信息与数据安全') && p.lead.length > 30,
    p.lead.slice(0, 40),
  );
  check(
    'privacy/desktop: meta rows version/effective/operator',
    JSON.stringify(p.meta) ===
      JSON.stringify([
        ['版本', 'v2.1'],
        ['生效日期', '2026-12-27'],
        ['运营方', 'RagBase（个人运营者）'],
      ]),
    JSON.stringify(p.meta),
  );
  check(
    'privacy/desktop: desktop TOC visible with 12 items',
    p.asideDisplay !== 'none' && p.tocDesktop === 12,
    String(p.tocDesktop),
  );
  check(
    'privacy/desktop: mobile TOC hidden on desktop',
    p.detailsDisplay === 'none' && p.tocMobile === 12,
    p.detailsDisplay,
  );
  check(
    'privacy/desktop: 12 sections unique ids',
    p.secCount === 12 && new Set(p.secIds).size === 12 && p.secIds[0] === 'sec-1',
    JSON.stringify(p.secIds),
  );
  check(
    'privacy/desktop: h2s numbered in order',
    p.h2s[0].startsWith('1. 总则与适用范围') && p.h2s[11].startsWith('12. 联系我们'),
    p.h2s.slice(0, 2).join('|'),
  );
  check(
    'privacy/desktop: first TOC item active + aria-current',
    p.firstActive.startsWith('1. ') && p.activeAria === 'location',
    p.firstActive + '/' + p.activeAria,
  );
  check('privacy/desktop: sticky header', p.headerPos === 'sticky', p.headerPos);
  check(
    'privacy/desktop: old notice replaced (no public-doc-notice)',
    !p.oldNotice && p.bodyText.includes('版本') && p.bodyText.includes('生效日期'),
  );
  check('privacy/desktop: bullet list markers restored', p.listStyle === 'disc', p.listStyle);
  check(
    'privacy/desktop: section headings programmatically focusable',
    p.h2Tabindex === '-1',
    String(p.h2Tabindex),
  );
  check(
    'privacy/desktop: legal copy preserved (personal info law + 12 sections)',
    p.bodyText.includes('中华人民共和国个人信息保护法') && p.bodyText.includes('12. 联系我们'),
  );
  check(
    'privacy/desktop: footer has brand/ICP/email + both policy links',
    p.footer.includes('© 2026 RagBase') &&
      p.footer.includes('湘ICP备2026028528号-1') &&
      p.footer.includes('support@odopen.top') &&
      p.footLinks.length === 2 &&
      p.footLinks[0][2] === 'page' &&
      p.footLinks[1][0] === '#/terms',
    JSON.stringify(p.footLinks),
  );
  check('privacy/desktop: no horizontal overflow', !p.overflow);

  // TOC 点击：跳转到第 4 节、hash 不被破坏、焦点移到标题
  const before = await page.evaluate(() => ({ y: scrollY, hash: location.hash }));
  await page.click('.rb-legal-aside .rb-legal-toclink[data-legal-target="sec-4"]');
  await page.waitForTimeout(900);
  const toc4 = await page.evaluate(() => {
    const active = document.querySelector('.rb-legal-aside .rb-legal-toclink.is-active');
    const h2 = document.querySelector('#sec-4 h2');
    return {
      y: Math.round(scrollY),
      hash: location.hash,
      active: active?.textContent.trim() || '',
      activeAria: active?.getAttribute('aria-current') || '',
      focusTag: document.activeElement?.tagName || '',
      focusText: document.activeElement?.textContent.trim() || '',
      h2Top: Math.round(h2.getBoundingClientRect().top),
      headerH: Math.round(
        document.querySelector('.rb-legal-header').getBoundingClientRect().height,
      ),
      headerTop: Math.round(document.querySelector('.rb-legal-header').getBoundingClientRect().top),
    };
  });
  check(
    'privacy/desktop: TOC click scrolls down',
    toc4.y > before.y + 200,
    JSON.stringify({ before, y: toc4.y }),
  );
  check(
    'privacy/desktop: TOC click does not change route hash',
    toc4.hash === '#/privacy',
    toc4.hash,
  );
  check(
    'privacy/desktop: TOC active follows clicked section',
    toc4.active.startsWith('4. ') && toc4.activeAria === 'location',
    toc4.active,
  );
  check(
    'privacy/desktop: TOC click focuses target heading',
    toc4.focusTag === 'H2' && toc4.focusText.startsWith('4. '),
    toc4.focusTag + '/' + toc4.focusText,
  );
  check(
    'privacy/desktop: section sits below sticky header on jump',
    toc4.h2Top >= toc4.headerH - 2 && toc4.h2Top <= toc4.headerH + 40,
    JSON.stringify({ top: toc4.h2Top, header: toc4.headerH }),
  );
  check(
    'privacy/desktop: sticky header stays at top while scrolled',
    toc4.headerTop === 0,
    String(toc4.headerTop),
  );

  // 滚到底：最后一节高亮；回到顶部
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(350);
  const bottom = await page.evaluate(() => ({
    active:
      document.querySelector('.rb-legal-aside .rb-legal-toclink.is-active')?.textContent.trim() ||
      '',
    topBtnVisible:
      !!document.querySelector('.rb-legal-topbtn') &&
      document.querySelector('.rb-legal-topbtn').getBoundingClientRect().bottom <= innerHeight + 2,
  }));
  check(
    'privacy/desktop: last section active at page bottom',
    bottom.active.startsWith('12. '),
    bottom.active,
  );
  check('privacy/desktop: back-to-top button reachable at bottom', bottom.topBtnVisible);
  await page.click('.rb-legal-topbtn');
  await page.waitForTimeout(900);
  const top = await page.evaluate(() => ({
    y: Math.round(scrollY),
    hash: location.hash,
    active:
      document.querySelector('.rb-legal-aside .rb-legal-toclink.is-active')?.textContent.trim() ||
      '',
    focusId: document.activeElement?.id || '',
  }));
  check(
    'privacy/desktop: back-to-top returns to top + keeps hash',
    top.y === 0 && top.hash === '#/privacy',
    JSON.stringify(top),
  );
  check(
    'privacy/desktop: back-to-top resets active to first + focuses title',
    top.active.startsWith('1. ') && top.focusId === 'rbLegalTitle',
    JSON.stringify(top),
  );
  await ctx.close();
}

// ===== 3. 用户协议桌面 =====
{
  const { ctx, page, errs } = await open('#/terms');
  const t = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    return {
      h1: q('.rb-legal h1')?.textContent.trim(),
      h1s: [...document.querySelectorAll('h1')].length,
      secCount: document.querySelectorAll('.rb-doc-section').length,
      first: q('.rb-doc-section h2')?.textContent.trim(),
      last: [...document.querySelectorAll('.rb-doc-section h2')].pop()?.textContent.trim(),
      meta: [...document.querySelectorAll('.rb-legal-meta > div')].map((e) =>
        e.innerText.replace(/\s+/g, ' ').trim(),
      ),
      current: q('.rb-legal-footnav a[aria-current="page"]')?.textContent.trim(),
      footer: q('.rb-legal-footer')?.innerText.replace(/\s+/g, ' ').trim(),
      body: q('.rb-legal-article')?.innerText || '',
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check('terms/desktop: no page errors', errs.length === 0, errs.join(';'));
  check(
    'terms/desktop: single H1 用户协议 + 13 sections',
    t.h1 === '用户协议' && t.h1s === 1 && t.secCount === 13,
    JSON.stringify({ h1: t.h1, h1s: t.h1s, secCount: t.secCount }),
  );
  check(
    'terms/desktop: first/last section correct',
    t.first.startsWith('1. 协议主体与接受') && t.last.startsWith('13. '),
    t.first + ' → ' + t.last,
  );
  check(
    'terms/desktop: meta shows v2.1 + 2026-12-27',
    t.meta.join('|').includes('v2.1') && t.meta.join('|').includes('2026-12-27'),
    t.meta.join('|'),
  );
  check('terms/desktop: footer current page is 用户协议', t.current === '用户协议', t.current);
  check(
    'terms/desktop: footer + content preserve ICP & terms copy',
    t.footer.includes('湘ICP备2026028528号-1') && t.body.includes('AI 生成内容'),
    '',
  );
  check('terms/desktop: no horizontal overflow', !t.overflow);
  await ctx.close();
}

// ===== 4. 移动端 390 =====
{
  const { ctx, page, errs } = await open('#/about', { width: 390, height: 844 });
  const a = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const r = (e) => e.getBoundingClientRect();
    return {
      h1: q('.rb-about-headtext h1')?.textContent.trim(),
      h1Size: getComputedStyle(q('.rb-about-headtext h1')).fontSize,
      pagePadL: getComputedStyle(q('.rb-about-page')).paddingLeft,
      pageLeft: r(q('.rb-about-page')).left,
      cardLeft: r(q('.rb-about-card')).left,
      cardRight: r(q('.rb-about-card')).right,
      topBack: q('.page-topbar .rb-personal-back')?.getAttribute('aria-label') || '',
      bottomBackCount: document.querySelectorAll('.rb-about-actions, .rb-about-backbtn').length,
      body: q('.rb-about-page')?.innerText || '',
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check('about/mobile: no page errors', errs.length === 0, errs.join(';'));
  check('about/mobile: no horizontal overflow', !a.overflow);
  check(
    'about/mobile: content has real gutters (not flush to screen)',
    a.cardLeft >= 12 && a.cardRight <= 378,
    JSON.stringify({ left: a.cardLeft, right: a.cardRight }),
  );
  check('about/mobile: h1 21px', a.h1Size === '21px', a.h1Size);
  check(
    'about/mobile: only topbar back remains (no bottom 返回对话)',
    a.topBack === '返回' && a.bottomBackCount === 0 && !a.body.includes('返回对话'),
    JSON.stringify({ topBack: a.topBack, bottomBackCount: a.bottomBackCount }),
  );
  await page.mouse.move(200, 500);
  await page.mouse.wheel(0, 1600);
  await page.waitForTimeout(300);
  const msc = await page.evaluate(() => {
    const panel = document.querySelector('.page-shell__panel');
    const cards = [...document.querySelectorAll('.rb-about-card')];
    const last = cards[cards.length - 1].getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    return {
      ov: getComputedStyle(panel).overflowY,
      st: Math.round(panel.scrollTop),
      max: Math.round(panel.scrollHeight - panel.clientHeight),
      lastBottom: Math.round(last.bottom),
      panelBottom: Math.round(pr.bottom),
    };
  });
  check(
    'about/mobile: content scrolls to bottom and last card is reachable',
    msc.ov === 'auto' &&
      msc.st > 200 &&
      msc.st === msc.max &&
      msc.lastBottom <= msc.panelBottom + 1,
    JSON.stringify(msc),
  );
  await ctx.close();

  const pm = await open('#/privacy', { width: 390, height: 844 });
  const p = await pm.page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const r = (e) => e.getBoundingClientRect();
    const cs = (e) => getComputedStyle(e);
    return {
      asideDisplay: cs(q('.rb-legal-aside')).display,
      detailsDisplay: cs(q('.rb-legal-tocm')).display,
      summaryText: q('.rb-legal-tocm summary')?.innerText.replace(/\s+/g, ' ').trim() || '',
      summaryH: r(q('.rb-legal-tocm summary')).height,
      backH: r(q('.rb-legal-back')).height,
      headerH: r(q('.rb-legal-header')).height,
      metaDir: cs(q('.rb-legal-meta')).gridTemplateColumns,
      footDotDisplay: cs(q('.rb-legal-footdot')).display,
      footerText: q('.rb-legal-footer')?.innerText.replace(/\s+/g, ' ').trim() || '',
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check('privacy/mobile: no page errors', pm.errs.length === 0, pm.errs.join(';'));
  check(
    'privacy/mobile: desktop aside hidden, mobile TOC visible',
    p.asideDisplay === 'none' && p.detailsDisplay === 'block',
    JSON.stringify({ aside: p.asideDisplay, details: p.detailsDisplay }),
  );
  check(
    'privacy/mobile: TOC summary shows 12 sections',
    p.summaryText.includes('本页目录') && p.summaryText.includes('12 节') && p.summaryH >= 44,
    p.summaryText + '/' + p.summaryH,
  );
  check(
    'privacy/mobile: back button 44px and header fits',
    p.backH >= 44 && p.headerH >= 56,
    p.backH + '/' + p.headerH,
  );
  check('privacy/mobile: meta stacked single column', p.metaDir.split(' ').length === 1, p.metaDir);
  check(
    'privacy/mobile: footer separators hidden, text not dangling',
    p.footDotDisplay === 'none' && !p.footerText.includes('·'),
    p.footerText,
  );
  check('privacy/mobile: no horizontal overflow', !p.overflow);

  // 展开目录 → 点击第 3 节 → 自动收起
  await pm.page.click('.rb-legal-tocm summary');
  await pm.page.waitForTimeout(180);
  const openState = await pm.page.evaluate(() => ({
    open: document.querySelector('.rb-legal-tocm').open,
    mobileLinks: [...document.querySelectorAll('.rb-legal-tocm .rb-legal-toclink')].filter(
      (e) => e.getBoundingClientRect().height > 0,
    ).length,
    hash: location.hash,
  }));
  check(
    'privacy/mobile: TOC opens with 12 visible links',
    openState.open && openState.mobileLinks === 12,
    JSON.stringify(openState),
  );
  await pm.page.click('.rb-legal-tocm .rb-legal-toclink[data-legal-target="sec-3"]');
  await pm.page.waitForTimeout(900);
  const clicked = await pm.page.evaluate(() => {
    const det = document.querySelector('.rb-legal-tocm');
    const h2 = document.querySelector('#sec-3 h2');
    return {
      open: det.open,
      hash: location.hash,
      y: Math.round(scrollY),
      focusTag: document.activeElement?.tagName || '',
      focusText: document.activeElement?.textContent.trim() || '',
      h2Top: Math.round(h2.getBoundingClientRect().top),
      headerH: Math.round(
        document.querySelector('.rb-legal-header').getBoundingClientRect().height,
      ),
    };
  });
  check(
    'privacy/mobile: TOC select closes panel + keeps hash',
    !clicked.open && clicked.hash === '#/privacy',
    JSON.stringify(clicked),
  );
  check(
    'privacy/mobile: TOC select scrolls to section 3 + focuses heading',
    clicked.y > 200 && clicked.focusTag === 'H2' && clicked.focusText.startsWith('3. '),
    JSON.stringify(clicked),
  );
  check(
    'privacy/mobile: target heading clears sticky header',
    clicked.h2Top >= clicked.headerH && clicked.h2Top <= clicked.headerH + 44,
    JSON.stringify(clicked),
  );
  await pm.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await pm.page.waitForTimeout(200);
  const topBtnH = await pm.page.evaluate(
    () => document.querySelector('.rb-legal-topbtn').getBoundingClientRect().height,
  );
  check(
    'privacy/mobile: back-to-top is full-width 44px touch target',
    topBtnH >= 44,
    String(topBtnH),
  );
  await pm.ctx.close();
}

// ===== 5. 320 窄屏 =====
{
  const { ctx, page, errs } = await open('#/privacy', { width: 320, height: 740 });
  const r = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: innerWidth,
    h1: document.querySelector('.rb-legal h1')?.textContent.trim(),
    brandW: Math.round(document.querySelector('.rb-legal-brandname').getBoundingClientRect().width),
    backRect: document.querySelector('.rb-legal-back').getBoundingClientRect().toJSON(),
    cardRight: Math.round(
      document.querySelector('.rb-legal-article').getBoundingClientRect().right,
    ),
  }));
  check('privacy/320: no page errors', errs.length === 0, errs.join(';'));
  check(
    'privacy/320: no horizontal overflow + content within viewport',
    r.sw === r.iw && r.cardRight <= 320,
    JSON.stringify(r),
  );
  check(
    'privacy/320: header brand + back both fit',
    r.brandW > 60 && r.backRect.right <= 320 && r.backRect.height >= 44,
    JSON.stringify(r),
  );

  await page.goto(file + '?pv=about-legal#/about');
  await page.waitForTimeout(400);
  const a = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: innerWidth,
    h1: document.querySelector('.rb-about-headtext h1')?.textContent.trim(),
  }));
  check(
    'about/320: no horizontal overflow',
    a.sw === a.iw && a.h1 === '关于 RagBase',
    JSON.stringify(a),
  );
  await ctx.close();
}

// ===== 6. 深色主题 =====
{
  const { ctx, page, errs } = await open('#/about', { width: 1440, height: 900 }, { dark: true });
  const a = await page.evaluate(() => {
    const cs = (s) => getComputedStyle(document.querySelector(s));
    return {
      theme: document.documentElement.dataset.theme,
      pageBg: cs('#app').backgroundColor,
      cardBg: cs('.rb-about-card').backgroundColor,
      h1Color: cs('.rb-about-headtext h1').color,
      mutedColor: cs('.rb-about-sub').color,
      bodyText: cs('.rb-about-row dd').color,
      linkHover: getComputedStyle(document.querySelector('.rb-about-linkrow')).color,
    };
  });
  check(
    'about/dark: theme applied + dark card',
    a.theme === 'dark' && rgbLum(a.cardBg) < 0.08,
    JSON.stringify(a),
  );
  check(
    'about/dark: heading / body / muted contrast >= 7 / 7 / 4.5',
    contrast(a.h1Color, a.cardBg) >= 7 &&
      contrast(a.bodyText, a.cardBg) >= 7 &&
      contrast(a.mutedColor, a.cardBg) >= 4.5,
    JSON.stringify({
      h1: contrast(a.h1Color, a.cardBg),
      body: contrast(a.bodyText, a.cardBg),
      muted: contrast(a.mutedColor, a.cardBg),
    }),
  );
  check('about/dark: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();

  const pd = await open('#/privacy', { width: 1440, height: 900 }, { dark: true });
  const p = await pd.page.evaluate(() => {
    const cs = (s) => getComputedStyle(document.querySelector(s));
    return {
      theme: document.documentElement.dataset.theme,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      appBg: cs('#app').backgroundColor,
      articleBg: cs('.rb-legal-article').backgroundColor,
      title: cs('.rb-legal-article h1').color,
      body: cs('.rb-doc-section p').color,
      muted: cs('.rb-legal-lead').color,
      tocActive: cs('.rb-legal-aside .rb-legal-toclink.is-active').color,
      tocActiveBg: cs('.rb-legal-aside .rb-legal-toclink.is-active').backgroundColor,
      metaBg: cs('.rb-legal-meta').backgroundColor,
      metaLabel: cs('.rb-legal-meta dt').color,
      footerBg: getComputedStyle(document.body).backgroundColor,
      footerLink: cs('.rb-legal-footlink').color,
      listStyle: cs('.rb-doc-section ul').listStyleType,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check(
    'privacy/dark: page + #app + article use dark surfaces (no forced white)',
    p.theme === 'dark' &&
      rgbLum(p.bodyBg) < 0.05 &&
      rgbLum(p.appBg) < 0.05 &&
      rgbLum(p.articleBg) < 0.08,
    JSON.stringify(p),
  );
  check(
    'privacy/dark: title/body contrast >= 7, muted/lead >= 4.5',
    contrast(p.title, p.articleBg) >= 7 &&
      contrast(p.body, p.articleBg) >= 7 &&
      contrast(p.muted, p.articleBg) >= 4.5,
    JSON.stringify({
      title: contrast(p.title, p.articleBg),
      body: contrast(p.body, p.articleBg),
      lead: contrast(p.muted, p.articleBg),
    }),
  );
  check(
    'privacy/dark: active TOC + meta + footer contrast >= 4.5',
    contrast(p.tocActive, p.tocActiveBg) >= 4.5 &&
      contrast(p.metaLabel, p.metaBg) >= 4.5 &&
      contrast(p.footerLink, p.footerBg) >= 4.5,
    JSON.stringify({
      toc: contrast(p.tocActive, p.tocActiveBg),
      meta: contrast(p.metaLabel, p.metaBg),
      footer: contrast(p.footerLink, p.footerBg),
    }),
  );
  check(
    'privacy/dark: bullets preserved + no overflow',
    p.listStyle === 'disc' && !p.overflow,
    p.listStyle,
  );
  check('privacy/dark: no page errors', pd.errs.length === 0, pd.errs.join(';'));
  await pd.ctx.close();
}

// ===== 7. 站点配置联动：品牌、备案、自定义协议地址、Logo、空 ICP =====
{
  const { ctx, page, errs } = await open('#/about', { width: 1440, height: 900 }, { plain: true });
  const customLogo =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="54" height="54"><rect width="54" height="54" fill="#2456b8"/></svg>',
    );
  await page.evaluate((customLogo) => {
    window.PS_SITE_CFG = Object.assign({}, window.PS_SITE_CFG, {
      site_name: 'Acme 知识库',
      icp_number: '粤ICP备12345678号-1',
      privacy_policy_url: 'https://example.com/privacy',
      terms_url: '#/custom-terms',
      logo_url: '/assets/site/custom_logo.svg',
    });
    window.PS_SITE_LOGO_PREVIEW = customLogo;
    render();
  }, customLogo);
  await page.waitForTimeout(350);
  const a = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const links = [...document.querySelectorAll('.rb-about-linkrow')].map((e) => ({
      href: e.getAttribute('href'),
      target: e.getAttribute('target'),
      rel: e.getAttribute('rel'),
      ext: e.querySelector('.rb-about-linkext')?.textContent.trim() || '',
    }));
    return {
      h1: q('.rb-about-headtext h1')?.textContent.trim(),
      body: q('.rb-about-page')?.innerText || '',
      links,
      logoImg: q('.rb-about-logotile img')?.getAttribute('src') || '',
      logoIsImg: !!q('.rb-about-logotile img'),
    };
  });
  check(
    'site-config→about: site name updates h1/copy',
    a.h1 === '关于 Acme 知识库' && a.body.includes('Acme 知识库（个人运营者）'),
    a.h1,
  );
  check(
    'site-config→about: custom ICP replaces default',
    a.body.includes('粤ICP备12345678号-1') && !a.body.includes('湘ICP备2026028528号-1'),
  );
  check(
    'site-config→about: privacy link uses https custom URL + new tab',
    a.links[0].href === 'https://example.com/privacy' &&
      a.links[0].target === '_blank' &&
      a.links[0].rel.includes('noopener') &&
      a.links[0].ext.includes('外部页面'),
    JSON.stringify(a.links[0]),
  );
  check(
    'site-config→about: terms link uses internal custom hash',
    a.links[1].href === '#/custom-terms' && !a.links[1].target,
    JSON.stringify(a.links[1]),
  );
  check(
    'site-config→about: custom logo rendered as img',
    a.logoIsImg && a.logoImg === customLogo,
    String(a.logoImg).slice(0, 50),
  );

  // 登录页协议链接同样读取自定义地址
  await page.evaluate(() => {
    ui.loggedIn = false;
    navigate('/login');
    render();
  });
  await page.waitForTimeout(450);
  const auth = await page.evaluate(() => ({
    links: [...document.querySelectorAll('.ab-legal a')].map((e) => ({
      href: e.getAttribute('href'),
      target: e.getAttribute('target'),
      text: e.textContent.trim(),
    })),
    brand: document.querySelector('.ab-brandName')?.textContent.trim() || '',
  }));
  check(
    'site-config→auth: legal links use custom URLs',
    auth.links.length === 2 &&
      auth.links[0].href === '#/custom-terms' &&
      auth.links[1].href === 'https://example.com/privacy' &&
      auth.links[1].target === '_blank',
    JSON.stringify(auth.links),
  );
  check('site-config→auth: brand follows site name', auth.brand === 'Acme 知识库', auth.brand);

  // 法律页联动：正文/页脚/返回/Logo
  await page.evaluate(() => {
    ui.loggedIn = true;
    location.hash = '#/privacy';
    render();
  });
  await page.waitForTimeout(520);
  const legal = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    return {
      brand: q('.rb-legal-brandname')?.textContent.trim(),
      h1: q('.rb-legal h1')?.textContent.trim(),
      meta: q('.rb-legal-meta')?.innerText.replace(/\s+/g, ' ').trim() || '',
      articleText: q('.rb-legal-article')?.innerText || '',
      footer: q('.rb-legal-footer')?.innerText.replace(/\s+/g, ' ').trim() || '',
      footerLinks: [...document.querySelectorAll('.rb-legal-footnav a')].map((e) => ({
        href: e.getAttribute('href'),
        target: e.getAttribute('target'),
        text: e.textContent.trim(),
      })),
      logoImg: !!q('.rb-legal-brandlogo img'),
      bodyHasRagBase: (q('.rb-legal')?.innerText || '').includes('RagBase'),
      liIcp: [...document.querySelectorAll('.rb-doc-section li')]
        .filter((e) => e.textContent.includes('备案号'))
        .map((e) => e.textContent.trim()),
      back: q('.rb-legal-back')?.innerText.trim() || '',
    };
  });
  check(
    'site-config→legal: header/meta/legal copy show Acme 知识库 (no old RagBase)',
    legal.brand === 'Acme 知识库' &&
      legal.meta.includes('Acme 知识库（个人运营者）') &&
      legal.articleText.includes('Acme 知识库') &&
      !legal.bodyHasRagBase,
    legal.brand + ' / ' + legal.meta,
  );
  check(
    'site-config→legal: custom ICP in footer + contact list',
    legal.footer.includes('粤ICP备12345678号-1') &&
      legal.liIcp.length === 1 &&
      legal.liIcp[0].includes('粤ICP备12345678号-1') &&
      !legal.articleText.includes('湘ICP备2026028528号-1'),
    JSON.stringify(legal.liIcp),
  );
  check(
    'site-config→legal: footer links use custom URLs',
    legal.footerLinks[0].href === 'https://example.com/privacy' &&
      legal.footerLinks[0].target === '_blank' &&
      legal.footerLinks[1].href === '#/custom-terms',
    JSON.stringify(legal.footerLinks),
  );
  check('site-config→legal: custom logo + 返回关于', legal.logoImg && legal.back === '返回关于');
  check('site-config→legal: no page errors', errs.length === 0, errs.join(';'));

  // 空 ICP：页脚、正文、meta 不残留备案号
  await page.evaluate(() => {
    window.PS_SITE_CFG = Object.assign({}, window.PS_SITE_CFG, {
      icp_number: '',
      privacy_policy_url: '',
      terms_url: '',
    });
    window.PS_SITE_LOGO_PREVIEW = '';
    navigate('/terms');
    render();
  });
  await page.waitForTimeout(480);
  const noIcp = await page.evaluate(() => {
    const root = document.querySelector('.rb-legal');
    const t = root ? root.innerText : '';
    return {
      hasIcp: /ICP备/.test(t),
      hasDefaultIcp: t.includes('湘ICP备'),
      hasAngle: t.includes('备案号'),
      footer:
        document.querySelector('.rb-legal-footer')?.innerText.replace(/\s+/g, ' ').trim() || '',
      meta: document.querySelector('.rb-legal-meta')?.innerText.replace(/\s+/g, ' ').trim() || '',
      footLinks: [...document.querySelectorAll('.rb-legal-footnav a')].map((e) =>
        e.getAttribute('href'),
      ),
    };
  });
  check(
    'empty ICP/legal: no ICP anywhere in page/meta/footer/contact list',
    !noIcp.hasIcp && !noIcp.hasDefaultIcp && !noIcp.hasAngle,
    JSON.stringify(noIcp),
  );
  check(
    'empty ICP/legal: default internal links restored',
    JSON.stringify(noIcp.footLinks) === JSON.stringify(['#/privacy', '#/terms']),
    JSON.stringify(noIcp.footLinks),
  );
  await ctx.close();
}

// ===== 8. 未登录打开法律页 + 站内跳转/返回 =====
{
  const { ctx, page, errs } = await open('#/privacy');
  await page.evaluate(() => {
    ui.loggedIn = false;
    render();
  });
  await page.waitForTimeout(380);
  const out = await page.evaluate(() => ({
    brandHref: document.querySelector('.rb-legal-brand')?.getAttribute('href'),
    backText: document.querySelector('.rb-legal-back')?.innerText.trim() || '',
    backHref: document.querySelector('.rb-legal-back')?.getAttribute('href'),
    footerPrivacy: document.querySelector('.rb-legal-footnav a')?.getAttribute('href'),
    footerTerms: [...document.querySelectorAll('.rb-legal-footnav a')][1]?.getAttribute('href'),
  }));
  check(
    'legal/logged-out: back goes to 登录',
    out.brandHref === '#/login' && out.backText === '返回登录' && out.backHref === '#/login',
    JSON.stringify(out),
  );
  check(
    'legal/logged-out: footer has internal privacy/terms links',
    out.footerPrivacy === '#/privacy' && out.footerTerms === '#/terms',
    JSON.stringify(out),
  );
  check('legal/logged-out: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== 9. 减少动效 =====
{
  const { ctx, page } = await open(
    '#/privacy',
    { width: 1440, height: 900 },
    { reducedMotion: 'reduce' },
  );
  await page.click('.rb-legal-aside .rb-legal-toclink[data-legal-target="sec-5"]');
  await page.waitForTimeout(220);
  const r = await page.evaluate(() => ({
    y: Math.round(scrollY),
    hash: location.hash,
    active:
      document.querySelector('.rb-legal-aside .rb-legal-toclink.is-active')?.textContent.trim() ||
      '',
    transitions: getComputedStyle(document.querySelector('.rb-legal-toclink')).transitionDuration,
  }));
  check(
    'reduced-motion: TOC jump instant + hash unchanged + active updated',
    r.y > 300 && r.hash === '#/privacy' && r.active.startsWith('5. '),
    JSON.stringify(r),
  );
  check(
    'reduced-motion: transitions disabled',
    r.transitions === '0s' || r.transitions === '0s, 0s',
    r.transitions,
  );
  await ctx.close();
}

// ===== 10. 键盘与可访问性名称 =====
{
  const { ctx, page } = await open('#/privacy');
  const ax = await page.evaluate(() => {
    const links = [...document.querySelectorAll('.rb-legal-aside .rb-legal-toclink')];
    return {
      navLabel: document.querySelector('.rb-legal-aside')?.getAttribute('aria-label'),
      tocNavLabel: document.querySelector('.rb-legal-aside nav')?.getAttribute('aria-label'),
      buttonsType: links.every(
        (b) => b.tagName === 'BUTTON' && b.getAttribute('type') === 'button',
      ),
      backLabel: document.querySelector('.rb-legal-back')?.innerText.trim(),
      topLabel: document.querySelector('.rb-legal-topbtn')?.innerText.trim(),
      metaTag: document.querySelector('.rb-legal-meta')?.tagName,
    };
  });
  check(
    'a11y: TOC uses buttons (no hash navigation) with labeled nav',
    ax.navLabel === '本页目录' && ax.tocNavLabel === '隐私政策目录' && ax.buttonsType,
    JSON.stringify(ax),
  );
  check(
    'a11y: back/top controls have visible names; meta is dl',
    ax.backLabel === '返回关于' && ax.topLabel === '回到顶部' && ax.metaTag === 'DL',
    JSON.stringify(ax),
  );
  // 键盘 Tab 可到达返回与目录按钮
  await page.keyboard.press('Tab');
  const f1 = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    cls: document.activeElement?.className || '',
    text: document.activeElement?.innerText.trim() || '',
  }));
  check(
    'a11y: first Tab stops on header brand link',
    f1.tag === 'A' && String(f1.cls).includes('rb-legal-brand'),
    JSON.stringify(f1),
  );
  await page.keyboard.press('Tab');
  const f2 = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    text: document.activeElement?.innerText.trim() || '',
  }));
  check(
    'a11y: second Tab reaches 返回关于',
    f2.tag === 'A' && f2.text === '返回关于',
    JSON.stringify(f2),
  );
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => f.name + (f.extra ? ' | ' + f.extra : '')).join('\n'));
  process.exit(1);
}
