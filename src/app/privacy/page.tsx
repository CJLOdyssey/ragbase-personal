import type { Metadata } from 'next';

export const metadata: Metadata = { title: '隐私政策 · 个人知识库' };

export default function PrivacyPage() {
  return (
    <main className="public-page">
      <div className="public-card">
        <h1>隐私政策</h1>
        <p>正式隐私政策文本尚未提供，将在上线前由运营方确认并展示。</p>
      </div>
    </main>
  );
}
