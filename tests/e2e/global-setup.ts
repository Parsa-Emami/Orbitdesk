import { spawnSync } from 'node:child_process';
import { Redis } from 'ioredis';

const DEFAULT_DATABASE_URL = 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6379';
const RATE_LIMIT_KEY_PATTERNS = ['ratelimit:*', 'rl:*'] as const;

export async function clearRateLimitKeys(redisUrl: string): Promise<void> {
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  });

  try {
    await redis.connect();
    for (const pattern of RATE_LIMIT_KEY_PATTERNS) {
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', '100');
        cursor = nextCursor;
        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } while (cursor !== '0');
    }
  } finally {
    if (redis.status !== 'end') {
      try {
        await redis.quit();
      } catch {
        redis.disconnect();
      }
    }
  }
}

export default async function globalSetup(): Promise<void> {
  const result = spawnSync('npx', ['tsx', 'db/seeds/seed.ts'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      DATABASE_URL: process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL,
    },
  });

  if (result.error !== undefined) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`E2E globalSetup seed failed with exit code ${String(result.status)}`);
  }

  await clearRateLimitKeys(process.env['REDIS_URL'] ?? DEFAULT_REDIS_URL);
}
