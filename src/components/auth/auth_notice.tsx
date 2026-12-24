import type { ReactNode } from 'react';
import styles from '@/app/(auth)/auth.module.css';

export type AuthNoticeKind = 'error' | 'success' | 'info' | 'suspended';

export interface AuthNoticeProps {
  kind?: AuthNoticeKind;
  children: ReactNode;
  id?: string;
}

function NoticeIcon({ kind }: { kind: AuthNoticeKind }) {
  if (kind === 'success') {
    return (
      <svg
        className={styles.ic}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="m8.5 12.5 2.2 2.2 4.8-5" />
      </svg>
    );
  }
  if (kind === 'info') {
    return (
      <svg
        className={styles.ic}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5" />
        <path d="M12 8h.01" />
      </svg>
    );
  }
  return (
    <svg
      className={styles.ic}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10.3 3.6 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

/** Inline feedback line (no card/border) shared by all auth forms. */
export function AuthNotice({ kind = 'error', children, id }: AuthNoticeProps) {
  const className =
    kind === 'success'
      ? `${styles.formNotice}`
      : kind === 'info'
        ? `${styles.formNotice} ${styles.formInfo}`
        : styles.formAlert;
  return (
    <div
      id={id}
      className={className}
      role={kind === 'error' || kind === 'suspended' ? 'alert' : 'status'}
    >
      <NoticeIcon kind={kind} />
      <span>{children}</span>
    </div>
  );
}
