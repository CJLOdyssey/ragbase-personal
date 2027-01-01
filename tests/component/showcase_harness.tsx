import type { CSSProperties, ReactElement, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import type {} from '@vitest/browser/matchers';

export type ShowcaseTheme = 'light' | 'dark';

export const SHOWCASE_WIDTH = 1200;

interface CdpSession {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface PseudoStateEntry {
  selector: string;
  states: readonly string[];
}

let reactRoot: Root | null = null;
let showcaseStyle: HTMLStyleElement | null = null;
let cdpSessionPromise: Promise<CdpSession> | null = null;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export function finishAnimations(): void {
  for (const animation of document.getAnimations()) {
    try {
      animation.finish();
    } catch {
      // Infinite or cancelled animations cannot be finished; they do not affect final styles.
    }
  }
}

function getCdpSession(): Promise<CdpSession> {
  if (!cdpSessionPromise) {
    cdpSessionPromise = (async () => {
      const session = cdp() as unknown as CdpSession;
      await session.send('DOM.enable');
      await session.send('CSS.enable');
      return session;
    })();
  }
  return cdpSessionPromise;
}

/**
 * Mounts a showcase view into the browser-test iframe, waits for fonts and
 * animation frames, and finishes finite CSS transitions/animations.
 */
export async function mountShowcase(
  element: ReactElement,
  options: {
    theme?: ShowcaseTheme;
    bodyClass?: string;
    styleCss?: string;
    hideHost?: boolean;
  } = {},
): Promise<void> {
  document.documentElement.dataset.theme = options.theme ?? 'light';
  document.body.className = options.bodyClass ?? '';
  if (options.styleCss) {
    showcaseStyle = document.createElement('style');
    showcaseStyle.dataset.showcaseStyle = 'true';
    showcaseStyle.textContent = options.styleCss;
    document.head.appendChild(showcaseStyle);
  }
  const host = document.createElement('div');
  host.id = 'showcase-host';
  if (options.hideHost) {
    host.style.display = 'none';
  }
  document.body.appendChild(host);
  reactRoot = createRoot(host);
  flushSync(() => {
    reactRoot?.render(element);
  });
  await document.fonts.ready;
  await nextFrame();
  finishAnimations();
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

export function cleanupShowcase(): void {
  if (reactRoot) {
    flushSync(() => {
      reactRoot?.unmount();
    });
    reactRoot = null;
  }
  showcaseStyle?.remove();
  showcaseStyle = null;
  document.body.className = '';
  document.body.style.removeProperty('overflow');
  document.body.innerHTML = '';
  document.documentElement.dataset.theme = 'light';
  finishAnimations();
}

/**
 * Forces CSS pseudo-classes through CDP so one screenshot can contain several
 * simultaneous hover/focus specimens without moving the real pointer.
 */
export async function forcePseudoStates(entries: readonly PseudoStateEntry[]): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  const session = await getCdpSession();
  await session.send('DOM.getDocument', { depth: -1, pierce: true });
  for (const entry of entries) {
    const expression = `(() => {
      const selector = ${JSON.stringify(entry.selector)};
      const find = (doc) => {
        const hit = doc.querySelector(selector);
        if (hit) return hit;
        for (const frame of doc.querySelectorAll('iframe')) {
          let frameDoc = null;
          try { frameDoc = frame.contentDocument; } catch (error) { frameDoc = null; }
          if (!frameDoc) continue;
          const nested = find(frameDoc);
          if (nested) return nested;
        }
        return null;
      };
      return find(document);
    })()`;
    const evaluated = (await session.send('Runtime.evaluate', { expression })) as {
      result?: { objectId?: string };
    };
    const objectId = evaluated.result?.objectId;
    if (!objectId) {
      throw new Error(`Showcase pseudo-state target not found: ${entry.selector}`);
    }
    const requested = (await session.send('DOM.requestNode', { objectId })) as {
      nodeId?: number;
    };
    if (!requested.nodeId) {
      throw new Error(`Showcase pseudo-state node unresolved: ${entry.selector}`);
    }
    await session.send('CSS.forcePseudoState', {
      nodeId: requested.nodeId,
      forcedPseudoClasses: [...entry.states],
    });
  }
  finishAnimations();
}

export function element<T extends Element = HTMLElement>(selector: string): T {
  const target = document.querySelector<T>(selector);
  if (!target) {
    throw new Error(`Showcase element not found: ${selector}`);
  }
  return target;
}

export function computed(selector: string, property: keyof CSSStyleDeclaration): string {
  return String(getComputedStyle(element(selector))[property] ?? '');
}

export function computedPseudo(
  selector: string,
  property: keyof CSSStyleDeclaration,
  pseudo: string,
): string {
  return String(getComputedStyle(element(selector), pseudo)[property] ?? '');
}

export function ShowcaseSurface({ children }: { children: ReactNode }) {
  return (
    <div
      data-testid="showcase-surface"
      style={{
        width: SHOWCASE_WIDTH,
        boxSizing: 'border-box',
        padding: 24,
        background: 'var(--color-bg)',
        color: 'var(--color-text)',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
      }}
    >
      {children}
    </div>
  );
}

export function ShowcaseGrid({
  columns = 3,
  gap = 20,
  children,
}: {
  columns?: number;
  gap?: number;
  children: ReactNode;
}) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gap,
        alignItems: 'start',
      }}
    >
      {children}
    </div>
  );
}

export function Specimen({
  label,
  testId,
  style,
  children,
}: {
  label: string;
  testId?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      data-specimen={label}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        minWidth: 0,
        ...style,
      }}
    >
      <span
        style={{
          fontSize: 11,
          lineHeight: '16px',
          color: 'var(--color-text-muted)',
        }}
      >
        {label}
      </span>
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  );
}

export function registerShowcase(
  name: string,
  View: () => ReactElement,
  assertStates: () => Promise<void> | void,
  options: {
    screenshotPage?: boolean;
    bodyClass?: string;
    styleCss?: string;
    hideHost?: boolean;
  } = {},
): void {
  for (const theme of ['light', 'dark'] as const) {
    test(`${name} (${theme})`, async () => {
      await mountShowcase(<View />, {
        theme,
        bodyClass: options.bodyClass,
        styleCss: options.styleCss,
        hideHost: options.hideHost,
      });
      await assertStates();
      finishAnimations();
      if (options.screenshotPage) {
        await expect(page).toMatchScreenshot(`${name}-${theme}`);
      } else {
        await expect
          .element(page.getByTestId('showcase-surface'))
          .toMatchScreenshot(`${name}-${theme}`);
      }
    });
  }
}
