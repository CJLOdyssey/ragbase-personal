import type { ReactNode } from 'react';
import styles from '@/app/(auth)/auth.module.css';
import { BrandLockup } from './brand_lockup';

export interface AuthShellProps {
  title: string;
  description?: string;
  hideHeading?: boolean;
  customLogoUrl: string | null;
  siteName: string;
  children: ReactNode;
}

/** Shared white, centered auth frame used by login, register and password reset. */
export function AuthShell({
  title,
  description,
  hideHeading = false,
  customLogoUrl,
  siteName,
  children,
}: AuthShellProps) {
  return (
    <div className={styles.stage}>
      <div className={styles.frame}>
        <BrandLockup customLogoUrl={customLogoUrl} siteName={siteName} />
        <main className={styles.panel}>
          <section className={styles.card} aria-labelledby="authTitle">
            {hideHeading ? (
              <h1 id="authTitle" className={styles.srOnly}>
                {title}
              </h1>
            ) : (
              <div className={styles.cardHead}>
                <h1 id="authTitle">{title}</h1>
                {description ? <p>{description}</p> : null}
              </div>
            )}
            {children}
          </section>
        </main>
      </div>
    </div>
  );
}
