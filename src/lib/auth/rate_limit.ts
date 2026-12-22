import { randomUUID } from 'node:crypto';
import { sha256Hex } from './crypto';

export const AUTH_RATE_LIMITS = {
  emailShortWindowMs: 60_000,
  emailShortMax: 1,
  emailHourWindowMs: 3_600_000,
  emailHourMax: 5,
  ipHourWindowMs: 3_600_000,
  ipHourMax: 20,
} as const;

export type AuthRateLimitScope = 'email' | 'ip';

export type AuthRateLimitDecision =
  { allowed: true } | { allowed: false; scope: AuthRateLimitScope; retryAfterSeconds: number };

export interface RedisEvalClient {
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
}

const CONSUME_SCRIPT = `
local now = tonumber(ARGV[1])
local emailKey = KEYS[1]
local ipKey = KEYS[2]

redis.call('ZREMRANGEBYSCORE', emailKey, '-inf', now - 3600000)
redis.call('ZREMRANGEBYSCORE', ipKey, '-inf', now - 3600000)

local function retryFor(key, minScore, windowMs)
  local oldest = redis.call('ZRANGEBYSCORE', key, '(' .. tostring(minScore), '+inf', 'LIMIT', 0, 1, 'WITHSCORES')
  if #oldest < 2 then
    return 1
  end
  local remaining = tonumber(oldest[2]) + windowMs - now
  local seconds = math.ceil(remaining / 1000)
  if seconds < 1 then seconds = 1 end
  return seconds
end

local recentEmail = redis.call('ZCOUNT', emailKey, '(' .. tostring(now - 60000), '+inf')
if recentEmail >= 1 then
  return {0, 'email', retryFor(emailKey, now - 60000, 60000)}
end

local hourlyEmail = redis.call('ZCARD', emailKey)
if hourlyEmail >= 5 then
  local oldest = redis.call('ZRANGE', emailKey, 0, 0, 'WITHSCORES')
  local remaining = tonumber(oldest[2]) + 3600000 - now
  local seconds = math.ceil(remaining / 1000)
  if seconds < 1 then seconds = 1 end
  return {0, 'email', seconds}
end

local hourlyIp = redis.call('ZCARD', ipKey)
if hourlyIp >= 20 then
  local oldest = redis.call('ZRANGE', ipKey, 0, 0, 'WITHSCORES')
  local remaining = tonumber(oldest[2]) + 3600000 - now
  local seconds = math.ceil(remaining / 1000)
  if seconds < 1 then seconds = 1 end
  return {0, 'ip', seconds}
end

local member = ARGV[2]
redis.call('ZADD', emailKey, now, member)
redis.call('ZADD', ipKey, now, member)
redis.call('PEXPIRE', emailKey, 3660000)
redis.call('PEXPIRE', ipKey, 3660000)
return {1, 'ok', 0}
`;

/**
 * Atomic sliding-window rate limiter for verification-code sends.
 *
 * Each email may send once per 60 seconds and five times per hour; each IP may
 * send twenty times per hour. Failed or rate-limited checks do not consume a
 * slot, while an allowed attempt is consumed before SMTP delivery to protect
 * the mail provider even when delivery fails.
 */
export class AuthRateLimiter {
  constructor(
    private readonly redis: RedisEvalClient,
    private readonly now: () => number = Date.now,
  ) {}

  async consumeSend(email: string, ip: string): Promise<AuthRateLimitDecision> {
    const nowMs = this.now();
    const emailKey = `auth:send:email:${sha256Hex(email)}`;
    const ipKey = `auth:send:ip:${sha256Hex(ip)}`;
    const member = `${nowMs}:${randomUUID()}`;
    const raw = await this.redis.eval(CONSUME_SCRIPT, 2, emailKey, ipKey, nowMs, member);
    if (!Array.isArray(raw) || raw.length < 3) {
      throw new Error('Unexpected rate limiter response');
    }
    const allowed = Number(raw[0]) === 1;
    if (allowed) {
      return { allowed: true };
    }
    const scope = raw[1] === 'ip' ? 'ip' : 'email';
    const retryAfterSeconds = Math.max(1, Math.ceil(Number(raw[2]) || 1));
    return { allowed: false, scope, retryAfterSeconds };
  }
}

export function buildAuthRateLimitError(decision: {
  scope: AuthRateLimitScope;
  retryAfterSeconds: number;
}) {
  const retryAfter = String(decision.retryAfterSeconds);
  const headers = {
    'Retry-After': retryAfter,
    'RateLimit-Remaining': '0',
  };
  if (decision.scope === 'ip') {
    return {
      code: 'AUTH_IP_RATE_LIMITED' as const,
      status: 429,
      message: `当前网络发送验证码过于频繁，请在 ${retryAfter} 秒后重试`,
      details: { retry_after_seconds: decision.retryAfterSeconds },
      headers,
    };
  }
  return {
    code: 'AUTH_EMAIL_RATE_LIMITED' as const,
    status: 429,
    message: `验证码发送过于频繁，请在 ${retryAfter} 秒后重试`,
    details: { retry_after_seconds: decision.retryAfterSeconds },
    headers,
  };
}
