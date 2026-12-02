import { apiSuccessEnvelopeSchema, problemDetailsSchema } from '@orbitdesk/contracts';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z, ZodError } from 'zod';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { AppError } from './lib/errors.js';
import { createRateLimitMiddleware } from './middleware/rate-limit.js';

describe('Express server shell', () => {
  it('GET /api/health/live returns 200 with envelope and matching X-Request-Id', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
    });

    const res = await request(app).get('/api/health/live');

    expect(res.status).toBe(200);
    const requestIdHeader = res.headers['x-request-id'];
    expect(typeof requestIdHeader).toBe('string');

    const parsed = apiSuccessEnvelopeSchema(z.object({ status: z.literal('ok') })).parse(res.body);
    expect(parsed.data).toEqual({ status: 'ok' });
    expect(parsed.meta.requestId).toBe(requestIdHeader);
  });

  it('GET /api/health/ready returns 200 when postgres and redis are healthy', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
    });

    const res = await request(app).get('/api/health/ready');

    expect(res.status).toBe(200);
    const parsed = apiSuccessEnvelopeSchema(
      z.object({
        status: z.literal('ok'),
        postgres: z.literal('up'),
        redis: z.literal('up'),
      }),
    ).parse(res.body);
    expect(parsed.data).toEqual({ status: 'ok', postgres: 'up', redis: 'up' });
    expect(parsed.meta.requestId).toBe(res.headers['x-request-id']);
  });

  it('GET /api/health/ready returns 503 Problem Details when postgres is down', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => false,
        checkRedis: async () => true,
      },
    });

    const res = await request(app).get('/api/health/ready');

    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(typeof res.headers['x-request-id']).toBe('string');

    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(problem.status).toBe(503);
    expect(problem.requestId).toBe(res.headers['x-request-id']);
  });

  it('GET /api/health/ready returns 503 Problem Details when redis is down', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => false,
      },
    });

    const res = await request(app).get('/api/health/ready');

    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(problem.status).toBe(503);
  });

  it('preserves incoming X-Request-Id header on success and error responses', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
    });

    const customId = 'req_custom_trace_123';
    const liveRes = await request(app).get('/api/health/live').set('X-Request-Id', customId);
    expect(liveRes.status).toBe(200);
    expect(liveRes.headers['x-request-id']).toBe(customId);
    expect(liveRes.body.meta.requestId).toBe(customId);

    const notFoundRes = await request(app).get('/api/does-not-exist').set('X-Request-Id', customId);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers['x-request-id']).toBe(customId);
    expect(notFoundRes.body.requestId).toBe(customId);
  });

  it('returns 404 RFC 9457 Problem Details for unknown routes', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
    });

    const res = await request(app).get('/api/unknown-route');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('RESOURCE_NOT_FOUND');
    expect(problem.status).toBe(404);
  });

  it('maps AppError to RFC 9457 Problem Details', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      registerRoutes: (instance) => {
        instance.get('/api/test/conflict', (_req, _res, next) => {
          next(
            new AppError({
              code: 'VERSION_CONFLICT',
              detail: 'Work item was modified by another request.',
            }),
          );
        });
      },
    });

    const res = await request(app).get('/api/test/conflict');

    expect(res.status).toBe(409);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('VERSION_CONFLICT');
    expect(problem.title).toBe('Version Conflict');
    expect(problem.detail).toBe('Work item was modified by another request.');
  });

  it('sanitizes unexpected errors into 500 INTERNAL_SERVER_ERROR without leaking details', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      registerRoutes: (instance) => {
        instance.get('/api/test/boom', () => {
          throw new Error('db password leaked');
        });
      },
    });

    const res = await request(app).get('/api/test/boom');

    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('INTERNAL_SERVER_ERROR');
    expect(problem.status).toBe(500);

    const rawBody = JSON.stringify(res.body);
    expect(rawBody).not.toContain('db password leaked');
    expect(rawBody).not.toContain('at ');
  });

  it('GET /api/openapi.json returns the generated OpenAPI 3.1 document', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
    });

    const res = await request(app).get('/api/openapi.json');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.openapi).toBe('3.1.0');

    const paths = res.body.paths as Record<string, unknown>;
    expect(Object.keys(paths)).toContain('/api/health/live');
    expect(Object.keys(paths)).toContain('/api/workspaces/{workspaceId}/work-items');
    expect(Object.keys(paths)).toContain(
      '/api/workspaces/{workspaceId}/work-items/{workItemId}/approval/decide',
    );

    const components = res.body.components as { schemas: Record<string, unknown> };
    expect(Object.keys(components.schemas)).toEqual(
      expect.arrayContaining(['ProblemDetails', 'WorkItem', 'Approval']),
    );
  });

  it('serves the Scalar API reference at /api/docs when API docs are enabled', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      enableApiDocs: true,
    });

    const res = await request(app).get('/api/docs');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('/api/openapi.json');
    expect(res.text).toContain('cdn.jsdelivr.net');

    const csp = res.headers['content-security-policy'] ?? '';
    expect(csp).toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).toMatch(/script-src[^;]*https:\/\/cdn\.jsdelivr\.net/);
    expect(csp).toMatch(/style-src[^;]*'unsafe-inline'/);
    expect(csp).toMatch(/font-src[^;]*https:\/\/fonts\.scalar\.com/);
    expect(csp).toContain("default-src 'self'");
  });

  it('returns 404 Problem Details for /api/docs when API docs are disabled', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
    });

    const res = await request(app).get('/api/docs');

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('keeps the strict default CSP on other routes while API docs are enabled', async () => {
    const app = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      enableApiDocs: true,
    });

    const res = await request(app).get('/api/health/live');

    expect(res.status).toBe(200);
    const csp = res.headers['content-security-policy'] ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toMatch(/script-src 'self'(;|$)/);
    expect(csp).not.toContain('cdn.jsdelivr.net');
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it('isolates rate-limit buckets per X-Forwarded-For client IP when trustProxyHops is configured', async () => {
    const counts = new Map<string, number>();
    const stubRedis = {
      status: 'ready',
      eval: async (
        _script: string,
        _numKeys: number,
        key: string,
        _now: string,
        _windowMs: string,
        maxRequestsStr: string,
      ) => {
        const maxRequests = Number(maxRequestsStr);
        const current = counts.get(key) ?? 0;
        if (current >= maxRequests) {
          return [0, current, 60_000];
        }
        counts.set(key, current + 1);
        return [1, current + 1, 0];
      },
    } as unknown as Redis;

    const limiter = createRateLimitMiddleware({
      redis: stubRedis,
      keyPrefix: 'ratelimit:test:proxy',
      windowMs: 60_000,
      maxRequests: 1,
    });

    const proxiedApp = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      trustProxyHops: 1,
      registerRoutes: (expressApp) => {
        expressApp.get('/api/test-ip', limiter, (req, res) => {
          res.status(200).json({ ip: req.ip });
        });
      },
    });

    // Client A exhausts its limit; spoofed leftmost header entry is ignored with 1 trusted hop
    const clientA1 = await request(proxiedApp)
      .get('/api/test-ip')
      .set('X-Forwarded-For', '198.51.100.99, 203.0.113.10');
    expect(clientA1.status).toBe(200);
    expect(clientA1.body.ip).toBe('203.0.113.10');

    const clientA2 = await request(proxiedApp)
      .get('/api/test-ip')
      .set('X-Forwarded-For', '203.0.113.10');
    expect(clientA2.status).toBe(429);

    // Client B behind the same proxy still succeeds in its own bucket
    const clientB1 = await request(proxiedApp)
      .get('/api/test-ip')
      .set('X-Forwarded-For', '203.0.113.20');
    expect(clientB1.status).toBe(200);
    expect(clientB1.body.ip).toBe('203.0.113.20');

    // Without trustProxyHops, X-Forwarded-For is ignored so clients cannot spoof their IP
    const directApp = createApp({
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      registerRoutes: (expressApp) => {
        expressApp.get('/api/test-ip', (req, res) => {
          res.status(200).json({ ip: req.ip });
        });
      },
    });
    const directRes = await request(directApp)
      .get('/api/test-ip')
      .set('X-Forwarded-For', '203.0.113.99');
    expect(directRes.status).toBe(200);
    expect(directRes.body.ip).not.toBe('203.0.113.99');
  });
});

describe('parseEnv', () => {
  it('succeeds on valid env and applies defaults', () => {
    const parsed = parseEnv({
      DATABASE_URL: 'postgresql://orbitdesk:orbitdesk@localhost:5432/orbitdesk',
      REDIS_URL: 'redis://localhost:6379',
    });

    expect(parsed.NODE_ENV).toBe('development');
    expect(parsed.API_PORT).toBe(4000);
    expect(parsed.SESSION_COOKIE_NAME).toBe('orbitdesk_session');
    expect(parsed.SESSION_TTL_HOURS).toBe(168);
  });

  it('throws ZodError when DATABASE_URL or REDIS_URL is missing or invalid', () => {
    expect(() => parseEnv({})).toThrow(ZodError);
    expect(() =>
      parseEnv({
        DATABASE_URL: 'not-a-url',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toThrow(ZodError);
    expect(() =>
      parseEnv({
        DATABASE_URL: 'postgresql://orbitdesk:orbitdesk@localhost:5432/orbitdesk',
        REDIS_URL: 'not-a-url',
      }),
    ).toThrow(ZodError);
  });
});
