import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 认证表单提交守卫。
 *
 * 背景：表单未声明 `method` 时浏览器默认 GET，JS 未水合（弱网、脚本失败、
 * 无 JS 环境）会退化为原生提交，把邮箱与密码写进 URL 查询串，属于凭据泄露。
 * 因此登录/注册/找回密码的每个 `<form>` 都必须显式 `method="post"`。
 */
const FILES = [
  'src/app/(auth)/login/login_form.tsx',
  'src/app/(auth)/register/register_form.tsx',
  'src/app/(auth)/forgot/forgot_form.tsx',
] as const;

describe('认证表单提交方式', () => {
  it.each(FILES)('%s 的每个 form 都显式使用 POST', async (file) => {
    const source = await readFile(resolve(process.cwd(), file), 'utf8');
    const forms = [...source.matchAll(/<form\b[\s\S]*?>/g)].map((m) => m[0]);
    expect(forms.length).toBeGreaterThan(0);
    for (const form of forms) {
      expect(form).toContain('method="post"');
      expect(form).not.toMatch(/method=["']get["']/i);
    }
  });

  it('密码字段默认以 password 类型渲染，仅显式切换时才显示明文', async () => {
    const source = await readFile(
      resolve(process.cwd(), 'src/components/auth/password_field.tsx'),
      'utf8',
    );
    expect(source).toMatch(/type=\{visible \? 'text' : 'password'\}/);
    expect(source).toMatch(/aria-pressed=\{visible\}/);
  });
});

describe('auth-v2 认证三页结构合同', () => {
  const read = (file: string) => readFile(resolve(process.cwd(), file), 'utf8');

  it('登录页使用单按钮验证码切换与无图标的通用错误块', async () => {
    const login = await read('src/app/(auth)/login/login_form.tsx');
    expect(login).not.toContain('role="tablist"');
    expect(login).not.toContain('role="tab"');
    expect(login).toContain('styles.methodTab');
    expect(login).toContain("method === 'password' ? '验证码登录' : '密码登录'");
    expect(login).toContain('showIcon={false}');
    expect(login).toContain('formatRateLimitMessage(rateLimitRemaining)');
    expect(login).toContain('忘记密码');
    expect(login).toContain('立即注册');
    expect(login).toContain('登录 ${siteName}');
  });

  it('注册页字段顺序为 邮箱→验证码→密码→确认密码 并带密码提示', async () => {
    const register = await read('src/app/(auth)/register/register_form.tsx');
    const order = ['id="regEmail"', 'id="regCode"', 'id="regPassword"', 'id="regConfirm"'].map(
      (token) => register.indexOf(token),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(register).toContain('label="设置密码，至少 12 位"');
    expect(register).toContain('placeholder="请设置密码（12–128 位）"');
    expect(register).toContain('hint={PASSWORD_HINT}');
    expect(register).toContain('label="确认密码"');
    expect(register).toContain('placeholder="请再次输入密码"');
    expect(register).toContain('title="注册账号"');
    expect(register).toContain('description={`使用邮箱创建你的 ${siteName} 账号`}');
  });

  it('找回密码页带步骤条、身份条、主按钮间距与返回路径', async () => {
    const forgot = await read('src/app/(auth)/forgot/forgot_form.tsx');
    expect(forgot).toContain('aria-label="重置密码步骤"');
    expect(forgot).toContain('验证邮箱');
    expect(forgot).toContain('设置新密码');
    expect(forgot).toContain('styles.identity');
    expect(forgot).toContain('正在重置');
    expect(forgot).toContain('更换邮箱');
    expect(forgot).toContain('styles.primarySpaced');
    expect(forgot).toContain("'/settings/account'");
    expect(forgot).toContain("reset: fromSettings ? 'settings' : '1'");
    expect(forgot).toContain('取消并返回设置');
    expect(forgot).toContain('返回登录');
  });

  it('认证页脚只展示备案号与支持邮箱，不套用带站点名与协议链接的公开页脚', async () => {
    const layout = await read('src/app/(auth)/layout.tsx');
    expect(layout).not.toContain('PublicFooter');
    expect(layout).toContain('AuthFooter');
    expect(layout).toContain('AuthThemeSync');
    const footer = await read('src/components/auth/auth_footer.tsx');
    expect(footer).toContain('support@odopen.top');
    expect(footer).toContain('public-footer-icp');
    expect(footer).not.toContain('隐私政策');
    expect(footer).not.toContain('用户协议');
    const themeSync = await read('src/components/auth/auth_theme_sync.tsx');
    expect(themeSync).toContain("localStorage.getItem('ragbase.theme')");
    expect(themeSync).toContain('root.dataset.theme');
  });

  it('登录页区分密码重置与修改密码两种回跳提示', async () => {
    const page = await read('src/app/(auth)/login/page.tsx');
    expect(page).toContain("resetParam === 'settings'");
    expect(page).toContain('登录密码已修改，请使用新密码重新登录');
    expect(page).toContain('密码已重置，请使用新密码登录');
  });
});
