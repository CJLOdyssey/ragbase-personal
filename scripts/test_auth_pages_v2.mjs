import { chromium } from 'playwright';

const exe =
  '/home/user/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const base =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html?pv=auth';
const plain =
  'file:///home/user/Doubao/chats/38461353245764866/docs/prototype/ragbase_personal.html';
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
async function open(
  route = '#/login',
  viewport = { width: 1440, height: 900 },
  dark = false,
  pv = true,
) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  if (dark)
    await page.addInitScript(() => {
      try {
        localStorage.setItem('ragbase.theme', 'dark');
      } catch {}
    });
  await page.goto((pv ? base : plain) + route);
  await page.waitForTimeout(450);
  return { ctx, page, errs };
}

// ===== 1. 三页基础渲染与令牌补全 =====
for (const [route, pageKey, title] of [
  ['#/login', 'login', '登录 RagBase'],
  ['#/register', 'register', '注册账号'],
  ['#/forgot', 'forgot', '重置登录密码'],
]) {
  const { ctx, page, errs } = await open(route);
  check(`${pageKey}: no page errors`, errs.length === 0, errs.join(';'));
  check(
    `${pageKey}: auth page rendered`,
    (await page.locator(`.ab-stage[data-auth-page="${pageKey}"]`).count()) === 1,
  );
  check(`${pageKey}: sr-only h1 text`, (await page.locator('#authTitle').innerText()) === title);
  const style = await page.evaluate(() => {
    const c = document.querySelector('.ab-control');
    const cs = getComputedStyle(c);
    const f = document.querySelector('.auth-public-footer');
    return {
      border: cs.borderTopWidth,
      borderColor: cs.borderTopColor,
      bg: cs.backgroundColor,
      footerText: f.innerText.replace(/\s+/g, ' ').trim(),
      footerVisible: f.getBoundingClientRect().height > 0,
    };
  });
  check(
    `${pageKey}: field border + fill tokens resolved`,
    style.border === '1px' &&
      style.borderColor !== 'rgba(0, 0, 0, 0)' &&
      style.bg !== 'rgba(0, 0, 0, 0)',
    JSON.stringify(style),
  );
  check(
    `${pageKey}: footer ICP + contact visible`,
    style.footerVisible &&
      style.footerText.includes('湘ICP备2026028528号-1') &&
      style.footerText.includes('support@odopen.top'),
    style.footerText,
  );
  await ctx.close();
}

// ===== 2. 登录：错误、校验、密码可见、验证码模式 =====
{
  const { ctx, page, errs } = await open('#/login');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(120);
  check(
    'login: empty submit shows email + password errors',
    (await page.locator('.ab-fieldError').count()) === 2,
    (await page.locator('.ab-fieldError').allInnerTexts()).join('|'),
  );
  check(
    'login: invalid inputs marked aria-invalid',
    (await page.locator('.ab-form input[aria-invalid="true"]').count()) === 2,
  );
  check(
    'login: focus moves to first invalid field',
    (await page.evaluate(() => document.activeElement && document.activeElement.id)) ===
      'loginEmail',
  );
  await page.fill('#loginEmail', 'bad-email');
  await page.fill('#loginPassword', 'p');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(150);
  check(
    'login: invalid email format rejected',
    (await page.locator('#loginEmailError').innerText()) === '请输入正确的邮箱地址',
  );

  // eye toggle without re-render / focus loss
  await page.locator('#loginPassword').fill('secret-pass-123');
  await page.locator('.ab-iconBtn').click();
  await page.waitForTimeout(80);
  const eye = await page.evaluate(() => ({
    type: document.querySelector('#loginPassword').type,
    pressed: document.querySelector('.ab-iconBtn').getAttribute('aria-pressed'),
    label: document.querySelector('.ab-iconBtn').getAttribute('aria-label'),
    focusBtn: document.activeElement && document.activeElement.classList.contains('ab-iconBtn'),
    value: document.querySelector('#loginPassword').value,
  }));
  check(
    'login: eye toggles type and keeps focus + value',
    eye.type === 'text' &&
      eye.pressed === 'true' &&
      eye.label === '隐藏密码' &&
      eye.focusBtn &&
      eye.value === 'secret-pass-123',
    JSON.stringify(eye),
  );

  // code mode
  await page.locator('.ab-methodTab').click();
  await page.waitForTimeout(150);
  check(
    'login code mode: email + code inputs',
    (await page.locator('#loginEmail').count()) === 1 &&
      (await page.locator('#loginCode').count()) === 1,
  );
  check('login code mode: legal text present', (await page.locator('.ab-legal').count()) === 1);
  check(
    'login code mode: forgot + register links present',
    (await page.locator('.ab-formLinks a').allInnerTexts()).join('|') === '忘记密码|立即注册',
  );
  check(
    'login code mode: switch button says 密码登录',
    (await page.locator('.ab-methodTab').innerText()) === '密码登录',
  );

  // send code invalid then valid
  await page.fill('#loginEmail', 'nope');
  await page.locator('#loginCodeSendBtn').click();
  await page.waitForTimeout(120);
  check(
    'login code: invalid email blocks send',
    (await page.locator('#loginEmailError').count()) === 1 &&
      (await page.locator('#loginCodeSendBtn').isDisabled()) === false,
  );
  await page.fill('#loginEmail', 'admin@acme.com');
  await page.locator('#loginCodeSendBtn').click();
  await page.waitForTimeout(150);
  check(
    'login code: send starts countdown + disables button',
    (await page.locator('#loginCodeSendBtn').isDisabled()) === true &&
      /重新发送 \(/.test(await page.locator('#loginCodeSendBtn').innerText()),
    await page.locator('#loginCodeSendBtn').innerText(),
  );
  check(
    'login code: sent hint shows target email',
    (await page.locator('#loginCodeHint').innerText()).includes('admin@acme.com'),
  );

  // countdown must be per-page: register send button stays enabled
  await page.locator('.ab-formLinks a', { hasText: '立即注册' }).click();
  await page.waitForTimeout(200);
  const regSend = await page
    .locator('#regCodeSendBtn')
    .evaluate((el) => ({ disabled: el.disabled, text: el.innerText }));
  check(
    'countdown is per-page: register send button not locked',
    regSend.disabled === false && regSend.text === '发送验证码',
    JSON.stringify(regSend),
  );
  check('login page: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== 3. 注册：字段顺序、提示、校验 =====
{
  const { ctx, page } = await open('#/register');
  const ids = await page.locator('.ab-form input').evaluateAll((els) => els.map((e) => e.id));
  check(
    'register: field order email → code → password → confirm',
    ids.join(',') === 'regEmail,regCode,regPassword,regConfirm',
    ids.join(','),
  );
  check(
    'register: password hint visible',
    (await page.locator('#regPasswordHint').innerText()).includes('12–128 位'),
  );
  await page.fill('#regEmail', 'new@acme.com');
  await page.fill('#regCode', '123456');
  await page.fill('#regPassword', 'a'.repeat(129));
  await page.fill('#regConfirm', 'a'.repeat(129));
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(120);
  check(
    'register: over-128 password rejected',
    (await page.locator('#regPasswordError').innerText()) === '密码长度需为 12–128 位',
  );
  await page.fill('#regPassword', 'correct-horse-battery');
  await page.fill('#regConfirm', 'different-password-123');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(120);
  check(
    'register: mismatched confirm rejected',
    (await page.locator('#regConfirmError').innerText()) === '请再次输入新密码',
  );
  await page.fill('#regConfirm', 'correct-horse-battery');
  await page.locator('#regCodeSendBtn').click();
  await page.waitForTimeout(120);
  check(
    'register: send code works with valid email',
    (await page.locator('#regCodeSendBtn').isDisabled()) === true,
  );
  await ctx.close();
}

// ===== 4. 找回密码：两步、身份回显、返回上一步、从设置进入 =====
{
  const { ctx, page } = await open('#/forgot');
  check('forgot step1: 2-step indicator', (await page.locator('.ab-steps .ab-step').count()) === 2);
  check(
    'forgot step1: active step is 验证邮箱',
    (await page.locator('.ab-stepActive').innerText()).includes('验证邮箱'),
  );
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(120);
  check(
    'forgot step1: errors for email + code',
    (await page.locator('.ab-fieldError').count()) === 2,
  );
  await page.fill('#forgotEmail', 'admin@acme.com');
  await page.locator('#forgotCodeSendBtn').click();
  await page.waitForTimeout(120);
  check(
    'forgot: privacy-preserving sent hint',
    (await page.locator('.ab-fieldHint').innerText()).includes('若该邮箱已注册'),
  );
  await page.fill('#forgotCode', '123456');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(160);
  check(
    'forgot step2: password fields shown',
    (await page.locator('#forgotPassword').count()) === 1 &&
      (await page.locator('#forgotConfirm').count()) === 1,
  );
  check(
    'forgot step2: first step marked done',
    (await page.locator('.ab-stepDone').innerText()).includes('验证邮箱'),
  );
  check(
    'forgot step2: identity chip shows email',
    (await page.locator('.ab-identityEmail').innerText()) === 'admin@acme.com',
  );
  check(
    'forgot step2: heading/desc updated',
    (await page.locator('.ab-cardHead p').innerText()).includes('邮箱验证已通过'),
  );
  check(
    'forgot step2: 更换邮箱 button present',
    (await page.locator('.ab-switchEmail').innerText()) === '更换邮箱',
  );
  await page.locator('.ab-switchEmail').click();
  await page.waitForTimeout(140);
  check(
    'forgot: 更换邮箱 returns to step1 with email kept',
    (await page.locator('#forgotEmail').count()) === 1 &&
      (await page.locator('#forgotEmail').inputValue()) === 'admin@acme.com',
  );
  check(
    'forgot: resend button remains in countdown after step-back',
    (await page.locator('#forgotCodeSendBtn').isDisabled()) === true,
  );
  await page.fill('#forgotCode', '654321');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(150);
  await page.fill('#forgotPassword', 'correct-horse-battery');
  await page.fill('#forgotConfirm', 'correct-horse-battery');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(300);
  check(
    'forgot: success returns to login',
    (await page.evaluate(() => location.hash)) === '#/login',
  );
  check(
    'forgot: success toast shown',
    (await page.locator('#toast-root').innerText()).includes('密码已重置'),
  );
  await ctx.close();
}
{
  const { ctx, page } = await open('#/forgot?from=settings');
  check(
    'forgot from settings: title 修改登录密码',
    (await page.locator('#authTitle').innerText()) === '修改登录密码',
  );
  check(
    'forgot from settings: cancel returns to settings',
    (await page.locator('.ab-formFoot a').innerText()) === '取消并返回设置',
  );
  await page.fill('#forgotEmail', 'admin@acme.com');
  await page.fill('#forgotCode', '123456');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(150);
  check(
    'forgot from settings step2: button 确认修改',
    (await page.locator('.ab-primary').innerText()) === '确认修改',
  );
  await ctx.close();
}

// ===== 5. 登录成功（非预览壳）=====
{
  const { ctx, page, errs } = await open('#/login', { width: 1440, height: 900 }, false, false);
  await page.fill('#loginEmail', 'admin@acme.com');
  await page.fill('#loginPassword', 'correct-horse-battery');
  await page.locator('.ab-primary').click();
  await page.waitForTimeout(500);
  check(
    'login success: enters app workspace',
    (await page.evaluate(() => location.hash)) === '#/' &&
      (await page.evaluate(() => ui.loggedIn)) === true,
  );
  check(
    'login success: auth shell removed',
    (await page.locator('.auth-public-shell').count()) === 0,
  );
  check('login success: no page errors', errs.length === 0, errs.join(';'));
  await ctx.close();
}

// ===== 6. 三视口 + 深色：无横向溢出、无裁切、页脚就位、对比度 =====
for (const [vp, w, h] of [
  ['1440', 1440, 900],
  ['1000', 1000, 760],
  ['390', 390, 844],
  ['320', 320, 640],
]) {
  for (const route of ['#/login', '#/register', '#/forgot']) {
    const { ctx, page, errs } = await open(route, { width: w, height: h });
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const footer = document.querySelector('.auth-public-footer').getBoundingClientRect();
      const brand = document.querySelector('.ab-brandTop').getBoundingClientRect();
      const form = document.querySelector('.ab-form').getBoundingClientRect();
      return {
        sw: de.scrollWidth,
        cw: de.clientWidth,
        docH: de.scrollHeight,
        winH: window.innerHeight,
        footerTop: Math.round(footer.top),
        footerBottom: Math.round(footer.bottom),
        footerRight: Math.round(footer.right),
        brandTop: Math.round(brand.top),
        formBottom: Math.round(form.bottom),
      };
    });
    check(`${vp} ${route.slice(2)}: no horizontal overflow`, m.sw <= m.cw + 1, JSON.stringify(m));
    check(
      `${vp} ${route.slice(2)}: brand/form inside viewport width & not clipped`,
      m.brandTop >= 0 && m.footerRight <= w + 1,
    );
    if (w >= 390)
      check(
        `${vp} ${route.slice(2)}: footer anchored at viewport bottom`,
        Math.abs(m.footerBottom - h) <= 1,
        JSON.stringify(m),
      );
    else
      check('320 forgot: document scrolls vertically to footer', m.docH >= h && m.footerTop >= 0);
    check(`${vp} ${route.slice(2)}: no errors`, errs.length === 0, errs.join(';'));
    await ctx.close();
  }
}

// dark theme tokens + contrast
{
  const { ctx, page } = await open('#/login', { width: 1440, height: 900 }, true);
  const d = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    const cs = (e) => getComputedStyle(e);
    const stage = cs(q('.ab-stage'));
    const input = cs(q('.ab-input'));
    const legal = cs(q('.ab-legal'));
    const link = cs(q('.ab-formLinks a'));
    const btn = cs(q('.ab-primary'));
    const hint = cs(q('.auth-public-footer'));
    return {
      theme: document.documentElement.dataset.theme,
      stageBg: stage.backgroundColor,
      inputBg: cs(q('.ab-control')).backgroundColor,
      inputColor: input.color,
      inputBorder: cs(q('.ab-control')).borderTopColor,
      legalColor: legal.color,
      linkColor: link.color,
      btnBg: btn.backgroundColor,
      btnColor: btn.color,
      footerColor: hint.color,
    };
  });
  check(
    'dark: theme applied and page background dark',
    d.theme === 'dark' && rgbLum(d.stageBg) < 0.05,
    JSON.stringify(d),
  );
  check(
    'dark: input uses dark surface token',
    d.inputBg !== 'rgb(255, 255, 255)' && !d.inputBg.includes('247, 248, 250'),
    d.inputBg,
  );
  check(
    'dark: body ink contrast >= 7',
    contrast(d.inputColor, d.stageBg) >= 7,
    String(contrast(d.inputColor, d.stageBg)),
  );
  check(
    'dark: legal text contrast >= 4.5',
    contrast(d.legalColor, d.stageBg) >= 4.5,
    String(contrast(d.legalColor, d.stageBg)),
  );
  check(
    'dark: link contrast >= 4.5',
    contrast(d.linkColor, d.stageBg) >= 4.5,
    String(contrast(d.linkColor, d.stageBg)),
  );
  check(
    'dark: primary button contrast >= 4.5',
    contrast(d.btnColor, d.btnBg) >= 4.5,
    String(contrast(d.btnColor, d.btnBg)),
  );
  check(
    'dark: footer text contrast >= 4.5',
    contrast(d.footerColor, d.stageBg) >= 4.5,
    String(contrast(d.footerColor, d.stageBg)),
  );
  await ctx.close();
}
// light contrast
{
  const { ctx, page } = await open('#/login');
  const d = await page.evaluate(() => {
    const cs = (e) => getComputedStyle(e);
    return {
      bg: cs(document.querySelector('.ab-stage')).backgroundColor,
      legal: cs(document.querySelector('.ab-legal')).color,
      hint: cs(document.querySelector('.ab-input')).color,
      link: cs(document.querySelector('.ab-formLinks a')).color,
      btn: cs(document.querySelector('.ab-primary')).backgroundColor,
      btnColor: cs(document.querySelector('.ab-primary')).color,
    };
  });
  check(
    'light: legal contrast >= 4.5',
    contrast(d.legal, d.bg) >= 4.5,
    String(contrast(d.legal, d.bg)),
  );
  check(
    'light: link contrast >= 4.5',
    contrast(d.link, d.bg) >= 4.5,
    String(contrast(d.link, d.bg)),
  );
  check(
    'light: primary button contrast >= 4.5',
    contrast(d.btnColor, d.btn) >= 4.5,
    String(contrast(d.btnColor, d.btn)),
  );
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(
  `\nSUMMARY | total=${results.length} passed=${results.length - failed.length} failed=${failed.length}`,
);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => f.name + ' | ' + f.extra).join('\n'));
  process.exit(1);
}
