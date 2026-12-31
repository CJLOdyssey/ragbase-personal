import type { ReactNode } from 'react';
import { Icon } from '@/components/icons';
import styles from '@/app/(auth)/auth.module.css';

export type AuthNoticeKind = 'error' | 'warning' | 'success' | 'info' | 'suspended';

export interface AuthNoticeProps {
  kind?: AuthNoticeKind;
  children: ReactNode;
  id?: string;
  action?: ReactNode;
  /** inline：无边框文字行（字段级）；block：带底色与边框的表单级提示块。 */
  variant?: 'inline' | 'block';
  /** 表单级通用错误块按原型不带图标；字段级提示默认保留图标。 */
  showIcon?: boolean;
}

function NoticeIcon({ kind }: { kind: AuthNoticeKind }) {
  const name = kind === 'success' ? 'circle-check' : kind === 'info' ? 'info' : 'alert-triangle';
  return <Icon name={name} size={16} className={styles.ic} />;
}

/** Inline feedback line shared by all auth forms; `variant="block"` wraps it as a bounded alert. */
export function AuthNotice({
  kind = 'error',
  children,
  id,
  action,
  variant = 'inline',
  showIcon = true,
}: AuthNoticeProps) {
  const tone =
    kind === 'success'
      ? `${styles.formNotice}`
      : kind === 'info'
        ? `${styles.formNotice} ${styles.formInfo}`
        : kind === 'warning'
          ? `${styles.formAlert} ${styles.formWarning}`
          : styles.formAlert;
  const block =
    variant === 'block'
      ? ` ${styles.formAlertBlock}${kind === 'warning' ? ` ${styles.formAlertBlockWarning}` : ''}`
      : '';
  const className = `${tone}${block}`;
  return (
    <div
      id={id}
      className={className}
      role={kind === 'error' || kind === 'warning' || kind === 'suspended' ? 'alert' : 'status'}
    >
      {showIcon ? <NoticeIcon kind={kind} /> : null}
      <span className={styles.formNoticeMessage}>{children}</span>
      {action ? <span className={styles.formNoticeAction}>{action}</span> : null}
    </div>
  );
}
