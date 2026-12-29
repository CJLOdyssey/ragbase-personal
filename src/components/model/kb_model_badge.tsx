'use client';

import { ProviderBrandIcon } from './provider_brand_icon';
import { PROVIDER_BRAND_GLYPHS } from '@/lib/ui/provider_brand_glyphs';

export interface KbModelBadgeProps {
  brandKey?: string | null;
  size?: number;
  className?: string;
}

/** 正六边形内嵌 Y 占位图标（未配置模型 / 无厂商图标的自定义供应商）。 */
export function HexYIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <path
        d="M12 2.4 20.3 7.2v9.6L12 21.6 3.7 16.8V7.2L12 2.4Z"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M8.3 8.8 12 13l3.7-4.2M12 13v4.2"
        stroke="currentColor"
        strokeOpacity="0.7"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 知识库模型选择器里的厂商图标：命中厂商品牌位图用品牌图标，否则退回六边形 Y。 */
export function KbModelBadge({ brandKey, size = 18, className }: KbModelBadgeProps) {
  if (brandKey && PROVIDER_BRAND_GLYPHS[brandKey]) {
    return <ProviderBrandIcon brandKey={brandKey} size={size} className={className} />;
  }
  return (
    <span
      className={className}
      style={{ display: 'inline-flex', color: 'var(--color-text-subtle)' }}
    >
      <HexYIcon size={size} />
    </span>
  );
}
