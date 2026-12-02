import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { resolve } from 'node:path';
import { problemDetailsSchema } from '@orbitdesk/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { createDbClient, type DbClient } from '../../apps/api/src/db/client.js';
import { runMigrations } from '../../apps/api/src/db/migrate.js';
import { createRedisClient, type RedisClient } from '../../apps/api/src/db/redis.js';
import { createLogger } from '../../apps/api/src/lib/logger.js';
import { createRateLimitMiddleware } from '../../apps/api/src/middleware/rate-limit.js';
import { createSessionAuthMiddleware } from '../../apps/api/src/middleware/session-auth.js';
import { createWorkspaceGuardMiddleware } from '../../apps/api/src/middleware/workspace-guard.js';
import { createAuditRepo } from '../../apps/api/src/modules/identity/audit.repo.js';
import { createAuditRouter } from '../../apps/api/src/modules/identity/audit.routes.js';
import { createAuthRouter } from '../../apps/api/src/modules/identity/auth.routes.js';
import { createAuthService } from '../../apps/api/src/modules/identity/auth.service.js';
import { createMembershipRouter } from '../../apps/api/src/modules/identity/membership.routes.js';
import { createMembershipService } from '../../apps/api/src/modules/identity/membership.service.js';
import { createWorkspaceRouter } from '../../apps/api/src/modules/identity/workspace.routes.js';
import { createWorkspaceService } from '../../apps/api/src/modules/identity/workspace.service.js';
import { createApprovalsService } from '../../apps/api/src/modules/work-items/approvals.service.js';
import { createWorkItemsRouter } from '../../apps/api/src/modules/work-items/work-items.routes.js';
import { createWorkItemsService } from '../../apps/api/src/modules/work-items/work-items.service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const REDIS_URL = process.env['REDIS_URL'] ?? 'redis://127.0.0.1:6379';
const COOKIE_NAME = 'orbitdesk_session';
const ALLOWED_ORIGIN = 'http://localhost:3000';

function parseHostPort(
  connectionUrl: string,
  fallbackPort: number,
): { host: string; port: number } {
  const parsed = new URL(connectionUrl);
  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port.length > 0 ? Number(parsed.port) : fallbackPort,
  };
}

function probeTcp(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolveProbe) => {
    const socket = createConnection({ host, port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolveProbe(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

const pgTarget = parseHostPort(DATABASE_URL, 5432);
const redisTarget = parseHostPort(REDIS_URL, 6379);
const requireInfra =
  process.env['CI'] === 'true' || process.env['REQUIRE_SECURITY_INFRA'] === 'true';

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader !== undefined
      ? [setCookieHeader]
      : [];
  const match = list.find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (match === undefined) {
    throw new Error('Expected session Set-Cookie header');
  }
  return match.split(';')[0] ?? '';
}

describe('Negative Security Suite: PostgreSQL 16 + Redis 7 Isolation & Governance Integration', () => {
  let infraReachable = false;
  let dbClient: DbClient | undefined;
  let redisClient: RedisClient | undefined;
  let app: ReturnType<typeof createApp> | undefined;

  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];
  const rateLimitPrefix = `ratelimit:sec-int:${randomUUID()}`;

  beforeAll(async () => {
    const [pgReachable, redisReachable] = await Promise.all([
      probeTcp(pgTarget.host, pgTarget.port),
      probeTcp(redisTarget.host, redisTarget.port),
    ]);
    infraReachable = pgReachable && redisReachable;

    if (!requireInfra && !infraReachable) {
      return;
    }

    const logger = createLogger({ level: 'silent', service: 'orbitdesk-security-test' });
    dbClient = createDbClient(DATABASE_URL);
    redisClient = createRedisClient(REDIS_URL, logger);

    await runMigrations({
      pool: dbClient.pool,
      migrationsDir: resolve(process.cwd(), 'db/migrations'),
      logger,
    });

    const authService = createAuthService({ db: dbClient.db, sessionTtlHours: 24 });
    const workspaceService = createWorkspaceService({ db: dbClient.db });
    const membershipService = createMembershipService({ db: dbClient.db });
    const auditRepo = createAuditRepo(dbClient.db);
    const workItemsService = createWorkItemsService({ db: dbClient.db, auditRepo });
    const approvalsService = createApprovalsService({ db: dbClient.db });
    const requireSession = createSessionAuthMiddleware({
      db: dbClient.db,
      cookieName: COOKIE_NAME,
    });
    const requireWorkspaceMember = createWorkspaceGuardMiddleware({ db: dbClient.db });
    const loginRateLimiter = createRateLimitMiddleware({
      redis: redisClient.redis,
      keyPrefix: rateLimitPrefix,
      windowMs: 60_000,
      maxRequests: 3,
    });

    app = createApp({
      logger,
      allowedOrigins: [ALLOWED_ORIGIN],
      enableApiDocs: false,
      health: {
        checkPostgres: dbClient.checkHealth,
        checkRedis: redisClient.checkHealth,
      },
      registerRoutes: (expressApp) => {
        expressApp.use(
          '/api/auth',
          createAuthRouter({
            authService,
            requireSession,
            cookieName: COOKIE_NAME,
            sessionTtlHours: 24,
            isProduction: false,
            loginRateLimiter,
          }),
        );

        expressApp.use(
          '/api/workspaces',
          createWorkspaceRouter({
            workspaceService,
            requireSession,
            requireWorkspaceMember,
            registerWorkspaceRoutes: (scopedRouter) => {
              scopedRouter.use('/members', createMembershipRouter({ membershipService }));
              scopedRouter.use(
                '/work-items',
                createWorkItemsRouter({ workItemsService, approvalsService }),
              );
              scopedRouter.use('/audit-entries', createAuditRouter({ auditRepo }));
            },
          }),
        );
      },
    });
  });

  afterAll(async () => {
    if (dbClient !== undefined) {
      if (createdWorkspaceIds.length > 0) {
        await dbClient.db
          .deleteFrom('workspaces')
          .where('id', 'in', createdWorkspaceIds)
          .execute()
          .catch(() => undefined);
      }
      if (createdUserIds.length > 0) {
        await dbClient.db
          .deleteFrom('users')
          .where('id', 'in', createdUserIds)
          .execute()
          .catch(() => undefined);
      }
    }
    await Promise.allSettled([
      dbClient !== undefined ? dbClient.close() : Promise.resolve(),
      redisClient !== undefined ? redisClient.close() : Promise.resolve(),
    ]);
  });

  function requireApp(): ReturnType<typeof createApp> {
    if (app === undefined) {
      throw new Error('Test app not initialized');
    }
    return app;
  }

  function requireDb(): DbClient['db'] {
    if (dbClient === undefined) {
      throw new Error('Test dbClient not initialized');
    }
    return dbClient.db;
  }

  async function registerUser(prefix: string): Promise<{
    userId: string;
    email: string;
    cookie: string;
  }> {
    const email = `${prefix}-${randomUUID()}@sec.test`;
    const res = await request(requireApp())
      .post('/api/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email, password: 'SecurePassword123!', displayName: prefix });
    expect(res.status).toBe(201);
    const userId = res.body.data.user.id as string;
    createdUserIds.push(userId);
    return {
      userId,
      email,
      cookie: extractSessionCookie(res.headers['set-cookie']),
    };
  }

  async function createWorkspaceFor(cookie: string, prefix: string): Promise<string> {
    const slug = `${prefix}-${randomUUID().slice(0, 8)}`;
    const res = await request(requireApp())
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookie)
      .send({ name: `${prefix} Workspace`, slug });
    expect(res.status).toBe(201);
    const workspaceId = res.body.data.workspace.id as string;
    createdWorkspaceIds.push(workspaceId);
    return workspaceId;
  }

  it('enforces PostgreSQL composite FKs (23503) rejecting cross-workspace inserts across tenant tables', async (ctx) => {
    if (!requireInfra && !infraReachable) {
      ctx.skip();
      return;
    }

    const db = requireDb();
    const testApp = requireApp();
    const ownerA = await registerUser('fk-a');
    const ownerB = await registerUser('fk-b');
    const wsA = await createWorkspaceFor(ownerA.cookie, 'fka');
    const wsB = await createWorkspaceFor(ownerB.cookie, 'fkb');

    const itemARes = await request(testApp)
      .post(`/api/workspaces/${wsA}/work-items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .send({ kind: 'request', title: 'FK Item A', description: 'Owned by workspace A' });
    expect(itemARes.status).toBe(201);
    const itemAId = itemARes.body.data.workItem.id as string;

    // Cross-workspace work_item assignee_id (ownerB is not a member of wsA)
    await expect(
      db
        .insertInto('work_items')
        .values({
          workspace_id: wsA,
          kind: 'task',
          title: 'Cross-tenant assignee',
          requester_id: ownerA.userId,
          assignee_id: ownerB.userId,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Cross-workspace approval referencing itemAId under wsB
    await expect(
      db
        .insertInto('approvals')
        .values({
          workspace_id: wsB,
          work_item_id: itemAId,
          requested_by_user_id: ownerB.userId,
          status: 'pending',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Cross-workspace comment referencing itemAId under wsB
    await expect(
      db
        .insertInto('comments')
        .values({
          workspace_id: wsB,
          work_item_id: itemAId,
          author_id: ownerB.userId,
          body: 'Cross-tenant comment',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Cross-workspace attachment_metadata referencing itemAId under wsB
    await expect(
      db
        .insertInto('attachment_metadata')
        .values({
          workspace_id: wsB,
          work_item_id: itemAId,
          uploaded_by_user_id: ownerB.userId,
          file_name: 'leak.txt',
          mime_type: 'text/plain',
          byte_size: 10,
          storage_key: `cross_${randomUUID()}`,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Cross-workspace notification referencing itemAId under wsB
    await expect(
      db
        .insertInto('notifications')
        .values({
          workspace_id: wsB,
          recipient_user_id: ownerB.userId,
          work_item_id: itemAId,
          type: 'approval.submitted',
          title: 'Cross-tenant notif',
          body: 'Should fail composite FK',
          idempotency_key: `sec-fk:${randomUUID()}`,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('isolates tsvector ?q= full-text search per workspace and safely handles adversarial query syntax', async (ctx) => {
    if (!requireInfra && !infraReachable) {
      ctx.skip();
      return;
    }

    const testApp = requireApp();
    const ownerA = await registerUser('search-a');
    const ownerB = await registerUser('search-b');
    const wsA = await createWorkspaceFor(ownerA.cookie, 'searcha');
    const wsB = await createWorkspaceFor(ownerB.cookie, 'searchb');
    const rareToken = `quantum${randomUUID().replace(/-/g, '').slice(0, 10)}`;

    await request(testApp)
      .post(`/api/workspaces/${wsA}/work-items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .send({ kind: 'task', title: `Alpha ${rareToken}`, description: 'Workspace A record' })
      .expect(201);

    await request(testApp)
      .post(`/api/workspaces/${wsB}/work-items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerB.cookie)
      .send({ kind: 'task', title: `Beta ${rareToken}`, description: 'Workspace B secret' })
      .expect(201);

    const searchA = await request(testApp)
      .get(`/api/workspaces/${wsA}/work-items?q=${encodeURIComponent(rareToken)}`)
      .set('Cookie', ownerA.cookie)
      .expect(200);
    expect(searchA.body.data.items).toHaveLength(1);
    expect(searchA.body.data.items[0].workspaceId).toBe(wsA);
    expect(searchA.body.data.items[0].title).toContain('Alpha');

    const crossSearch = await request(testApp)
      .get(`/api/workspaces/${wsB}/work-items?q=${encodeURIComponent(rareToken)}`)
      .set('Cookie', ownerA.cookie)
      .expect(403);
    expect(problemDetailsSchema.parse(crossSearch.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // Adversarial websearch_to_tsquery syntax should not throw 500
    const adversarial = await request(testApp)
      .get(`/api/workspaces/${wsA}/work-items?q=${encodeURIComponent('"\'()\\:-OR')}`)
      .set('Cookie', ownerA.cookie)
      .expect(200);
    expect(Array.isArray(adversarial.body.data.items)).toBe(true);
  });

  it('enforces logout revocation, transactional downgrade/removal approver cleanup, and Last-Owner Guard', async (ctx) => {
    if (!requireInfra && !infraReachable) {
      ctx.skip();
      return;
    }

    const db = requireDb();
    const testApp = requireApp();
    const owner = await registerUser('gov-owner');
    const admin = await registerUser('gov-admin');
    const wsId = await createWorkspaceFor(owner.cookie, 'gov');

    // Add admin directly to workspace memberships
    await db
      .insertInto('memberships')
      .values({ workspace_id: wsId, user_id: admin.userId, role: 'admin' })
      .execute();

    // Owner creates work item assigned to admin and submits for approval with admin as approver
    const createRes = await request(testApp)
      .post(`/api/workspaces/${wsId}/work-items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({
        kind: 'request',
        title: 'Governance item',
        description: 'Needs approval',
        assigneeId: admin.userId,
      })
      .expect(201);
    const workItemId = createRes.body.data.workItem.id as string;

    await request(testApp)
      .post(`/api/workspaces/${wsId}/work-items/${workItemId}/submit-approval`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ version: 1, approverId: admin.userId })
      .expect(200);

    // Downgrade admin -> member atomically clears approver_id = null on pending approval
    await request(testApp)
      .patch(`/api/workspaces/${wsId}/members/${admin.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ role: 'member' })
      .expect(200);

    const pendingAfterDowngrade = await db
      .selectFrom('approvals')
      .select(['approver_id', 'status'])
      .where('workspace_id', '=', wsId)
      .where('work_item_id', '=', workItemId)
      .executeTakeFirstOrThrow();
    expect(pendingAfterDowngrade.status).toBe('pending');
    expect(pendingAfterDowngrade.approver_id).toBeNull();

    // Downgraded member can no longer decide the approval -> 403 INSUFFICIENT_ROLE
    const decideDenied = await request(testApp)
      .post(`/api/workspaces/${wsId}/work-items/${workItemId}/approval/decide`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ version: 2, decision: 'approved' })
      .expect(403);
    expect(problemDetailsSchema.parse(decideDenied.body).code).toBe('INSUFFICIENT_ROLE');

    // Admin also authors a Work Item so removal proves authored history survives membership deletion
    const adminAuthoredRes = await request(testApp)
      .post(`/api/workspaces/${wsId}/work-items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({
        kind: 'task',
        title: 'Admin authored task',
        description: 'Persists after admin removal',
      })
      .expect(201);
    const adminAuthoredWorkItemId = adminAuthoredRes.body.data.workItem.id as string;

    // Remove member atomically clears work_items.assignee_id, preserves authored requester_id, and revokes workspace access
    await request(testApp)
      .delete(`/api/workspaces/${wsId}/members/${admin.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .expect(204);

    const itemAfterRemoval = await db
      .selectFrom('work_items')
      .select('assignee_id')
      .where('workspace_id', '=', wsId)
      .where('id', '=', workItemId)
      .executeTakeFirstOrThrow();
    expect(itemAfterRemoval.assignee_id).toBeNull();

    const adminAuthoredAfterRemoval = await db
      .selectFrom('work_items')
      .select('requester_id')
      .where('workspace_id', '=', wsId)
      .where('id', '=', adminAuthoredWorkItemId)
      .executeTakeFirstOrThrow();
    expect(adminAuthoredAfterRemoval.requester_id).toBe(admin.userId);

    const removedAccess = await request(testApp)
      .get(`/api/workspaces/${wsId}/work-items`)
      .set('Cookie', admin.cookie)
      .expect(403);
    expect(problemDetailsSchema.parse(removedAccess.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // Last-Owner Guard under real FOR UPDATE transaction
    const lastOwnerDemote = await request(testApp)
      .patch(`/api/workspaces/${wsId}/members/${owner.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ role: 'admin' })
      .expect(409);
    expect(problemDetailsSchema.parse(lastOwnerDemote.body).code).toBe('LAST_OWNER_PROTECTED');

    // Logout immediately invalidates session cookie
    await request(testApp)
      .post('/api/auth/logout')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .expect(204);

    const postLogout = await request(testApp)
      .get(`/api/workspaces/${wsId}/work-items`)
      .set('Cookie', owner.cookie)
      .expect(401);
    expect(problemDetailsSchema.parse(postLogout.body).code).toBe('UNAUTHENTICATED');
  });

  it('enforces live Redis Lua sliding-window rate limiting (429 + Retry-After)', async (ctx) => {
    if (!requireInfra && !infraReachable) {
      ctx.skip();
      return;
    }

    const testApp = requireApp();
    for (let i = 0; i < 3; i += 1) {
      await request(testApp)
        .post('/api/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ email: 'nobody@sec.test', password: 'WrongPassword123!' })
        .expect(401);
    }

    const throttled = await request(testApp)
      .post('/api/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: 'nobody@sec.test', password: 'WrongPassword123!' })
      .expect(429);
    expect(problemDetailsSchema.parse(throttled.body).code).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(throttled.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});
