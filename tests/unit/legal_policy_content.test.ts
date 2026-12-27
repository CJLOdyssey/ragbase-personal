import { describe, expect, it } from 'vitest';
import { PRIVACY_POLICY, TERMS_OF_SERVICE } from '@/lib/legal/policy_content';

const documents = [
  ['隐私政策', PRIVACY_POLICY],
  ['用户协议', TERMS_OF_SERVICE],
] as const;

describe('公开法律文本', () => {
  it.each(documents)('%s 标明个人运营者且不含个人联系方式', (_name, doc) => {
    const serialized = JSON.stringify(doc);
    // 备案主体为个人：公开文本只说明主体性质，运营方字段必须是固定主体表述，
    // 不得替换成自然人姓名；个人邮箱域名一律禁止出现（守卫本身也不写具体姓名/邮箱，避免把它们留在仓库里）。
    expect(doc.meta).toContain('运营方：RagBase（个人运营者）');
    expect(doc.meta).toContain('版本：v2.1');
    expect(doc.sections.length).toBeGreaterThanOrEqual(12);
    for (const personal of [/@qq\.com/i, /@163\.com/i, /@126\.com/i, /@gmail\.com/i]) {
      expect(serialized).not.toMatch(personal);
    }
  });

  it('隐私政策与用户协议均提供统一的联系邮箱与备案号', () => {
    for (const [, doc] of documents) {
      const contact = doc.sections.at(-1)?.bullets?.join('\n') ?? '';
      expect(contact).toContain('support@odopen.top');
      expect(contact).toContain('湘ICP备2026028528号-1');
    }
  });
});
