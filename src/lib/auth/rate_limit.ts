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
  del?(...keys: string[]): Promise<number>;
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

export const AUTH_FAILURE_LIMITS = {
  windowMs: 15 * 60_000,
  loginEmailIpMax: 5,
  loginIpMax: 20,
  codeEmailMax: 10,
  codeIpMax: 50,
} as const;

export type AuthFailureScope = 'email' | 'ip';

export type AuthFailureDecision =
  { allowed: true } | { allowed: false; scope: AuthFailureScope; retryAfterSeconds: number };

const CHECK_TWO_SCRIPT = `
local now = tonumber(ARGV[1])
local keyA = KEYS[1]
local keyB = KEYS[2]
local maxA = tonumber(ARGV[2])
local maxB = tonumber(ARGV[3])
local window = tonumber(ARGV[4])

local function retryFor(key)
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  if #oldest < 2 then
    return 1
  end
  local remaining = tonumber(oldest[2]) + window - now
  local seconds = math.ceil(remaining / 1000)
  if seconds < 1 then seconds = 1 end
  return seconds
end

if maxA > 0 and redis.call('ZCARD', keyA) >= maxA then
  return {0, 'email', retryFor(keyA)}
end
if redis.call('ZCARD', keyB) >= maxB then
  return {0, 'ip', retryFor(keyB)}
end
return {1, 'ok', 0}
`;

const RECORD_FAILURE_SCRIPT = `
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local member = ARGV[3]
for i = 1, #KEYS do
  local key = KEYS[i]
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  redis.call('ZADD', key, now, member)
  redis.call('PEXPIRE', key, window + 60000)
end
return 1
`;

function parseFailureDecision(raw: unknown): AuthFailureDecision {
  if (!Array.isArray(raw) || raw.length < 3) {
    throw new Error('Unexpected rate limiter response');
  }
  if (Number(raw[0]) === 1) {
    return { allowed: true };
  }
  return {
    allowed: false,
    scope: raw[1] === 'ip' ? 'ip' : 'email',
    retryAfterSeconds: Math.max(1, Math.ceil(Number(raw[2]) || 1)),
  };
}

function failureKeys(namespace: 'login' | 'reset' | 'code', subject: string, ip: string) {
  return {
    subjectKey: `auth:${namespace}:subject:${sha256Hex(subject)}`,
    ipKey: `auth:${namespace}:ip:${sha256Hex(ip)}`,
  };
}

async function checkFailurePair(
  redis: RedisEvalClient,
  keys: { subjectKey: string; ipKey: string },
  subjectMax: number,
  ipMax: number,
  nowMs: number,
): Promise<AuthFailureDecision> {
  const raw = await redis.eval(
    CHECK_TWO_SCRIPT,
    2,
    keys.subjectKey,
    keys.ipKey,
    nowMs,
    subjectMax,
    ipMax,
    AUTH_FAILURE_LIMITS.windowMs,
  );
  return parseFailureDecision(raw);
}

async function recordFailurePair(
  redis: RedisEvalClient,
  keys: string[],
  nowMs: number,
): Promise<void> {
  const member = `${nowMs}:${randomUUID()}`;
  await redis.eval(
    RECORD_FAILURE_SCRIPT,
    keys.length,
    ...keys,
    nowMs,
    AUTH_FAILURE_LIMITS.windowMs,
    member,
  );
}

/**
 * Failure-based sliding-window limiter for password login, reset submission
 * and OTP verification. Only failed attempts consume quota; a successful login
 * or verification clears the subject-scoped bucket so users are never locked.
 */
export class AuthFailureLimiter {
  constructor(
    private readonly redis: RedisEvalClient,
    private readonly now: () => number = Date.now,
  ) {}

  checkPasswordLogin(email: string, ip: string): Promise<AuthFailureDecision> {
    return checkFailurePair(
      this.redis,
      failureKeys('login', `login:${email}`, ip),
      AUTH_FAILURE_LIMITS.loginEmailIpMax,
      AUTH_FAILURE_LIMITS.loginIpMax,
      this.now(),
    );
  }

  recordPasswordLoginFailure(email: string, ip: string): Promise<void> {
    const keys = failureKeys('login', `login:${email}`, ip);
    return recordFailurePair(this.redis, [keys.subjectKey, keys.ipKey], this.now());
  }

  clearPasswordLoginFailure(email: string, ip: string): Promise<number> {
    return (
      this.redis.del?.(failureKeys('login', `login:${email}`, ip).subjectKey) ?? Promise.resolve(0)
    );
  }

  checkPasswordReset(email: string | null, ip: string): Promise<AuthFailureDecision> {
    const subject = email ? `reset:${email}` : `reset:ticket:${ip}`;
    return checkFailurePair(
      this.redis,
      failureKeys('reset', subject, ip),
      email ? AUTH_FAILURE_LIMITS.loginEmailIpMax : 0,
      AUTH_FAILURE_LIMITS.loginIpMax,
      this.now(),
    );
  }

  recordPasswordResetFailure(email: string | null, ip: string): Promise<void> {
    const subject = email ? `reset:${email}` : `reset:ticket:${ip}`;
    const keys = failureKeys('reset', subject, ip);
    return recordFailurePair(this.redis, [keys.subjectKey, keys.ipKey], this.now());
  }

  clearPasswordResetFailure(email: string | null, ip: string): Promise<number> {
    if (!email) {
      return Promise.resolve(0);
    }
    return (
      this.redis.del?.(failureKeys('reset', `reset:${email}`, ip).subjectKey) ?? Promise.resolve(0)
    );
  }

  checkCodeVerify(scope: string, ip: string): Promise<AuthFailureDecision> {
    return checkFailurePair(
      this.redis,
      failureKeys('code', `code:${scope}`, ip),
      AUTH_FAILURE_LIMITS.codeEmailMax,
      AUTH_FAILURE_LIMITS.codeIpMax,
      this.now(),
    );
  }

  recordCodeVerifyFailure(scope: string, ip: string): Promise<void> {
    const keys = failureKeys('code', `code:${scope}`, ip);
    return recordFailurePair(this.redis, [keys.subjectKey, keys.ipKey], this.now());
  }

  clearCodeVerifyFailure(scope: string, ip: string): Promise<number> {
    return (
      this.redis.del?.(failureKeys('code', `code:${scope}`, ip).subjectKey) ?? Promise.resolve(0)
    );
  }
}

export function buildLoginRateLimitError(decision: { retryAfterSeconds: number }): {
  code: 'AUTH_LOGIN_RATE_LIMITED';
  status: 429;
  message: string;
  details: { retry_after_seconds: number };
  headers: Record<string, string>;
} {
  const retryAfter = String(decision.retryAfterSeconds);
  return {
    code: 'AUTH_LOGIN_RATE_LIMITED',
    status: 429,
    message: `尝试过于频繁，请在 ${retryAfter} 秒后重试`,
    details: { retry_after_seconds: decision.retryAfterSeconds },
    headers: {
      'Retry-After': retryAfter,
      'RateLimit-Remaining': '0',
    },
  };
}
