import type { Metadata } from 'next';
import { BrandLogo } from '@/components/icons';

export const metadata: Metadata = { title: '登录 · 个人知识库' };

/** Login route placeholder; real email-code login interaction lands in the auth UI task. */
export default function LoginPage() {
  return (
    <main className="public-page">
      <div className="public-card">
        <div className="public-brand">
          <BrandLogo size={40} />
          <span>个人知识库</span>
        </div>
        <h1>登录暂未开放</h1>
        <p>邮箱验证码登录界面将在后续登录交互实现中接入，当前不会创建或模拟登录会话。</p>
      </div>
    </main>
  );
}
