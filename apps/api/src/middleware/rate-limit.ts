import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { Redis } from 'ioredis';
import { AppError } from '../lib/errors.js';

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxRequests = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - windowMs)
local current = redis.call('ZCARD', key)

if current >= maxRequests then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfterMs = math.max(1000, (oldestScore + windowMs) - now)
  return {0, current, retryAfterMs}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return {1, current + 1, 0}
`;

export interface RateLimitOptions {
  redis: Redis;
  keyPrefix: string;
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (req: Request) => string;
}

export function createRateLimitMiddleware(options: RateLimitOptions): RequestHandler {
  const keyGenerator = options.keyGenerator ?? ((req: Request) => req.ip ?? 'unknown');

  return async (req, res, next) => {
    try {
      if (options.redis.status === 'wait') {
        await options.redis.connect();
      }

      const key = `${options.keyPrefix}:${keyGenerator(req)}`;
      const now = Date.now();
      const member = `${now}:${randomUUID()}`;

      const rawResult = await options.redis.eval(
        SLIDING_WINDOW_LUA,
        1,
        key,
        String(now),
        String(options.windowMs),
        String(options.maxRequests),
        member,
      );

      const tuple = Array.isArray(rawResult) ? rawResult : [];
      const allowed = Number(tuple[0] ?? 0);
      const count = Number(tuple[1] ?? 0);
      const retryAfterMs = Number(tuple[2] ?? 1000);

      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - count)));

      if (allowed === 0) {
        const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
        res.setHeader('Retry-After', String(retryAfterSeconds));
        req.log.warn(
          {
            event: 'security.rate_limit_exceeded',
            keyPrefix: options.keyPrefix,
            retryAfterSeconds,
          },
          'rate limit exceeded',
        );
        next(
          new AppError({
            code: 'RATE_LIMIT_EXCEEDED',
            detail: 'Too many requests. Please try again later.',
          }),
        );
        return;
      }

      next();
    } catch (err) {
      req.log.error({ err, keyPrefix: options.keyPrefix }, 'rate limiter redis error');
      next(
        new AppError({
          code: 'DEPENDENCY_UNAVAILABLE',
          detail: 'Rate limiting service is temporarily unavailable.',
          cause: err,
        }),
      );
    }
  };
}
