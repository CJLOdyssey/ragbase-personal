'use client';

import { useId } from 'react';
import { PROVIDER_BRAND_GLYPHS } from '@/lib/ui/provider_brand_glyphs';

export interface ProviderBrandIconProps {
  brandKey: string;
  fallbackText?: string;
  size?: number;
  className?: string;
}

/** Brand mark for a configured provider or preset card. */
export function ProviderBrandIcon({
  brandKey,
  fallbackText = 'AI',
  size = 24,
  className,
}: ProviderBrandIconProps) {
  const rawId = useId();
  const svgId = `brand-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const glyph = PROVIDER_BRAND_GLYPHS[brandKey];
  if (glyph) {
    const innerHtml = glyph.html
      ? glyph.html.replaceAll('__UID__', svgId)
      : `<path fill="${glyph.c ?? 'currentColor'}" d="${glyph.d ?? ''}"></path>`;
    return (
      <span className={`fg-cs-brandicon${className ? ` ${className}` : ''}`} data-brand={brandKey}>
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          aria-hidden="true"
          style={{ display: 'block', flexShrink: 0 }}
          dangerouslySetInnerHTML={{ __html: innerHtml }}
        />
      </span>
    );
  }
  const label = Array.from(fallbackText.trim()).slice(0, 2).join('').toUpperCase() || 'AI';
  return <span className={className}>{label}</span>;
}
