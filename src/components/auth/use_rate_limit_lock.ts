'use client';

import { useCallback, useEffect, useState } from 'react';

export interface RateLimitLock {
  /** 剩余锁定秒数，0 表示未锁定。 */
  remaining: number;
  locked: boolean;
  start: (seconds: number) => void;
  clear: () => void;
}

/**
 * 认证提交限流倒计时：服务端返回 `AUTH_LOGIN_RATE_LIMITED` 后锁定提交按钮，
 * 按秒刷新剩余时间，到期自动解除。
 */
export function useRateLimitLock(): RateLimitLock {
  const [deadline, setDeadline] = useState(0);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (!deadline) return;
    let active = true;
    const update = () => {
      if (!active) return;
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) setDeadline(0);
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [deadline]);

  const start = useCallback((seconds: number) => {
    const safe = Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : 60;
    setDeadline(Date.now() + safe * 1000);
    setRemaining(safe);
  }, []);

  const clear = useCallback(() => {
    setDeadline(0);
    setRemaining(0);
  }, []);

  return { remaining, locked: remaining > 0, start, clear };
}
