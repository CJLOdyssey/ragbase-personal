import Link from 'next/link';
import { Icon } from '@/components/icons';

/** Styled catch-all empty state matching the prototype 404 view. */
export default function AppNotFound() {
  return (
    <div className="not-found-page">
      <div className="not-found-card">
        <span className="not-found-icon" aria-hidden="true">
          <Icon name="file-text" size={30} />
        </span>
        <h1 className="not-found-title">页面不存在</h1>
        <p className="not-found-desc">你访问的页面可能已被移除，或链接地址有误。</p>
        <Link href="/" className="btn btn-primary">
          返回首页
        </Link>
      </div>
    </div>
  );
}
