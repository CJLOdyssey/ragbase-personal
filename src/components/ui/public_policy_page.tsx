'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { BrandLogo, Icon } from '@/components/icons';
import { ShieldGlyph } from '@/components/ui/shield_glyph';
import type { PublicLegalViewModel } from '@/lib/ui/public_legal';
import './public_policy_page.css';

export interface PublicPolicyPageProps {
  model: PublicLegalViewModel;
  /** Authenticated user's stored theme; null lets the public page read local preference. */
  initialTheme?: 'light' | 'dark' | null;
}

export function PublicPolicyPage({ model, initialTheme = null }: PublicPolicyPageProps) {
  const sections = model.sections;
  const firstSectionId = sections[0]?.id ?? '';
  const [activeId, setActiveId] = useState(firstSectionId);
  const headerRef = useRef<HTMLElement>(null);
  const h1Ref = useRef<HTMLHeadingElement>(null);
  const rafRef = useRef(0);

  const backControl = useMemo(
    () => (
      <Link className="rb-legal-back" href={model.back.href}>
        <Icon name="arrow-left" size={15} />
        <span>{model.back.label}</span>
      </Link>
    ),
    [model.back.href, model.back.label],
  );

  const brandControl = useMemo(
    () => (
      <Link
        className="rb-legal-brand"
        href={model.back.href}
        aria-label={model.back.brandAriaLabel}
      >
        <span className="rb-legal-brandlogo" aria-hidden="true">
          {model.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={model.logoUrl} alt="" width={32} height={32} />
          ) : (
            <BrandLogo size={32} />
          )}
        </span>
        <span className="rb-legal-brandname">{model.siteName}</span>
      </Link>
    ),
    [model.back.brandAriaLabel, model.back.href, model.logoUrl, model.siteName],
  );

  const headerHeight = () => headerRef.current?.offsetHeight ?? 60;

  const updateActive = useCallback(() => {
    const list = Array.from(document.querySelectorAll<HTMLElement>('.rb-legal .rb-doc-section'));
    if (list.length === 0) return;
    const probe = headerHeight() + 28;
    let current = list[0]!.id;
    for (const section of list) {
      if (section.getBoundingClientRect().top <= probe) current = section.id;
    }
    if (window.innerHeight + window.pageYOffset >= document.documentElement.scrollHeight - 4) {
      current = list[list.length - 1]!.id;
    }
    setActiveId((prev) => (prev === current ? prev : current));
  }, []);

  const handleTocClick = (id: string) => {
    const section = document.getElementById(id);
    if (!section) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const top = section.getBoundingClientRect().top + window.pageYOffset - headerHeight() - 14;
    try {
      window.scrollTo({ top: top < 0 ? 0 : top, behavior: reduceMotion ? 'auto' : 'smooth' });
    } catch {
      window.scrollTo(0, top < 0 ? 0 : top);
    }
    setActiveId(id);
    const heading = section.querySelector<HTMLHeadingElement>('h2');
    if (heading?.focus) {
      try {
        heading.focus({ preventScroll: true });
      } catch {
        heading.focus();
      }
    }
  };

  const handleTocButtonClick = (event: MouseEvent<HTMLButtonElement>, id: string) => {
    const details = event.currentTarget.closest('details');
    if (details) details.open = false;
    handleTocClick(id);
  };

  const renderTocButton = (section: (typeof sections)[number], mobile: boolean) => {
    const active = activeId === section.id;
    return (
      <button
        key={`${mobile ? 'm' : 'd'}-${section.id}`}
        type="button"
        className={`rb-legal-toclink${active ? ' is-active' : ''}`}
        data-legal-target={section.id}
        aria-current={active ? 'location' : undefined}
        onClick={(event) => handleTocButtonClick(event, section.id)}
      >
        {section.heading}
      </button>
    );
  };

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    let next: 'light' | 'dark' = 'light';
    if (initialTheme === 'dark' || initialTheme === 'light') {
      next = initialTheme;
    } else {
      try {
        next = localStorage.getItem('ragbase.theme') === 'dark' ? 'dark' : 'light';
      } catch {
        next = 'light';
      }
    }
    root.dataset.theme = next;
    return () => {
      if (previous) root.dataset.theme = previous;
      else delete root.dataset.theme;
    };
  }, [initialTheme]);

  useEffect(() => {
    const onScroll = () => {
      if (rafRef.current) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = 0;
        updateActive();
      });
    };
    const onResize = () => updateActive();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      updateActive();
    });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [updateActive]);

  const handleBackToTop = () => {
    try {
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch {
      window.scrollTo(0, 0);
    }
    if (firstSectionId) setActiveId(firstSectionId);
    const heading = h1Ref.current;
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      try {
        heading.focus({ preventScroll: true });
      } catch {
        heading.focus();
      }
    }
  };

  const year = new Date().getFullYear();

  const renderFooterLink = (link: (typeof model.footerLinks)[number]) => {
    const props = {
      className: 'rb-legal-footlink',
      ...(link.active ? { 'aria-current': 'page' as const } : {}),
    };
    return link.external ? (
      <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer" {...props}>
        {link.label}
      </a>
    ) : (
      <Link key={link.label} href={link.href} {...props}>
        {link.label}
      </Link>
    );
  };

  return (
    <div className="public-doc-page rb-legal" data-legal={model.kind}>
      <header className="rb-legal-header" ref={headerRef}>
        <div className="rb-legal-header-inner">
          {brandControl}
          {backControl}
        </div>
      </header>
      <main className="rb-legal-main">
        <div className="rb-legal-grid">
          <aside className="rb-legal-aside" aria-label="本页目录">
            <div className="rb-legal-toctitle">
              <Icon name="list" size={14} />
              <span>本页目录</span>
            </div>
            <nav className="rb-legal-toc" aria-label={`${model.title}目录`}>
              {sections.map((section) => renderTocButton(section, false))}
            </nav>
          </aside>
          <article className="rb-legal-article" aria-labelledby="rbLegalTitle">
            <header className="rb-legal-head">
              <span className="rb-legal-eyebrow">
                <ShieldGlyph size={13} />
                <span>合规与政策</span>
              </span>
              <h1 id="rbLegalTitle" ref={h1Ref}>
                {model.title}
              </h1>
              <p className="rb-legal-lead">{model.lead}</p>
              <dl className="rb-legal-meta">
                <div>
                  <dt>版本</dt>
                  <dd>{model.version}</dd>
                </div>
                <div>
                  <dt>生效日期</dt>
                  <dd>{model.effectiveDate}</dd>
                </div>
                <div>
                  <dt>运营方</dt>
                  <dd>{model.operator}</dd>
                </div>
              </dl>
            </header>
            <details className="rb-legal-tocm">
              <summary>
                <span>
                  <Icon name="list" size={15} />
                  <span>本页目录</span>
                </span>
                <em>{sections.length} 节</em>
              </summary>
              <nav className="rb-legal-toc rb-legal-toc--mobile" aria-label={`${model.title}目录`}>
                {sections.map((section) => renderTocButton(section, true))}
              </nav>
            </details>
            <div className="rb-legal-content">
              {sections.map((section) => (
                <section
                  key={section.id}
                  id={section.id}
                  className="rb-doc-section"
                  aria-labelledby={`${section.id}-title`}
                >
                  <h2 id={`${section.id}-title`} tabIndex={-1}>
                    {section.heading}
                  </h2>
                  {section.paragraphs.map((text, index) => (
                    <p key={`p-${index}`}>{text}</p>
                  ))}
                  {section.bullets.length > 0 ? (
                    <ul>
                      {section.bullets.map((text, index) => (
                        <li key={`li-${index}`}>{text}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ))}
            </div>
            <div className="rb-legal-end">
              <button
                type="button"
                className="rb-legal-topbtn"
                data-legal-top="1"
                onClick={handleBackToTop}
              >
                <Icon name="chevron-up" size={15} />
                <span>回到顶部</span>
              </button>
            </div>
          </article>
        </div>
      </main>
      <footer className="rb-legal-footer" aria-label="公开站点页脚">
        <div className="rb-legal-footer-inner">
          <div className="rb-legal-footmeta">
            <span className="rb-legal-footbrand">
              © {year} {model.siteName}
            </span>
            {model.icpNumber ? (
              <>
                <span className="rb-legal-footdot" aria-hidden="true">
                  ·
                </span>
                <span>{model.icpNumber}</span>
              </>
            ) : null}
            <span className="rb-legal-footdot" aria-hidden="true">
              ·
            </span>
            <a className="rb-legal-footlink" href={`mailto:${model.contactEmail}`}>
              {model.contactEmail}
            </a>
          </div>
          <nav className="rb-legal-footnav" aria-label="协议与政策">
            {model.footerLinks.map(renderFooterLink)}
          </nav>
        </div>
      </footer>
    </div>
  );
}
