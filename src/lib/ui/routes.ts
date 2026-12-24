/**
 * Application route registry and compatibility normalization shared by the
 * shell navigation, server auth guard and tests.
 */

export type SidebarNavKey = 'chat' | 'knowledge-bases' | 'ai-services';

export type AppRouteId =
  | 'home'
  | 'chat'
  | 'knowledge_bases'
  | 'knowledge_base_detail'
  | 'knowledge_base_import'
  | 'knowledge_items'
  | 'knowledge_item_detail'
  | 'knowledge_item_reindex'
  | 'ai_services'
  | 'usage'
  | 'settings_general'
  | 'settings_memory'
  | 'settings_data'
  | 'about'
  | 'admin_site_config'
  | 'privacy'
  | 'terms'
  | 'login'
  | 'register'
  | 'forgot';

export interface AppRouteDefinition {
  id: AppRouteId;
  path: string;
  title: string;
}

export interface ResolvedAppLocation {
  path: string;
  /** Original path or hash route when it was normalized to another path. */
  redirectFrom?: string;
}

export const APP_ROUTES: readonly AppRouteDefinition[] = [
  { id: 'login', path: '/login', title: '登录' },
  { id: 'register', path: '/register', title: '注册账号' },
  { id: 'forgot', path: '/forgot', title: '找回密码' },
  { id: 'privacy', path: '/privacy', title: '隐私政策' },
  { id: 'terms', path: '/terms', title: '用户协议' },
  { id: 'home', path: '/', title: '首页' },
  { id: 'chat', path: '/chat', title: '对话' },
  { id: 'knowledge_bases', path: '/knowledge-bases', title: '知识库' },
  { id: 'knowledge_base_detail', path: '/knowledge-bases/:id', title: '知识库详情' },
  { id: 'knowledge_base_import', path: '/knowledge-bases/:id/import', title: '导入资料' },
  { id: 'knowledge_items', path: '/knowledge-items', title: '资料管理' },
  { id: 'knowledge_item_detail', path: '/knowledge-items/:id', title: '资料详情' },
  { id: 'knowledge_item_reindex', path: '/knowledge-items/:id/reindex', title: '重建索引' },
  { id: 'ai_services', path: '/ai-services', title: '模型服务' },
  { id: 'usage', path: '/usage', title: '用量统计' },
  { id: 'settings_general', path: '/settings/general', title: '通用设置' },
  { id: 'settings_memory', path: '/settings/memory', title: '长期记忆' },
  { id: 'settings_data', path: '/settings/data', title: '数据与备份' },
  { id: 'about', path: '/about', title: '关于' },
  { id: 'admin_site_config', path: '/admin/site-config', title: '站点配置' },
] as const;

export const ROUTE_ALIASES: Readonly<Record<string, string>> = {
  '/models': '/ai-services',
  '/settings/ai': '/ai-services',
  '/trash': '/settings/data',
  '/memories': '/settings/memory',
};

const PUBLIC_PATHS = new Set(['/login', '/register', '/forgot', '/privacy', '/terms']);

const DYNAMIC_ROUTES: ReadonlyArray<{ pattern: RegExp; id: AppRouteId; title: string }> = [
  { pattern: /^\/chat\/[^/]+$/, id: 'chat', title: '对话' },
  { pattern: /^\/knowledge-bases\/[^/]+\/import$/, id: 'knowledge_base_import', title: '导入资料' },
  { pattern: /^\/knowledge-bases\/[^/]+$/, id: 'knowledge_base_detail', title: '知识库详情' },
  {
    pattern: /^\/knowledge-items\/[^/]+\/reindex$/,
    id: 'knowledge_item_reindex',
    title: '重建索引',
  },
  { pattern: /^\/knowledge-items\/[^/]+$/, id: 'knowledge_item_detail', title: '资料详情' },
];

function stripQueryAndTrailingSlash(input: string): string {
  const withoutQuery = input.split(/[?#]/, 1)[0] ?? '';
  if (!withoutQuery || withoutQuery === '/') {
    return '/';
  }
  return withoutQuery.replace(/\/+$/, '') || '/';
}

/**
 * Normalizes aliases and trailing slashes for a pathname. Hash-only prototype
 * routes such as `#/models` are resolved before this function.
 */
export function normalizeAppPath(pathname: string): string {
  const normalized = stripQueryAndTrailingSlash(pathname);
  return ROUTE_ALIASES[normalized] ?? normalized;
}

/**
 * Resolves a browser pathname + hash into the canonical app path. Prototype
 * hash routes (`/#/models`) are supported for bookmarked links.
 */
export function resolveAppLocation(pathname: string, hash = ''): ResolvedAppLocation {
  const rawPath = pathname || '/';
  const path = stripQueryAndTrailingSlash(rawPath);
  const hashPath = hash.startsWith('#/') ? hash.slice(1) : '';
  const requested = hashPath && (path === '/' || path === '') ? hashPath : path;
  const canonical = normalizeAppPath(requested);
  const from = hashPath && (path === '/' || path === '') ? `#${hashPath}` : rawPath;
  const normalizedRequested = stripQueryAndTrailingSlash(requested);
  if (canonical !== normalizedRequested || requested !== path) {
    return { path: canonical, redirectFrom: from };
  }
  if (normalizedRequested !== path) {
    return { path: canonical, redirectFrom: path };
  }
  return { path: canonical };
}

/** Returns whether a pathname belongs to the personal-edition route map. */
export function isKnownAppPath(pathname: string): boolean {
  const path = normalizeAppPath(pathname);
  return (
    APP_ROUTES.some((route) => route.path === path) ||
    DYNAMIC_ROUTES.some((route) => route.pattern.test(path))
  );
}

/** Returns whether a canonical path requires an authenticated session. */
export function isProtectedPath(pathname: string): boolean {
  const canonical = normalizeAppPath(pathname);
  if (PUBLIC_PATHS.has(canonical)) {
    return false;
  }
  return true;
}

/** Maps a canonical pathname to the active sidebar navigation entry. */
export function activeSidebarNav(pathname: string): SidebarNavKey | null {
  const path = normalizeAppPath(pathname);
  if (path === '/' || path === '/chat' || path.startsWith('/chat/')) {
    return 'chat';
  }
  if (
    path === '/knowledge-bases' ||
    path.startsWith('/knowledge-bases/') ||
    path === '/knowledge-items' ||
    path.startsWith('/knowledge-items/')
  ) {
    return 'knowledge-bases';
  }
  if (path === '/ai-services' || path === '/usage') {
    return 'ai-services';
  }
  return null;
}

/** Returns the route title for the current page header/document title. */
export function routeTitle(pathname: string): string {
  const path = normalizeAppPath(pathname);
  const exact = APP_ROUTES.find((route) => route.path === path);
  if (exact) {
    return exact.title;
  }
  return DYNAMIC_ROUTES.find((route) => route.pattern.test(path))?.title ?? '页面不存在';
}

/** Returns a safe post-login destination for internal paths only. */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    return '/';
  }
  const canonical = normalizeAppPath(value);
  if (canonical === '/login' || canonical === '/register' || canonical === '/forgot') {
    return '/';
  }
  return canonical;
}
