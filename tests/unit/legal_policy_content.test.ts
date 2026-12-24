import { describe, expect, it } from 'vitest';
import { PRIVACY_POLICY, TERMS_OF_SERVICE } from '@/lib/legal/policy_content';

const documents = [
  ['隐私政策', PRIVACY_POLICY],
  ['用户协议', TERMS_OF_SERVICE],
] as const;

describe('公开法律文本', () => {
  it.each(documents)('%s 使用企业化运营方表述并移除个人身份信息', (_name, doc) => {
    const serialized = JSON.stringify(doc);
    expect(serialized).not.toContain('陈嘉乐');
    expect(serialized).not.toContain('odyssey_666@qq.com');
    expect(doc.meta).toContain('运营方：RagBase 服务运营方');
    expect(doc.meta).toContain('版本：v2.0');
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
