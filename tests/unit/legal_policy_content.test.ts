import { describe, expect, it } from 'vitest';
import { PRIVACY_POLICY, TERMS_OF_SERVICE } from '@/lib/legal/policy_content';

const documents = [
  ['隐私政策', PRIVACY_POLICY],
  ['用户协议', TERMS_OF_SERVICE],
] as const;

describe('公开法律文本', () => {
  it.each(documents)('%s 标明个人运营者且不暴露个人身份信息', (_name, doc) => {
    const serialized = JSON.stringify(doc);
    // 备案主体为个人：公开文本说明主体性质即可，姓名与个人邮箱一律不得出现
    expect(serialized).not.toContain('（已脱敏姓名）');
    expect(serialized).not.toContain('（已脱敏邮箱）');
    expect(doc.meta).toContain('运营方：RagBase（个人运营者）');
    expect(doc.meta).toContain('版本：v2.1');
    expect(doc.sections.length).toBeGreaterThanOrEqual(12);
  });

  it('隐私政策与用户协议均提供统一的联系邮箱与备案号', () => {
    for (const [, doc] of documents) {
      const contact = doc.sections.at(-1)?.bullets?.join('\n') ?? '';
      expect(contact).toContain('support@odopen.top');
      expect(contact).toContain('湘ICP备2026028528号-1');
    }
  });
});
