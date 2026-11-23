import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authSuccessEnvelopeSchema,
  problemDetailsSchema,
  registerSuccessEnvelopeSchema,
} from '@orbitdesk/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createLogger } from '../../lib/logger.js';
import { createSessionAuthMiddleware } from '../../middleware/session-auth.js';
import { createAuthRouter } from './auth.routes.js';
import { createAuthService, hashSessionToken } from './auth.service.js';
import { hashPassword, verifyPassword } from './password.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const COOKIE_NAME = 'orbitdesk_session';
const SESSION_TTL_HOURS = 168;

function extractSessionCookie(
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
  const token = firstSegment.slice(prefix.length);
  return { rawHeader, token };
}

describe('password hashing helpers', () => {
  it('produces unique salted scrypt hashes and verifies passwords in constant time', async () => {
    const rawPassword = 'Correct-Horse-Battery-Staple-2026!';
    const hashA = await hashPassword(rawPassword);
    const hashB = await hashPassword(rawPassword);

    expect(hashA).not.toBe(rawPassword);
    expect(hashA.startsWith('scrypt$')).toBe(true);
    expect(hashA).not.toBe(hashB);

    await expect(verifyPassword(rawPassword, hashA)).resolves.toBe(true);
    await expect(verifyPassword(rawPassword, hashB)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password-1234', hashA)).resolves.toBe(false);
    await expect(verifyPassword(rawPassword, 'not-a-valid-hash')).resolves.toBe(false);
    await expect(verifyPassword(rawPassword, 'scrypt$0$8$1$aa$bb')).resolves.toBe(false);
    await expect(verifyPassword(rawPassword, 'scrypt$16384$8$1$zz$aa')).resolves.toBe(false);
  });
});

describe('auth registration and login integration', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  let dbClient: DbClient;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-auth-%@example.com'",
    );
  });

  afterAll(async () => {
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-auth-%@example.com'",
    );
    await dbClient.close();
  });

  function buildTestApp(options: { isProduction?: boolean; logLines?: string[] } = {}) {
    const logger =
      options.logLines !== undefined
        ? createLogger({
            level: 'debug',
            destination: {
              write(chunk: string) {
                options.logLines?.push(chunk);
              },
            },
          })
        : createLogger({ level: 'silent' });

    const authService = createAuthService({
      db: dbClient.db,
      sessionTtlHours: SESSION_TTL_HOURS,
    });

    return createApp({
      logger,
      health: {
        checkPostgres: async () => true,
        checkRedis: async () => true,
      },
      registerRoutes: (app) => {
        app.use(
          '/api/auth',
          createAuthRouter({
            authService,
            requireSession: createSessionAuthMiddleware({
              db: dbClient.db,
              cookieName: COOKIE_NAME,
            }),
            cookieName: COOKIE_NAME,
            sessionTtlHours: SESSION_TTL_HOURS,
            isProduction: options.isProduction ?? false,
          }),
        );
      },
    });
  }

  it('registers a user, hashes password and session token in Postgres, sets HttpOnly cookie, and emits no secrets in logs', async () => {
    const logLines: string[] = [];
    const app = buildTestApp({ isProduction: false, logLines });
    const rawPassword = 'SuperSecurePassword#2026';

    const registerRes = await request(app)
      .post('/api/auth/register')
      .set('User-Agent', 'OrbitdeskTestAgent/1.0')
      .send({
        email: '  Test-Auth-Happy@Example.COM ',
        password: rawPassword,
        displayName: '  Ada Lovelace  ',
      });

    expect(registerRes.status).toBe(201);
    const parsedRegister = registerSuccessEnvelopeSchema.parse(registerRes.body);
    expect(parsedRegister.data.user.email).toBe('test-auth-happy@example.com');
    expect(parsedRegister.data.user.displayName).toBe('Ada Lovelace');
    expect(parsedRegister.meta.requestId).toBe(registerRes.headers['x-request-id']);
    expect(registerRes.body.data.user).not.toHaveProperty('passwordHash');
    expect(registerRes.body.data.user).not.toHaveProperty('password_hash');

    const { rawHeader: regCookieHeader, token: regToken } = extractSessionCookie(
      registerRes.headers['set-cookie'],
      COOKIE_NAME,
    );
    expect(regToken.length).toBeGreaterThanOrEqual(32);
    expect(regCookieHeader).toContain('HttpOnly');
    expect(regCookieHeader).toContain('SameSite=Lax');
    expect(regCookieHeader).toContain('Path=/');
    expect(regCookieHeader).toContain(`Max-Age=${SESSION_TTL_HOURS * 3600}`);
    expect(regCookieHeader).not.toContain('Secure');

    const dbUser = await dbClient.db
      .selectFrom('users')
      .selectAll()
      .where('id', '=', parsedRegister.data.user.id)
      .executeTakeFirstOrThrow();
    expect(dbUser.email).toBe('test-auth-happy@example.com');
    expect(dbUser.password_hash).not.toBe(rawPassword);
    expect(dbUser.password_hash.startsWith('scrypt$')).toBe(true);

    const regSessions = await dbClient.db
      .selectFrom('sessions')
      .selectAll()
      .where('user_id', '=', dbUser.id)
      .execute();
    expect(regSessions).toHaveLength(1);
    const regSession = regSessions[0];
    expect(regSession).toBeDefined();
    const expectedRegHash = createHash('sha256').update(regToken).digest('hex');
    expect(regSession?.token_hash).toBe(expectedRegHash);
    expect(regSession?.token_hash).toBe(hashSessionToken(regToken));
    expect(regSession?.token_hash).not.toBe(regToken);
    expect(regSession?.revoked_at).toBeNull();
    expect(regSession?.expires_at.getTime()).toBeGreaterThan(Date.now());
    expect(regSession?.user_agent).toBe('OrbitdeskTestAgent/1.0');

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'TEST-AUTH-HAPPY@EXAMPLE.COM',
      password: rawPassword,
    });

    expect(loginRes.status).toBe(200);
    const parsedLogin = authSuccessEnvelopeSchema.parse(loginRes.body);
    expect(parsedLogin.data.user).toEqual(parsedRegister.data.user);
    expect(parsedLogin.data.workspaces).toEqual([]);
    expect(parsedLogin.meta.requestId).toBe(loginRes.headers['x-request-id']);

    const { rawHeader: loginCookieHeader, token: loginToken } = extractSessionCookie(
      loginRes.headers['set-cookie'],
      COOKIE_NAME,
    );
    expect(loginCookieHeader).toContain('HttpOnly');
    expect(loginCookieHeader).toContain('SameSite=Lax');
    expect(loginToken).not.toBe(regToken);

    const allSessions = await dbClient.db
      .selectFrom('sessions')
      .selectAll()
      .where('user_id', '=', dbUser.id)
      .execute();
    expect(allSessions).toHaveLength(2);
    const loginSession = allSessions.find((s) => s.token_hash === hashSessionToken(loginToken));
    expect(loginSession).toBeDefined();
    expect(loginSession?.token_hash).not.toBe(loginToken);

    const wrongPasswordRes = await request(app).post('/api/auth/login').send({
      email: 'test-auth-happy@example.com',
      password: 'WrongPassword#2026',
    });
    expect(wrongPasswordRes.status).toBe(401);
    expect(wrongPasswordRes.headers['content-type']).toContain('application/problem+json');
    expect(wrongPasswordRes.headers['set-cookie']).toBeUndefined();
    const wrongPasswordProblem = problemDetailsSchema.parse(wrongPasswordRes.body);
    expect(wrongPasswordProblem.code).toBe('INVALID_CREDENTIALS');

    const unknownEmailRes = await request(app).post('/api/auth/login').send({
      email: 'test-auth-unknown@example.com',
      password: 'short',
    });
    expect(unknownEmailRes.status).toBe(401);
    expect(unknownEmailRes.headers['content-type']).toContain('application/problem+json');
    expect(unknownEmailRes.headers['set-cookie']).toBeUndefined();
    const unknownEmailProblem = problemDetailsSchema.parse(unknownEmailRes.body);
    expect(unknownEmailProblem.code).toBe('INVALID_CREDENTIALS');

    const combinedLogs = logLines.join('\n');
    expect(combinedLogs.length).toBeGreaterThan(0);
    expect(combinedLogs).not.toContain(rawPassword);
    expect(combinedLogs).not.toContain('WrongPassword#2026');
    expect(combinedLogs).not.toContain(dbUser.password_hash);
    expect(combinedLogs).not.toContain(regToken);
    expect(combinedLogs).not.toContain(loginToken);
  });

  it('sets Secure attribute on session cookie when isProduction is true', async () => {
    const app = buildTestApp({ isProduction: true });

    const res = await request(app).post('/api/auth/register').send({
      email: 'test-auth-prod@example.com',
      password: 'ProdCookiePassword#2026',
      displayName: 'Prod User',
    });

    expect(res.status).toBe(201);
    const { rawHeader } = extractSessionCookie(res.headers['set-cookie'], COOKIE_NAME);
    expect(rawHeader).toContain('Secure');
    expect(rawHeader).toContain('HttpOnly');
    expect(rawHeader).toContain('SameSite=Lax');
  });

  it('returns 409 CONFLICT on duplicate email registration including mixed-case variants', async () => {
    const app = buildTestApp();

    const first = await request(app).post('/api/auth/register').send({
      email: 'test-auth-dup@example.com',
      password: 'DuplicatePassword#2026',
      displayName: 'First User',
    });
    expect(first.status).toBe(201);

    const second = await request(app).post('/api/auth/register').send({
      email: 'Test-Auth-Dup@EXAMPLE.com',
      password: 'AnotherPassword#2026',
      displayName: 'Second User',
    });
    expect(second.status).toBe(409);
    expect(second.headers['content-type']).toContain('application/problem+json');
    expect(second.headers['set-cookie']).toBeUndefined();
    const problem = problemDetailsSchema.parse(second.body);
    expect(problem.code).toBe('CONFLICT');
    expect(problem.status).toBe(409);
  });

  it('returns 422 VALIDATION_ERROR for invalid registration inputs', async () => {
    const app = buildTestApp();

    const res = await request(app).post('/api/auth/register').send({
      email: 'not-an-email',
      password: 'short',
      displayName: '   ',
    });

    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.headers['set-cookie']).toBeUndefined();
    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('VALIDATION_ERROR');
    expect(problem.errors).toBeDefined();
    expect(problem.errors?.length).toBeGreaterThanOrEqual(3);
  });
});
