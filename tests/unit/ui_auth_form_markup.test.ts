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
