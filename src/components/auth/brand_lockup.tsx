import Image from 'next/image';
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
      <svg className={styles.brandLogo} viewBox="0 0 64 64" aria-hidden="true">
        <defs>
          <linearGradient
            id="rb-logo-a"
            x1="8"
            y1="22"
            x2="56"
            y2="26"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" stopColor="#10c8ff" />
            <stop offset=".48" stopColor="#3f8cff" />
            <stop offset="1" stopColor="#9a6bff" />
          </linearGradient>
          <linearGradient
            id="rb-logo-b"
            x1="30"
            y1="50"
            x2="54"
            y2="50"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" stopColor="#4b8dff" />
            <stop offset="1" stopColor="#9a6bff" />
          </linearGradient>
        </defs>
        <path
          fill="url(#rb-logo-a)"
          d="M13 8H35C43 8 49 13 52.5 20.2C53 21.2 52.3 21.8 51.2 21.8H14.5C10.9 21.8 8.3 19.3 8.3 15.8V12.3C8.3 9.9 10.4 8 13 8Z"
        />
        <path
          fill="url(#rb-logo-a)"
          d="M22.4 55.9C17.6 51.7 13.8 45.4 13.8 39.4C13.8 32.2 20.2 27 29.8 27H50.4C53 27 55.2 29.2 55.2 31.8V32.2C55.2 34.8 53 36.9 50.4 36.9H30.4C26.2 36.9 24 39.7 24 43.9V54.3C24 56.4 23.3 56.9 22.4 55.9Z"
        />
        <path
          fill="url(#rb-logo-b)"
          d="M33.6 43.8H48.2C51.1 43.8 52.9 45.2 52.9 47.4C52.9 53.9 45.8 57.6 33.6 57.6C31.2 57.6 29.8 56.2 29.8 53.8V47.8C29.8 45.5 31.3 43.8 33.6 43.8Z"
        />
      </svg>
      <span className={styles.brandName}>ragbase</span>
    </div>
  );
}
