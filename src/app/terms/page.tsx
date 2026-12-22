import type { Metadata } from 'next';

export const metadata: Metadata = { title: '用户协议 · 个人知识库' };

export default function TermsPage() {
  return (
    <main className="public-page">
      <div className="public-card">
        <h1>用户协议</h1>
        <p>正式用户协议文本尚未提供，将在上线前由运营方确认并展示。</p>
      </div>
    </main>
  );
}
