import { Redis } from 'ioredis';
import type { Logger } from 'pino';

export interface RedisClient {
  redis: Redis;
  checkHealth: () => Promise<boolean>;
  close: () => Promise<void>;
}

export function createRedisClient(redisUrl: string, logger?: Logger): RedisClient {
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  });

  redis.on('error', (err) => {
    logger?.error({ err }, 'redis client error');
  });

  return {
    redis,
    async checkHealth(): Promise<boolean> {
      try {
        if (redis.status === 'wait') {
          await redis.connect();
        }
        const response = await redis.ping();
        return response === 'PONG';
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      if (redis.status === 'end') {
        return;
      }
      try {
        await redis.quit();
      } catch {
        redis.disconnect();
      }
    },
  };
}
