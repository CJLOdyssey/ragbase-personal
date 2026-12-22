import { Icon } from '@/components/icons';

export interface RoutePlaceholderProps {
  title: string;
  description: string;
  chatSurface?: boolean;
}

/** Explicit unfinished-page state for routes whose page task has not landed yet. */
export function RoutePlaceholder({
  title,
  description,
  chatSurface = false,
}: RoutePlaceholderProps) {
  const body = (
    <div className="placeholder-state" role="status">
      <div className="placeholder-icon" aria-hidden="true">
        <Icon name="info" size={22} />
      </div>
      <h2>暂未开放</h2>
      <p>{description}</p>
    </div>
  );

  if (chatSurface) {
    return (
      <div className="chat-page placeholder-page">
        <div className="placeholder-card">
          <h1 className="page-title">{title}</h1>
          {body}
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell">
      <div className="page-shell__panel">
        <div className="page">
          <header className="page-header">
            <h1 className="page-title">{title}</h1>
            <p className="page-desc">此页面内容将在对应页面实现中接入。</p>
          </header>
          <div className="page-content">{body}</div>
        </div>
      </div>
    </div>
  );
}
