import Image from 'next/image';
import { BrandLogo } from '@/components/icons';
import styles from '@/app/(auth)/auth.module.css';

export interface BrandLockupProps {
  /** Explicit custom logo from site config; null means use the default RagBase lockup. */
  customLogoUrl: string | null;
  siteName: string;
}

/** Default RagBase gradient ribbon icon + lowercase wordmark, or configured site logo. */
export function BrandLockup({ customLogoUrl, siteName }: BrandLockupProps) {
  if (customLogoUrl) {
    return (
      <div className={styles.brandTop} aria-label={siteName}>
        <Image
          className={styles.customLogo}
          src={customLogoUrl}
          alt=""
          width={46}
          height={46}
          unoptimized
        />
        <span className={styles.brandName}>{siteName}</span>
      </div>
    );
  }
  return (
    <div className={styles.brandTop} aria-label="RagBase">
      <BrandLogo size={46} className={styles.brandLogo} />
      <span className={styles.brandName}>ragbase</span>
    </div>
  );
}
