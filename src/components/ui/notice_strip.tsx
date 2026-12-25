'use client';

import type { ReactNode } from 'react';
import { Icon } from '@/components/icons';
import type { IconName } from '@/components/icons';

export type NoticeStripTone = 'success' | 'warning' | 'error' | 'info';

export interface NoticeStripProps {
  tone?: NoticeStripTone;
  children: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
}

const TONE_ICON: Record<NoticeStripTone, IconName> = {
  success: 'check',
  warning: 'alert-triangle',
  error: 'alert-circle',
  info: 'info',
};

/** Persistent environment-level notice aligned with the prototype alert strip. */
export function NoticeStrip({
  tone = 'success',
  children,
  onDismiss,
  dismissLabel = '关闭提示',
  className = '',
}: NoticeStripProps) {
  return (
    <div
      className={`alert-strip ${tone} ${className}`.trim()}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <Icon name={TONE_ICON[tone]} size={14} />
      <div className="alert-strip-body">{children}</div>
      {onDismiss ? (
        <button
          type="button"
          className="alert-strip-close"
          aria-label={dismissLabel}
          onClick={onDismiss}
        >
          <Icon name="x" size={13} />
        </button>
      ) : null}
    </div>
  );
}
