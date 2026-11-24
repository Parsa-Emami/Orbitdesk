import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apiSuccessEnvelopeSchema,
  authSuccessEnvelopeSchema,
  createSuccessEnvelope,
  createWorkspaceSuccessEnvelopeSchema,
  problemDetailsSchema,
} from '@orbitdesk/contracts';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../app.js';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createSessionAuthMiddleware } from '../../middleware/session-auth.js';
import {
  createWorkspaceGuardMiddleware,
  requireWorkspaceRole,
} from '../../middleware/workspace-guard.js';
import { createAuthRouter } from './auth.routes.js';
import { createAuthService } from './auth.service.js';
import { createWorkspaceRouter } from './workspace.routes.js';
import { createWorkspaceService } from './workspace.service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const COOKIE_NAME = 'orbitdesk_session';
const SESSION_TTL_HOURS = 168;
const ALLOWED_ORIGIN = 'http://localhost:3000';

interface LogRecord {
  level: number;
  event?: string;
  workspaceId?: string;
  actorUserId?: string;
  role?: string;
  msg?: string;
}

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
  cookieName: string,
): string {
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
  return rawHeader.split(';')[0] ?? '';
}

describe('workspace creation API and URL-scoped membership guard integration', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  let dbClient: DbClient;
  const capturedLogs: LogRecord[] = [];

  function buildTestApp() {
    const authService = createAuthService({
      db: dbClient.db,
      sessionTtlHours: SESSION_TTL_HOURS,
    });
    const workspaceService = createWorkspaceService({
      db: dbClient.db,
    });
    const requireSession = createSessionAuthMiddleware({
      db: dbClient.db,
      cookieName: COOKIE_NAME,
    });
    const requireWorkspaceMember = createWorkspaceGuardMiddleware({
      db: dbClient.db,
    });

    const logger = pino(
      { level: 'debug' },
      {
        write(chunk: string) {
          try {
            capturedLogs.push(JSON.parse(chunk) as LogRecord);
          } catch {
            // ignore non-JSON log lines
          }
        },
      },
    );

    return createApp({
      logger,
      allowedOrigins: [ALLOWED_ORIGIN],
      health: {
        checkPostgres: dbClient.checkHealth,
        checkRedis: async () => true,
      },
      registerRoutes: (expressApp) => {
        expressApp.use(
          '/api/auth',
          createAuthRouter({
            authService,
            requireSession,
            cookieName: COOKIE_NAME,
            sessionTtlHours: SESSION_TTL_HOURS,
            isProduction: false,
          }),
        );

        expressApp.use(
          '/api/workspaces',
          createWorkspaceRouter({
            workspaceService,
            requireSession,
            requireWorkspaceMember,
            registerWorkspaceRoutes: (scopedRouter) => {
              scopedRouter.get('/members', (req, res) => {
                res.status(200).json(
                  createSuccessEnvelope(
                    {
                      workspace: {
                        id: req.workspace?.id,
                        slug: req.workspace?.slug,
                        name: req.workspace?.name,
                      },
                      membership: {
                        id: req.membership?.id,
                        role: req.membership?.role,
                      },
                    },
                    req.requestId,
                  ),
                );
              });

              scopedRouter.post(
                '/admin-check',
                requireWorkspaceRole(['owner', 'admin']),
                (req, res) => {
                  res.status(200).json(
                    createSuccessEnvelope(
                      {
                        allowed: true,
                        role: req.membership?.role,
                      },
                      req.requestId,
                    ),
                  );
                },
              );
            },
          }),
        );
      },
    });
  }

  async function registerUser(
    app: ReturnType<typeof buildTestApp>,
    email: string,
    displayName: string,
  ): Promise<{ userId: string; cookie: string }> {
    const res = await request(app).post('/api/auth/register').set('Origin', ALLOWED_ORIGIN).send({
      email,
      password: 'Correct-Horse-Battery-2026!',
      displayName,
    });

    expect(res.status).toBe(201);
    const cookie = extractSessionCookie(res.headers['set-cookie'], COOKIE_NAME);
    const userId = (res.body as { data: { user: { id: string } } }).data.user.id;
    return { userId, cookie };
  }

  async function cleanupTestData(): Promise<void> {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-ws-%'");
    await dbClient.pool.query("DELETE FROM users WHERE lower(email) LIKE 'test-ws-%@example.com'");
  }

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
    await cleanupTestData();
  });

  afterAll(async () => {
    await cleanupTestData();
    await dbClient.close();
  });

  it('atomically creates workspace, owner membership, and audit entry; rejects duplicate slug with 409', async () => {
    const app = buildTestApp();
    const userA = await registerUser(app, 'test-ws-owner-a@example.com', 'Owner A');
    const userB = await registerUser(app, 'test-ws-owner-b@example.com', 'Owner B');

    const createRes = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .send({
        name: '  Acme Operations  ',
        slug: 'test-ws-acme-ops',
      });

    expect(createRes.status).toBe(201);
    const parsed = createWorkspaceSuccessEnvelopeSchema.parse(createRes.body);
    expect(parsed.data.workspace).toMatchObject({
      slug: 'test-ws-acme-ops',
      name: 'Acme Operations',
      createdByUserId: userA.userId,
      role: 'owner',
    });

    const workspaceId = parsed.data.workspace.id;

    // Verify PostgreSQL rows directly
    const wsRows = await dbClient.db
      .selectFrom('workspaces')
      .selectAll()
      .where('id', '=', workspaceId)
      .execute();
    expect(wsRows).toHaveLength(1);
    expect(wsRows[0]?.slug).toBe('test-ws-acme-ops');

    const membershipRows = await dbClient.db
      .selectFrom('memberships')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(membershipRows).toHaveLength(1);
    expect(membershipRows[0]?.user_id).toBe(userA.userId);
    expect(membershipRows[0]?.role).toBe('owner');

    const auditRows = await dbClient.db
      .selectFrom('audit_entries')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]).toMatchObject({
      workspace_id: workspaceId,
      actor_user_id: userA.userId,
      entity_type: 'workspace',
      entity_id: workspaceId,
      action: 'workspace.created',
    });

    // Duplicate slug by another user fails with 409 DUPLICATE_WORKSPACE_SLUG and writes no partial rows
    const dupRes = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .send({
        name: 'Duplicate Acme',
        slug: 'test-ws-acme-ops',
      });

    expect(dupRes.status).toBe(409);
    expect(dupRes.headers['content-type']).toContain('application/problem+json');
    const problem = problemDetailsSchema.parse(dupRes.body);
    expect(problem.code).toBe('DUPLICATE_WORKSPACE_SLUG');

    const userBMemberships = await dbClient.db
      .selectFrom('memberships')
      .selectAll()
      .where('user_id', '=', userB.userId)
      .execute();
    expect(userBMemberships).toHaveLength(0);

    const userBAudits = await dbClient.db
      .selectFrom('audit_entries')
      .selectAll()
      .where('actor_user_id', '=', userB.userId)
      .execute();
    expect(userBAudits).toHaveLength(0);
  });

  it('enforces validation, authentication, and CSRF Origin checks on POST /api/workspaces', async () => {
    const app = buildTestApp();
    const user = await registerUser(app, 'test-ws-validation@example.com', 'Validator');

    // Invalid slugs (uppercase, too short, invalid characters) and blank name -> 422
    for (const payload of [
      { name: 'Valid Name', slug: 'Test-WS-Upper' },
      { name: 'Valid Name', slug: 'ab' },
      { name: 'Valid Name', slug: 'bad_slug!' },
      { name: '   ', slug: 'test-ws-valid-slug' },
    ]) {
      const res = await request(app)
        .post('/api/workspaces')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', user.cookie)
        .send(payload);

      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toContain('application/problem+json');
      const problem = problemDetailsSchema.parse(res.body);
      expect(problem.code).toBe('VALIDATION_ERROR');
      expect(problem.errors?.length).toBeGreaterThan(0);
    }

    // Unauthenticated -> 401
    const unauthRes = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ name: 'Unauth WS', slug: 'test-ws-unauth' });
    expect(unauthRes.status).toBe(401);
    expect(problemDetailsSchema.parse(unauthRes.body).code).toBe('UNAUTHENTICATED');

    // Mismatched Origin -> 403 CSRF_ORIGIN_MISMATCH
    const csrfRes = await request(app)
      .post('/api/workspaces')
      .set('Origin', 'https://evil.example.com')
      .set('Cookie', user.cookie)
      .send({ name: 'Evil WS', slug: 'test-ws-evil' });
    expect(csrfRes.status).toBe(403);
    expect(problemDetailsSchema.parse(csrfRes.body).code).toBe('CSRF_ORIGIN_MISMATCH');
  });

  it('returns live workspace memberships on GET /api/auth/me and POST /api/auth/login', async () => {
    const app = buildTestApp();
    const userA = await registerUser(app, 'test-ws-me-a@example.com', 'Me User A');
    const userB = await registerUser(app, 'test-ws-me-b@example.com', 'Me User B');

    // Before creating any workspace -> empty list
    const emptyMeRes = await request(app).get('/api/auth/me').set('Cookie', userA.cookie);
    expect(emptyMeRes.status).toBe(200);
    expect(authSuccessEnvelopeSchema.parse(emptyMeRes.body).data.workspaces).toEqual([]);

    // User A creates workspace A (owner)
    const wsARes = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .send({ name: 'Me Workspace A', slug: 'test-ws-me-a' });
    expect(wsARes.status).toBe(201);
    const wsA = createWorkspaceSuccessEnvelopeSchema.parse(wsARes.body).data.workspace;

    // User B creates workspace B and adds User A as member
    const wsBRes = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .send({ name: 'Beta Studio', slug: 'test-ws-beta-studio' });
    expect(wsBRes.status).toBe(201);
    const wsB = createWorkspaceSuccessEnvelopeSchema.parse(wsBRes.body).data.workspace;

    await dbClient.db
      .insertInto('memberships')
      .values({
        workspace_id: wsB.id,
        user_id: userA.userId,
        role: 'member',
      })
      .execute();

    const expectedWorkspaces = [
      { id: wsA.id, slug: wsA.slug, name: wsA.name, role: 'owner' },
      { id: wsB.id, slug: wsB.slug, name: wsB.name, role: 'member' },
    ];

    const meRes = await request(app).get('/api/auth/me').set('Cookie', userA.cookie);
    expect(meRes.status).toBe(200);
    expect(authSuccessEnvelopeSchema.parse(meRes.body).data.workspaces).toEqual(expectedWorkspaces);

    const loginRes = await request(app).post('/api/auth/login').set('Origin', ALLOWED_ORIGIN).send({
      email: 'test-ws-me-a@example.com',
      password: 'Correct-Horse-Battery-2026!',
    });
    expect(loginRes.status).toBe(200);
    expect(authSuccessEnvelopeSchema.parse(loginRes.body).data.workspaces).toEqual(
      expectedWorkspaces,
    );
  });

  it('enforces live requireWorkspaceMember lookup, cross-workspace 403 denial, and immediate role/revocation reflection', async () => {
    const app = buildTestApp();
    const userA = await registerUser(app, 'test-ws-guard-a@example.com', 'Guard User A');
    const userB = await registerUser(app, 'test-ws-guard-b@example.com', 'Guard User B');

    const wsARes = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .send({ name: 'Guard WS A', slug: 'test-ws-guard-a' });
    const wsA = createWorkspaceSuccessEnvelopeSchema.parse(wsARes.body).data.workspace;

    const wsBRes = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .send({ name: 'Guard WS B', slug: 'test-ws-guard-b' });
    const wsB = createWorkspaceSuccessEnvelopeSchema.parse(wsBRes.body).data.workspace;

    // 1. Member access succeeds and attaches live req.workspace & req.membership
    const memberProbeSchema = apiSuccessEnvelopeSchema(
      z.object({
        workspace: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }),
        membership: z.object({ id: z.string().uuid(), role: z.enum(['owner', 'admin', 'member']) }),
      }),
    );

    const okRes = await request(app)
      .get(`/api/workspaces/${wsA.id}/members`)
      .set('Cookie', userA.cookie);
    expect(okRes.status).toBe(200);
    const okParsed = memberProbeSchema.parse(okRes.body);
    expect(okParsed.data.workspace).toEqual({
      id: wsA.id,
      slug: wsA.slug,
      name: wsA.name,
    });
    expect(okParsed.data.membership.role).toBe('owner');

    // 2. Cross-workspace access by non-member returns 403 WORKSPACE_ACCESS_DENIED and logs security event
    capturedLogs.length = 0;
    const crossRes = await request(app)
      .get(`/api/workspaces/${wsB.id}/members`)
      .set('Cookie', userA.cookie);
    expect(crossRes.status).toBe(403);
    expect(crossRes.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(crossRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');
    expect(
      capturedLogs.some(
        (entry) =>
          entry.event === 'security.workspace_access_denied' &&
          entry.workspaceId === wsB.id &&
          entry.actorUserId === userA.userId,
      ),
    ).toBe(true);

    // 3. Non-existent workspace UUID returns identical 403 WORKSPACE_ACCESS_DENIED
    const unknownRes = await request(app)
      .get(`/api/workspaces/${randomUUID()}/members`)
      .set('Cookie', userA.cookie);
    expect(unknownRes.status).toBe(403);
    expect(problemDetailsSchema.parse(unknownRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // 4. Malformed non-UUID :workspaceId returns 422 VALIDATION_ERROR
    const invalidIdRes = await request(app)
      .get('/api/workspaces/not-a-uuid/members')
      .set('Cookie', userA.cookie);
    expect(invalidIdRes.status).toBe(422);
    expect(problemDetailsSchema.parse(invalidIdRes.body).code).toBe('VALIDATION_ERROR');

    // 5. Role downgrade in Postgres is reflected immediately on the next request with the same cookie
    const adminOkRes = await request(app)
      .post(`/api/workspaces/${wsA.id}/admin-check`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie);
    expect(adminOkRes.status).toBe(200);

    await dbClient.db
      .updateTable('memberships')
      .set({ role: 'member' })
      .where('workspace_id', '=', wsA.id)
      .where('user_id', '=', userA.userId)
      .execute();

    const downgradedRes = await request(app)
      .get(`/api/workspaces/${wsA.id}/members`)
      .set('Cookie', userA.cookie);
    expect(downgradedRes.status).toBe(200);
    expect(memberProbeSchema.parse(downgradedRes.body).data.membership.role).toBe('member');

    const adminDeniedRes = await request(app)
      .post(`/api/workspaces/${wsA.id}/admin-check`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie);
    expect(adminDeniedRes.status).toBe(403);
    expect(problemDetailsSchema.parse(adminDeniedRes.body).code).toBe('INSUFFICIENT_ROLE');

    // 6. Membership removal immediately revokes access on the next request with the same cookie
    await dbClient.db
      .deleteFrom('memberships')
      .where('workspace_id', '=', wsA.id)
      .where('user_id', '=', userA.userId)
      .execute();

    const revokedRes = await request(app)
      .get(`/api/workspaces/${wsA.id}/members`)
      .set('Cookie', userA.cookie);
    expect(revokedRes.status).toBe(403);
    expect(problemDetailsSchema.parse(revokedRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');
  });
});
