import Image from 'next/image';
import { BrandLogo } from '@/components/icons';
import styles from '@/app/(auth)/auth.module.css';

export interface BrandLockupProps {
  /** Explicit custom logo from site config; null means use the default RagBase lockup. */
  customLogoUrl: string | null;
  siteName: string;
}

/** Default RagBase gradient ribbon icon + wordmark, or configured site logo. */
export function BrandLockup({ customLogoUrl, siteName }: BrandLockupProps) {
  // 默认站点保留小写 ragbase 字标；站点改名后品牌名跟随站点配置展示。
  const shownName = siteName === 'RagBase' ? 'ragbase' : siteName;
  return (
    <div className={styles.brandTop} aria-label={siteName}>
      {customLogoUrl ? (
        <Image
          className={styles.customLogo}
          src={customLogoUrl}
          alt=""
          width={46}
          height={46}
          unoptimized
        />
      ) : (
        <BrandLogo size={46} className={styles.brandLogo} />
      )}
      <span className={styles.brandName}>{shownName}</span>
    </div>
  );
}
