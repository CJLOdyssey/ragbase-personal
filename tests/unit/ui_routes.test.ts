import { describe, expect, it } from 'vitest';
import {
  activeSidebarNav,
  isKnownAppPath,
  isProtectedPath,
  normalizeAppPath,
  resolveAppLocation,
  routeTitle,
  safeNextPath,
} from '@/lib/ui/routes';

describe('app route registry', () => {
  it('normalizes compatibility aliases and trailing slashes', () => {
    expect(normalizeAppPath('/models')).toBe('/ai-services');
    expect(normalizeAppPath('/settings/ai/')).toBe('/ai-services');
    expect(normalizeAppPath('/trash')).toBe('/settings/data');
    expect(normalizeAppPath('/settings')).toBe('/settings/account');
    expect(normalizeAppPath('/knowledge-bases/abc/')).toBe('/knowledge-bases/abc');
    expect(normalizeAppPath('/')).toBe('/');
  });

  it('drops legacy settings and memory aliases after the v7 cleanup', () => {
    expect(normalizeAppPath('/settings/general')).toBe('/settings/general');
    expect(normalizeAppPath('/settings/memory')).toBe('/settings/memory');
    expect(normalizeAppPath('/memories')).toBe('/memories');
    expect(isKnownAppPath('/settings/general')).toBe(false);
    expect(isKnownAppPath('/settings/memory')).toBe(false);
    expect(isKnownAppPath('/memories')).toBe(false);
  });

  it('resolves canonical paths, aliases and prototype hash routes with redirect origin', () => {
    expect(resolveAppLocation('/ai-services')).toEqual({ path: '/ai-services' });
    expect(resolveAppLocation('/models')).toEqual({
      path: '/ai-services',
      redirectFrom: '/models',
    });
    expect(resolveAppLocation('/trash/')).toEqual({
      path: '/settings/data',
      redirectFrom: '/trash/',
    });
    expect(resolveAppLocation('/', '#/trash')).toEqual({
      path: '/settings/data',
      redirectFrom: '#/trash',
    });
    expect(resolveAppLocation('/', '#/about')).toEqual({
      path: '/about',
      redirectFrom: '#/about',
    });
    expect(resolveAppLocation('/chat/abc', '#section')).toEqual({ path: '/chat/abc' });
  });

  it('classifies protected and public routes after normalization', () => {
    expect(isProtectedPath('/login')).toBe(false);
    expect(isProtectedPath('/register')).toBe(false);
    expect(isProtectedPath('/forgot')).toBe(false);
    expect(isProtectedPath('/privacy')).toBe(false);
    expect(isProtectedPath('/terms/')).toBe(false);
    expect(isProtectedPath('/')).toBe(true);
    expect(isProtectedPath('/models')).toBe(true);
    expect(isProtectedPath('/admin/site-config')).toBe(true);
  });

  it('maps active sidebar navigation across detail routes', () => {
    expect(activeSidebarNav('/')).toBe('chat');
    expect(activeSidebarNav('/chat/abc')).toBe('chat');
    expect(activeSidebarNav('/knowledge-bases')).toBe('knowledge-bases');
    expect(activeSidebarNav('/knowledge-base-detail')).toBeNull();
    expect(activeSidebarNav('/knowledge-bases/kb-1/import')).toBe('knowledge-bases');
    expect(activeSidebarNav('/knowledge-items')).toBeNull();
    expect(activeSidebarNav('/models')).toBeNull();
    expect(activeSidebarNav('/usage')).toBeNull();
    expect(activeSidebarNav('/settings/data')).toBeNull();
  });

  it('recognizes known dynamic routes and rejects unknown paths', () => {
    expect(isKnownAppPath('/')).toBe(true);
    expect(isKnownAppPath('/knowledge-bases/kb-1')).toBe(true);
    // 资料管理 / 资料详情 / 重建索引整簇已删除（2026-12-27），不再属于已知路由。
    expect(isKnownAppPath('/knowledge-items')).toBe(false);
    expect(isKnownAppPath('/knowledge-items/item-1/reindex')).toBe(false);
    expect(isKnownAppPath('/trash')).toBe(true);
    expect(isKnownAppPath('/unknown-page')).toBe(false);
    expect(isKnownAppPath('/chat/abc/extra')).toBe(false);
    expect(routeTitle('/chat/abc')).toBe('对话');
    expect(routeTitle('/knowledge-bases/kb-1/import')).toBe('导入资料');
    expect(routeTitle('/unknown-page')).toBe('页面不存在');
  });

  it('keeps post-login destinations internal and canonical', () => {
    expect(safeNextPath('/models')).toBe('/ai-services');
    expect(safeNextPath('/settings/data?tab=backup')).toBe('/settings/data');
    expect(safeNextPath('/login')).toBe('/');
    expect(safeNextPath('/register')).toBe('/');
    expect(safeNextPath('/forgot')).toBe('/');
    expect(safeNextPath('/forgot?from=settings')).toBe('/');
    expect(isKnownAppPath('/register')).toBe(true);
    expect(isKnownAppPath('/forgot')).toBe(true);
    expect(safeNextPath('//evil.example')).toBe('/');
    expect(safeNextPath('https://evil.example')).toBe('/');
    expect(safeNextPath('/\\evil')).toBe('/');
    expect(safeNextPath(null)).toBe('/');
  });
});
