'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { BrandLogo, Icon } from '@/components/icons';
import { DropdownMenu } from '@/components/ui/dropdown_menu';
import type { MenuEntry } from '@/components/ui/dropdown_menu';
import { ErrorBoundary } from '@/components/ui/error_boundary';
import { useToast } from '@/components/ui/toast';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  activeSidebarNav,
  isPersonalViewPath,
  resolveAppLocation,
  safeNextPath,
} from '@/lib/ui/routes';
import type { SidebarNavKey } from '@/lib/ui/routes';

export interface ShellUser {
  id: string;
  email: string;
  display_name: string;
  role: 'user' | 'admin';
}

export interface ShellSession {
  id: string;
  title: string;
  updated_at: string;
}

export interface ShellSiteConfig {
  site_name: string;
  logo_url: string | null;
}

export interface AppShellProps {
  user: ShellUser;
  sessions: readonly ShellSession[];
  siteConfig: ShellSiteConfig;
  theme: 'light' | 'dark' | 'system';
  fontSize: number;
  reduceMotion: boolean;
  versionLabel: string;
  todayIso: string;
  children: ReactNode;
}

interface SessionGroup {
  label: string;
  items: readonly ShellSession[];
}

const COLLAPSE_STORAGE_KEY = 'ragbase_sidebar_collapsed';
const DEFAULT_SITE_LOGO_URL = '/assets/logo/default_logo.svg';
const collapseListeners = new Set<() => void>();

function subscribeCollapsed(listener: () => void): () => void {
  collapseListeners.add(listener);
  return () => {
    collapseListeners.delete(listener);
  };
}

function readCollapsedSnapshot(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readCollapsedServerSnapshot(): boolean {
  return false;
}

function persistCollapsed(next: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSE_STORAGE_KEY, String(next));
  } catch {
    // Collapse still applies for this page view when storage is unavailable.
  }
  for (const listener of collapseListeners) {
    listener();
  }
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function groupSessionsByDay(sessions: readonly ShellSession[], now: Date): SessionGroup[] {
  const todayKey = localDayKey(now);
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const yesterdayKey = localDayKey(yesterday);
  const groups: Record<'today' | 'yesterday' | 'earlier', ShellSession[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  };
  for (const session of sessions) {
    const updated = new Date(session.updated_at);
    const key = localDayKey(updated);
    if (key === todayKey) {
      groups.today.push(session);
    } else if (key === yesterdayKey) {
      groups.yesterday.push(session);
    } else {
      groups.earlier.push(session);
    }
  }
  const result: SessionGroup[] = [];
  if (groups.today.length > 0) result.push({ label: '今天', items: groups.today });
  if (groups.yesterday.length > 0) result.push({ label: '昨天', items: groups.yesterday });
  if (groups.earlier.length > 0) result.push({ label: '更早', items: groups.earlier });
  return result;
}

/** Persistent application shell: sidebar, responsive rail, theme and user menu. */
export function AppShell({
  user,
  sessions,
  siteConfig,
  theme,
  fontSize,
  reduceMotion,
  versionLabel,
  todayIso,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { showToast } = useToast();
  const collapsed = useSyncExternalStore(
    subscribeCollapsed,
    readCollapsedSnapshot,
    readCollapsedServerSnapshot,
  );
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);
  const [isNarrow, setIsNarrow] = useState(false);
  const [recentCollapsed, setRecentCollapsed] = useState(false);
  const [userMenuOpenPath, setUserMenuOpenPath] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const accountRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const sbToggleRef = useRef<HTMLButtonElement>(null);
  const mobileOpen = mobileOpenPath === pathname;
  const userMenuOpen = userMenuOpenPath === pathname;
  /** 侧栏当前是否可见：窄屏看抽屉，桌面看收起状态。折叠键图标据此在 panel-left / panel-right 间翻转 */
  const sidebarVisible = isNarrow ? mobileOpen : !collapsed;

  const canonicalPath = useMemo(() => resolveAppLocation(pathname, '').path, [pathname]);
  const isChatSurface =
    canonicalPath === '/' || canonicalPath === '/chat' || canonicalPath.startsWith('/chat/');
  const navKey: SidebarNavKey | null = activeSidebarNav(canonicalPath);
  const chatSessionId = canonicalPath.startsWith('/chat/')
    ? canonicalPath.slice('/chat/'.length)
    : null;
  const chatTitle = chatSessionId
    ? sessions.find((session) => session.id === chatSessionId)?.title?.trim() || '新对话'
    : '新对话';
  const isAdmin = user.role === 'admin';
  const isPersonalView = isPersonalViewPath(canonicalPath);
  const isSettingsV7 =
    canonicalPath === '/settings/account' ||
    canonicalPath === '/settings/preferences' ||
    canonicalPath === '/settings/data';
  const accountActive = canonicalPath === '/usage';
  const personalTitle =
    canonicalPath === '/ai-services'
      ? '模型服务'
      : canonicalPath === '/usage'
        ? '用量统计'
        : canonicalPath === '/about'
          ? '关于与协议'
          : canonicalPath === '/admin/site-config'
            ? '站点配置'
            : canonicalPath === '/settings' || canonicalPath.startsWith('/settings/')
              ? '设置'
              : '';
  const personalFromRef = useRef<string | null>(null);
  const previousPathRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousPathRef.current;
    if (previous !== null && previous !== canonicalPath) {
      if (isPersonalView && !isPersonalViewPath(previous)) {
        personalFromRef.current = previous;
        try {
          window.sessionStorage.setItem('ragbase_personal_from', previous);
        } catch {
          // Session storage is optional; the back fallback stays '/'.
        }
      } else if (!isPersonalView) {
        personalFromRef.current = null;
        try {
          window.sessionStorage.removeItem('ragbase_personal_from');
        } catch {
          // ignore unavailable storage
        }
      }
    }
    previousPathRef.current = canonicalPath;
  }, [canonicalPath, isPersonalView]);
  const personalBack = useCallback(() => {
    let from = personalFromRef.current || '/';
    personalFromRef.current = null;
    if (from === canonicalPath) from = '/';
    setMobileOpenPath(null);
    router.push(from);
  }, [canonicalPath, router]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : 'light';
      return;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => {
      const resolved = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = resolved;
      try {
        window.localStorage.setItem('ragbase.theme', resolved);
      } catch {
        // Theme still applies for this view when storage is unavailable.
      }
    };
    applyTheme();
    if (theme !== 'system') {
      return;
    }
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.setProperty('--fs', `${fontSize}px`);
    document.body.classList.toggle('reduce-motion', reduceMotion);
  }, [fontSize, reduceMotion]);

  useEffect(() => {
    const normalizeHash = () => {
      const resolved = resolveAppLocation(window.location.pathname, window.location.hash);
      if (resolved.redirectFrom) {
        router.replace(resolved.path);
      }
    };
    normalizeHash();
    window.addEventListener('hashchange', normalizeHash);
    return () => window.removeEventListener('hashchange', normalizeHash);
  }, [router]);

  const toggleSidebar = useCallback(() => {
    const narrow = window.matchMedia('(max-width: 980px)').matches;
    if (narrow) {
      setMobileOpenPath((current) => (current === pathname ? null : pathname));
      return;
    }
    persistCollapsed(!collapsed);
  }, [collapsed, pathname]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 980px)');
    const sync = () => setIsNarrow(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // 抽屉打开时把焦点移入导航，关闭后还给主区折叠键
  useEffect(() => {
    if (mobileOpen) {
      sidebarRef.current?.focus();
    }
  }, [mobileOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && mobileOpen) {
        setMobileOpenPath(null);
        sbToggleRef.current?.focus();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen, toggleSidebar]);

  const navigate = useCallback(
    (href: string) => {
      setMobileOpenPath(null);
      if (href === canonicalPath) {
        return;
      }
      router.push(href);
    },
    [canonicalPath, router],
  );

  const leaveToLogin = useCallback(() => {
    const next = safeNextPath(canonicalPath);
    const query = `logout=1${next === '/' ? '' : `&next=${encodeURIComponent(next)}`}`;
    router.replace(`/login?${query}`);
    router.refresh();
  }, [canonicalPath, router]);

  const logout = useCallback(async () => {
    if (loggingOut) {
      return;
    }
    setLoggingOut(true);
    try {
      await apiRequest<void>('/api/v1/auth/logout', { method: 'POST' });
      leaveToLogin();
    } catch (error) {
      showToast(getApiErrorMessage(error, '退出登录失败，当前仍处于登录状态，请稍后重试'), 'error');
    } finally {
      setLoggingOut(false);
    }
  }, [leaveToLogin, loggingOut, showToast]);

  const menuItems = useMemo<MenuEntry[]>(() => {
    const items: MenuEntry[] = [
      { id: 'settings', label: '设置', icon: 'settings', href: '/settings/account' },
      { id: 'usage', label: '用量统计', icon: 'bar-chart', href: '/usage' },
      { id: 'ai-services', label: '模型服务', icon: 'key', href: '/ai-services' },
      { id: 'about', label: '关于', icon: 'info', href: '/about', dividerBefore: true },
    ];
    if (isAdmin) {
      items.push({ id: 'site-config', label: '站点配置', icon: 'key', href: '/admin/site-config' });
    }
    items.push({
      id: 'logout',
      label: loggingOut ? '正在退出…' : '退出登录',
      icon: 'log-out',
      danger: true,
      dividerBefore: true,
      disabled: loggingOut,
      onSelect: () => {
        void logout();
      },
    });
    return items;
  }, [isAdmin, loggingOut, logout]);

  const sessionGroups = useMemo(
    () => (recentCollapsed ? [] : groupSessionsByDay(sessions, new Date(todayIso))),
    [recentCollapsed, sessions, todayIso],
  );
  const avatarText = (user.display_name || user.email || '?').trim().charAt(0).toUpperCase();

  return (
    <div
      className={`app${isPersonalView ? ' rb-personal-view' : ''}${isSettingsV7 ? ' rb-settings-mode' : ''}`}
      id="app"
    >
      <aside
        ref={sidebarRef}
        tabIndex={-1}
        className={`sidebar${collapsed ? ' is-hidden' : ''}${mobileOpen ? ' mobile-expanded' : ''}`}
        aria-label="主导航"
        role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen ? true : undefined}
      >
        <div className="sidebar-top">
          <div className="brand-logo">
            {siteConfig.logo_url && siteConfig.logo_url !== DEFAULT_SITE_LOGO_URL ? (
              <Image src={siteConfig.logo_url} alt="" width={46} height={46} unoptimized />
            ) : (
              <BrandLogo size={28} />
            )}
          </div>
          <span className="brand-name">{siteConfig.site_name}</span>
          {/* 抽屉内右上角的收起键：桌面由 CSS 隐藏，窄屏覆盖抽屉时出现 */}
          <button
            type="button"
            className="icon-btn sidebar-collapse"
            aria-label="关闭导航"
            title="关闭导航"
            onClick={() => setMobileOpenPath(null)}
          >
            <Icon name="panel-left" size={18} />
          </button>
        </div>

        <div className="new-chat-row">
          <button
            type="button"
            className="new-chat-btn"
            title="新建对话"
            onClick={() => navigate('/')}
          >
            <Icon name="message-circle" size={16} />
            <span>新建对话</span>
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="模块导航">
          <Link
            href="/knowledge-bases"
            className={`nav-item${navKey === 'knowledge-bases' ? ' active' : ''}`}
            aria-current={navKey === 'knowledge-bases' ? 'page' : undefined}
            title="知识库"
            onClick={() => setMobileOpenPath(null)}
          >
            <Icon name="book-open" size={16} />
            <span>知识库</span>
          </Link>
        </nav>

        <div className="recent-wrap">
          {sessions.length === 0 ? (
            <div className="recent-empty">还没有对话</div>
          ) : (
            <>
              <button
                type="button"
                className="recent-head"
                aria-expanded={!recentCollapsed}
                onClick={() => setRecentCollapsed((value) => !value)}
              >
                <span>最近对话</span>
                <span className="rc-count">
                  {sessions.length}
                  <Icon name={recentCollapsed ? 'chevron-down' : 'chevron-up'} size={12} />
                </span>
              </button>
              {sessionGroups.map((group) => (
                <div className="recent-group" key={group.label}>
                  <div className="recent-title">{group.label}</div>
                  {group.items.map((session) => {
                    const href = `/chat/${session.id}`;
                    const active = canonicalPath === href;
                    return (
                      <Link
                        key={session.id}
                        href={href}
                        className={`recent-item${active ? ' active' : ''}`}
                        aria-current={active ? 'page' : undefined}
                        title={session.title}
                        onClick={() => setMobileOpenPath(null)}
                      >
                        <span className="recent-ico">
                          <Icon name="message-dots" size={14} strokeWidth={2} />
                        </span>
                        <span className="recent-label">{session.title}</span>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </>
          )}
        </div>

        <div className="user-menu-wrap">
          <button
            ref={accountRef}
            type="button"
            className={`sidebar-account${accountActive ? ' is-active' : ''}`}
            aria-haspopup="menu"
            aria-expanded={userMenuOpen}
            title="账户菜单"
            onClick={() =>
              setUserMenuOpenPath((current) => (current === pathname ? null : pathname))
            }
          >
            <span className="account-avatar">{avatarText}</span>
            <span className="account-email" title={user.email} aria-label={user.email}>
              {user.email}
            </span>
            {/* 版本号仅在内部环境可见；对外界面不暴露构建信息。 */}
            {process.env.NEXT_PUBLIC_SHOW_VERSION === 'true' ? (
              <span className="version-pill" title={`当前版本 v${versionLabel}`}>
                v{versionLabel}
              </span>
            ) : null}
          </button>
          <DropdownMenu
            open={userMenuOpen}
            items={menuItems}
            onClose={() => {
              setUserMenuOpenPath(null);
              accountRef.current?.focus();
            }}
            onNavigate={navigate}
            className="user-menu"
            label="账户菜单"
          />
        </div>
      </aside>

      {mobileOpen ? (
        <div className="fg-sb-scrim" aria-hidden="true" onClick={() => setMobileOpenPath(null)} />
      ) : null}

      <main
        id="main-content"
        className={`main${isChatSurface ? ' chat-main' : ''}`}
        aria-hidden={mobileOpen ? true : undefined}
      >
        {isPersonalView ? (
          <div className="page-topbar rb-personal-topbar">
            <button
              type="button"
              className="rb-personal-back"
              aria-label="返回"
              title="返回"
              onClick={personalBack}
            >
              <Icon name="chevron-left" size={20} />
            </button>
            <span className="page-topbar-title" title={personalTitle}>
              {personalTitle}
            </span>
          </div>
        ) : (
          <div className={`page-topbar${isChatSurface ? ' page-topbar--center-title' : ''}`}>
            <button
              ref={sbToggleRef}
              type="button"
              className="sb-toggle"
              aria-label={
                isNarrow
                  ? mobileOpen
                    ? '关闭导航'
                    : '打开导航'
                  : collapsed
                    ? '显示侧边栏'
                    : '隐藏侧边栏'
              }
              title={
                isNarrow
                  ? mobileOpen
                    ? '关闭导航'
                    : '打开导航'
                  : collapsed
                    ? '显示侧边栏'
                    : '隐藏侧边栏'
              }
              aria-expanded={mobileOpen || !collapsed}
              onClick={toggleSidebar}
            >
              <Icon name={sidebarVisible ? 'panel-left' : 'panel-right'} size={18} />
            </button>
            {isChatSurface ? (
              <span className="page-topbar-title" title={chatTitle}>
                {chatTitle}
              </span>
            ) : null}
          </div>
        )}
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>
    </div>
  );
}
