import type { ReactNode } from 'react';
import { Icon } from '@/components/icons';

export interface InlineErrorProps {
  id?: string;
  children: ReactNode;
  className?: string;
}

/** Single-channel inline error block used for form and section failures. */
export function InlineError({ id, children, className = '' }: InlineErrorProps) {
  return (
    <div id={id} className={`inline-error ${className}`.trim()} role="alert">
      <Icon name="alert-circle" size={14} />
      <span>{children}</span>
    </div>
  );
}
