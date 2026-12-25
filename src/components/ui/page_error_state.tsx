'use client';

import { Icon } from '@/components/icons';

export interface PageErrorStateProps {
  title: string;
  message: string;
  retrying?: boolean;
  onRetry: () => void;
  className?: string;
}

/** Unified full-page/list failure state with a single real retry action. */
export function PageErrorState({
  title,
  message,
  retrying = false,
  onRetry,
  className = '',
}: PageErrorStateProps) {
  return (
    <div className={`page-error-state ${className}`.trim()} role="alert">
      <Icon name="circle-alert" size={34} />
      <b>{title}</b>
      <span>{message}</span>
      <button
        type="button"
        className="btn btn-outline btn-sm"
        disabled={retrying}
        aria-busy={retrying || undefined}
        onClick={onRetry}
      >
        <Icon name="refresh-cw" size={14} />
        {retrying ? '重试中…' : '重试'}
      </button>
    </div>
  );
}
