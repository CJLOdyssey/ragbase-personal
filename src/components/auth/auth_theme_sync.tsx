'use client';

import { useEffect } from 'react';

/**
 * 独立认证页没有应用壳设置主题，挂载时把本地记住的主题写入 `html[data-theme]`，
 * 深色入口保持 `localStorage['ragbase.theme'] → html[data-theme]` 与全站一致。
 */
export function AuthThemeSync() {
  useEffect(() => {
    const root = document.documentElement;
    if (root.dataset.theme) return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem('ragbase.theme');
    } catch {
      stored = null;
    }
    root.dataset.theme = stored === 'dark' ? 'dark' : 'light';
  }, []);
  return null;
}
