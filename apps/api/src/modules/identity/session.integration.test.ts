import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { authSuccessEnvelopeSchema, problemDetailsSchema } from '@orbitdesk/contracts';
import { sql } from 'kysely';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createRedisClient, type RedisClient } from '../../db/redis.js';
import { createLogger } from '../../lib/logger.js';
import { createRateLimitMiddleware } from '../../middleware/rate-limit.js';
import { createSessionAuthMiddleware } from '../../middleware/session-auth.js';
import { createAuthRouter } from './auth.routes.js';
import { createAuthService, hashSessionToken } from './auth.service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const REDIS_URL = process.env['REDIS_URL'] ?? 'redis://127.0.0.1:6379';
const COOKIE_NAME = 'orbitdesk_session';
const SESSION_TTL_HOURS = 168;
const ALLOWED_ORIGIN = 'http://localhost:3000';

function extractCookieToken(
  setCookieHeader: string | string[] | undefined,
  cookieName: string,
): { rawHeader: string; token: string } {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader !== undefined
      ? [setCookieHeader]
      : [];
  const prefix = `${cookieName}=`;
  const rawHeader = cookies.find((c) => c.startsWith(prefix));
  if (rawHeader === undefined) {
    throw new Error(`Expected Set-Cookie header starting with ${prefix}`);
  }
  const firstSegment = rawHeader.split(';')[0] ?? '';
  return {
    rawHeader,
    token: firstSegment.slice(prefix.length),
  };
}

describe('session auth middleware, CSRF origin check, logout, and Redis rate limiting', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  const testRateLimitPrefix = `ratelimit:test-session:${randomUUID()}`;
  let dbClient: DbClient;
  let redisClient: RedisClient;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    redisClient = createRedisClient(REDIS_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-session-%@example.com'",
    );
  });

  afterAll(async () => {
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-session-%@example.com'",
    );
    if (redisClient.redis.status === 'ready') {
      const keys = await redisClient.redis.keys(`${testRateLimitPrefix}:*`);
      if (keys.length > 0) {
        await redisClient.redis.del(...keys);
      }
    }
    await Promise.all([dbClient.close(), redisClient.close()]);
  });

  function buildTestApp(options: { loginMaxRequests?: number; rateLimitKeyPrefix?: string } = {}) {
    const authService = createAuthService({
      db: dbClient.db,
      sessionTtlHours: SESSION_TTL_HOURS,
    });
    const requireSession = createSessionAuthMiddleware({
      db: dbClient.db,
      cookieName: COOKIE_NAME,
    });
    const loginRateLimiter =
      options.loginMaxRequests !== undefined
        ? createRateLimitMiddleware({
            redis: redisClient.redis,
            keyPrefix: options.rateLimitKeyPrefix ?? testRateLimitPrefix,
            windowMs: 10_000,
            maxRequests: options.loginMaxRequests,
          })
        : undefined;

    return createApp({
      logger: createLogger({ level: 'silent' }),
      allowedOrigins: [ALLOWED_ORIGIN],
      health: {
        checkPostgres: dbClient.checkHealth,
        checkRedis: redisClient.checkHealth,
      },
      registerRoutes: (app) => {
        app.use(
          '/api/auth',
          createAuthRouter({
            authService,
            requireSession,
            cookieName: COOKIE_NAME,
            sessionTtlHours: SESSION_TTL_HOURS,
            isProduction: false,
            ...(loginRateLimiter !== undefined ? { loginRateLimiter } : {}),
          }),
        );
      },
    });
  }

  it('returns 200 for authenticated GET /api/auth/me and rejects missing/unknown cookies with 401 UNAUTHENTICATED', async () => {
    const app = buildTestApp();

    const unauthMissing = await request(app).get('/api/auth/me');
    expect(unauthMissing.status).toBe(401);
    expect(unauthMissing.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(unauthMissing.body).code).toBe('UNAUTHENTICATED');

    const unauthUnknown = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `${COOKIE_NAME}=nonexistent-opaque-token`);
    expect(unauthUnknown.status).toBe(401);
    expect(unauthUnknown.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(unauthUnknown.body).code).toBe('UNAUTHENTICATED');

    const regRes = await request(app)
      .post('/api/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        email: 'test-session-me@example.com',
        password: 'SessionMePassword#2026',
        displayName: 'Grace Hopper',
      });
    expect(regRes.status).toBe(201);
    const { token } = extractCookieToken(regRes.headers['set-cookie'], COOKIE_NAME);

    // Safe GET without Origin/Referer succeeds
    const meRes = await request(app).get('/api/auth/me').set('Cookie', `${COOKIE_NAME}=${token}`);
    expect(meRes.status).toBe(200);
    const parsedMe = authSuccessEnvelopeSchema.parse(meRes.body);
    expect(parsedMe.data.user.email).toBe('test-session-me@example.com');
    expect(parsedMe.data.user.displayName).toBe('Grace Hopper');
    expect(parsedMe.data.workspaces).toEqual([]);
    expect(parsedMe.meta.requestId).toBe(meRes.headers['x-request-id']);
  });

  it('rejects expired sessions with 401 SESSION_EXPIRED', async () => {
    const app = buildTestApp();

    const regRes = await request(app)
      .post('/api/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        email: 'test-session-expired@example.com',
        password: 'ExpiredSessionPass#2026',
        displayName: 'Expired User',
      });
    expect(regRes.status).toBe(201);
    const { token } = extractCookieToken(regRes.headers['set-cookie'], COOKIE_NAME);

    await dbClient.db
      .updateTable('sessions')
      .set({ expires_at: sql<Date>`now() - interval '1 minute'` })
      .where('token_hash', '=', hashSessionToken(token))
      .execute();

    const meRes = await request(app).get('/api/auth/me').set('Cookie', `${COOKIE_NAME}=${token}`);
    expect(meRes.status).toBe(401);
    expect(meRes.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(meRes.body).code).toBe('SESSION_EXPIRED');
  });

  it('revokes session immediately on POST /api/auth/logout and rejects subsequent replay', async () => {
    const app = buildTestApp();

    const regRes = await request(app)
      .post('/api/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        email: 'test-session-logout@example.com',
        password: 'LogoutSessionPass#2026',
        displayName: 'Logout User',
      });
    expect(regRes.status).toBe(201);
    const { token } = extractCookieToken(regRes.headers['set-cookie'], COOKIE_NAME);

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', `${COOKIE_NAME}=${token}`);
    expect(logoutRes.status).toBe(204);

    const { rawHeader: clearHeader, token: clearedToken } = extractCookieToken(
      logoutRes.headers['set-cookie'],
      COOKIE_NAME,
    );
    expect(clearedToken).toBe('');
    expect(clearHeader).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');

    const dbSession = await dbClient.db
      .selectFrom('sessions')
      .select(['revoked_at'])
      .where('token_hash', '=', hashSessionToken(token))
      .executeTakeFirstOrThrow();
    expect(dbSession.revoked_at).not.toBeNull();

    const replayRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `${COOKIE_NAME}=${token}`);
    expect(replayRes.status).toBe(401);
    expect(replayRes.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(replayRes.body).code).toBe('UNAUTHENTICATED');
  });

  it('enforces CSRF Origin/Referer allowlist on mutating requests', async () => {
    const app = buildTestApp();

    const badOriginRes = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'test-session-csrf@example.com', password: 'SomePassword#2026' });
    expect(badOriginRes.status).toBe(403);
    expect(badOriginRes.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(badOriginRes.body).code).toBe('CSRF_ORIGIN_MISMATCH');

    const badRefererRes = await request(app)
      .post('/api/auth/login')
      .set('Referer', 'https://evil.example/login')
      .send({ email: 'test-session-csrf@example.com', password: 'SomePassword#2026' });
    expect(badRefererRes.status).toBe(403);
    expect(problemDetailsSchema.parse(badRefererRes.body).code).toBe('CSRF_ORIGIN_MISMATCH');

    const missingHeadersRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'test-session-csrf@example.com', password: 'SomePassword#2026' });
    expect(missingHeadersRes.status).toBe(403);
    expect(problemDetailsSchema.parse(missingHeadersRes.body).code).toBe('CSRF_ORIGIN_MISMATCH');

    // Valid Referer fallback when Origin is absent passes CSRF check (reaches login -> 401)
    const validRefererRes = await request(app)
      .post('/api/auth/login')
      .set('Referer', `${ALLOWED_ORIGIN}/login`)
      .send({ email: 'test-session-csrf-missing@example.com', password: 'SomePassword#2026' });
    expect(validRefererRes.status).toBe(401);
    expect(problemDetailsSchema.parse(validRefererRes.body).code).toBe('INVALID_CREDENTIALS');
  });

  it('enforces Redis sliding-window rate limiting with 429 RATE_LIMIT_EXCEEDED and Retry-After', async () => {
    const app = buildTestApp({
      loginMaxRequests: 3,
      rateLimitKeyPrefix: `${testRateLimitPrefix}:login`,
    });

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ email: 'test-session-rl@example.com', password: 'WrongPassword#2026' });
      expect(res.status).toBe(401);
    }

    const throttledRes = await request(app)
      .post('/api/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: 'test-session-rl@example.com', password: 'WrongPassword#2026' });

    expect(throttledRes.status).toBe(429);
    expect(throttledRes.headers['content-type']).toContain('application/problem+json');
    const retryAfter = Number.parseInt(String(throttledRes.headers['retry-after'] ?? ''), 10);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(problemDetailsSchema.parse(throttledRes.body).code).toBe('RATE_LIMIT_EXCEEDED');
  });
});
