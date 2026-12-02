import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listWorkItemsSuccessEnvelopeSchema,
  problemDetailsSchema,
  workItemDetailSuccessEnvelopeSchema,
} from '@orbitdesk/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createLogger } from '../../lib/logger.js';
import { createSessionAuthMiddleware } from '../../middleware/session-auth.js';
import { createWorkspaceGuardMiddleware } from '../../middleware/workspace-guard.js';
import { createAuthRouter } from '../identity/auth.routes.js';
import { createAuthService } from '../identity/auth.service.js';
import { createWorkspaceRouter } from '../identity/workspace.routes.js';
import { createWorkspaceService } from '../identity/workspace.service.js';
import { createApprovalsService } from './approvals.service.js';
import { createWorkItemsRouter } from './work-items.routes.js';
import { createWorkItemsService } from './work-items.service.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const COOKIE_NAME = 'orbitdesk_session';
const SESSION_TTL_HOURS = 168;
const ALLOWED_ORIGIN = 'http://localhost:3000';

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

describe('work items creation, workspace-scoped queue listing, and detail integration', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  let dbClient: DbClient;

  function buildTestApp() {
    const authService = createAuthService({
      db: dbClient.db,
      sessionTtlHours: SESSION_TTL_HOURS,
    });
    const workspaceService = createWorkspaceService({
      db: dbClient.db,
    });
    const workItemsService = createWorkItemsService({
      db: dbClient.db,
    });
    const approvalsService = createApprovalsService({
      db: dbClient.db,
    });
    const requireSession = createSessionAuthMiddleware({
      db: dbClient.db,
      cookieName: COOKIE_NAME,
    });
    const requireWorkspaceMember = createWorkspaceGuardMiddleware({
      db: dbClient.db,
    });

    return createApp({
      logger: createLogger({ level: 'silent', service: 'orbitdesk-api-test' }),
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
              scopedRouter.use(
                '/work-items',
                createWorkItemsRouter({ workItemsService, approvalsService }),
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

    const meRes = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(meRes.status).toBe(200);
    const parsedMe = authSuccessEnvelopeSchema.parse(meRes.body);
    return { userId: parsedMe.data.user.id, cookie };
  }

  async function createWorkspace(
    app: ReturnType<typeof buildTestApp>,
    ownerCookie: string,
    slug: string,
    name: string,
  ): Promise<string> {
    const res = await request(app)
      .post('/api/workspaces')
      .set('Cookie', ownerCookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ slug, name });
    expect(res.status).toBe(201);
    return createWorkspaceSuccessEnvelopeSchema.parse(res.body).data.workspace.id;
  }

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
  });

  afterAll(async () => {
    await dbClient.close();
  });

  it('creates a work item with status="open", version=1, and transactional work_item.created audit entry', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `wi-create-${suffix}@example.com`, 'WI Creator');
    const member = await registerUser(app, `wi-assignee-${suffix}@example.com`, 'WI Assignee');
    const workspaceId = await createWorkspace(app, owner.cookie, `wi-ws-${suffix}`, 'WI WS');

    await dbClient.db
      .insertInto('memberships')
      .values({ workspace_id: workspaceId, user_id: member.userId, role: 'member' })
      .execute();

    const res = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        kind: 'request',
        title: 'Upgrade staging RDS instance class',
        description: 'Need db.t4g.medium for load baseline run.',
        priority: 'high',
        assigneeId: member.userId,
        dueAt: '2026-12-01T12:00:00Z',
      });

    expect(res.status).toBe(201);
    const parsed = createWorkItemSuccessEnvelopeSchema.parse(res.body).data;
    expect(parsed.workItem.workspaceId).toBe(workspaceId);
    expect(parsed.workItem.kind).toBe('request');
    expect(parsed.workItem.status).toBe('open');
    expect(parsed.workItem.version).toBe(1);
    expect(parsed.workItem.priority).toBe('high');
    expect(parsed.workItem.requesterId).toBe(owner.userId);
    expect(parsed.workItem.assigneeId).toBe(member.userId);
    expect(parsed.auditEntry.entityType).toBe('work_item');
    expect(parsed.auditEntry.entityId).toBe(parsed.workItem.id);
    expect(parsed.auditEntry.action).toBe('work_item.created');

    // Detail endpoint returns workItem + auditEntries
    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${parsed.workItem.id}`)
      .set('Cookie', member.cookie);
    expect(detailRes.status).toBe(200);
    const detailParsed = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect(detailParsed.workItem.id).toBe(parsed.workItem.id);
    expect(detailParsed.approvals).toEqual([]);
    expect(detailParsed.auditEntries).toHaveLength(1);
    expect(detailParsed.auditEntries[0]?.action).toBe('work_item.created');
  });

  it('supports workspace-scoped queue filtering (kind, status, assigneeId, requesterId, q) and cursor pagination', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `wi-list-o-${suffix}@example.com`, 'List Owner');
    const member = await registerUser(app, `wi-list-m-${suffix}@example.com`, 'List Member');
    const workspaceId = await createWorkspace(app, owner.cookie, `wi-list-${suffix}`, 'List WS');

    await dbClient.db
      .insertInto('memberships')
      .values({ workspace_id: workspaceId, user_id: member.userId, role: 'member' })
      .execute();

    await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        kind: 'request',
        title: 'Provision analytics warehouse',
        priority: 'high',
        assigneeId: member.userId,
      });

    await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', member.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        kind: 'task',
        title: 'Rotate staging API keys',
        priority: 'medium',
        assigneeId: owner.userId,
      });

    await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        kind: 'task',
        title: 'Update runbook documentation',
        priority: 'low',
      });

    // Filter by kind & assigneeId
    const filteredRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items?kind=request&assigneeId=${member.userId}`)
      .set('Cookie', owner.cookie);
    expect(filteredRes.status).toBe(200);
    const filtered = listWorkItemsSuccessEnvelopeSchema.parse(filteredRes.body).data;
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.title).toBe('Provision analytics warehouse');

    // Filter by requesterId & status
    const requesterRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items?requesterId=${member.userId}&status=open`)
      .set('Cookie', owner.cookie);
    expect(requesterRes.status).toBe(200);
    const byRequester = listWorkItemsSuccessEnvelopeSchema.parse(requesterRes.body).data;
    expect(byRequester.items).toHaveLength(1);
    expect(byRequester.items[0]?.title).toBe('Rotate staging API keys');

    // Full-text search q
    const searchRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items?q=warehouse`)
      .set('Cookie', owner.cookie);
    expect(searchRes.status).toBe(200);
    const searched = listWorkItemsSuccessEnvelopeSchema.parse(searchRes.body).data;
    expect(searched.items).toHaveLength(1);
    expect(searched.items[0]?.title).toBe('Provision analytics warehouse');

    // Cursor pagination with limit=2
    const page1Res = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items?limit=2`)
      .set('Cookie', owner.cookie);
    expect(page1Res.status).toBe(200);
    const page1 = listWorkItemsSuccessEnvelopeSchema.parse(page1Res.body).data;
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await request(app)
      .get(
        `/api/workspaces/${workspaceId}/work-items?limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`,
      )
      .set('Cookie', owner.cookie);
    expect(page2Res.status).toBe(200);
    const page2 = listWorkItemsSuccessEnvelopeSchema.parse(page2Res.body).data;
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();

    const allIds = [...page1.items.map((i) => i.id), ...page2.items.map((i) => i.id)];
    expect(new Set(allIds).size).toBe(3);
  });

  it('rejects cross-workspace assigneeId with 422, non-member with 403, and cross-workspace workItemId with 404', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const ownerA = await registerUser(app, `wi-iso-a-${suffix}@example.com`, 'Owner A');
    const ownerB = await registerUser(app, `wi-iso-b-${suffix}@example.com`, 'Owner B');
    const wsA = await createWorkspace(app, ownerA.cookie, `wi-iso-a-${suffix}`, 'WS A');
    const wsB = await createWorkspace(app, ownerB.cookie, `wi-iso-b-${suffix}`, 'WS B');

    // Cross-workspace assigneeId rejected with 422
    const crossAssignRes = await request(app)
      .post(`/api/workspaces/${wsA}/work-items`)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        kind: 'task',
        title: 'Should fail cross-workspace assignee',
        assigneeId: ownerB.userId,
      });
    expect(crossAssignRes.status).toBe(422);
    expect(problemDetailsSchema.parse(crossAssignRes.body).code).toBe('VALIDATION_ERROR');

    // Non-member listing/creating returns 403 WORKSPACE_ACCESS_DENIED
    const nonMemberListRes = await request(app)
      .get(`/api/workspaces/${wsA}/work-items`)
      .set('Cookie', ownerB.cookie);
    expect(nonMemberListRes.status).toBe(403);
    expect(problemDetailsSchema.parse(nonMemberListRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // Service-level defense-in-depth rejects non-member requester_id at creation time
    const directWorkItemsService = createWorkItemsService({ db: dbClient.db });
    await expect(
      directWorkItemsService.createWorkItem(wsA, ownerB.userId, {
        kind: 'task',
        title: 'Direct service non-member item',
      }),
    ).rejects.toMatchObject({ code: 'WORKSPACE_ACCESS_DENIED' });

    // Create item in wsB, then fetch it via wsA -> 404 RESOURCE_NOT_FOUND
    const createBRes = await request(app)
      .post(`/api/workspaces/${wsB}/work-items`)
      .set('Cookie', ownerB.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        kind: 'request',
        title: 'Secret WS B item',
      });
    expect(createBRes.status).toBe(201);
    const itemBId = createWorkItemSuccessEnvelopeSchema.parse(createBRes.body).data.workItem.id;

    const crossDetailRes = await request(app)
      .get(`/api/workspaces/${wsA}/work-items/${itemBId}`)
      .set('Cookie', ownerA.cookie);
    expect(crossDetailRes.status).toBe(404);
    expect(problemDetailsSchema.parse(crossDetailRes.body).code).toBe('RESOURCE_NOT_FOUND');
  });
});
