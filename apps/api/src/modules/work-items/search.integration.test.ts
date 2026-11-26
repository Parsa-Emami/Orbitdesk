import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listWorkItemsSuccessEnvelopeSchema,
  problemDetailsSchema,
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

describe('work items full-text search (?q=) integration', () => {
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

  async function addMember(
    workspaceId: string,
    userId: string,
    role: 'owner' | 'admin' | 'member',
  ): Promise<void> {
    await dbClient.db
      .insertInto('memberships')
      .values({ workspace_id: workspaceId, user_id: userId, role })
      .execute();
  }

  async function createItem(
    app: ReturnType<typeof buildTestApp>,
    cookie: string,
    workspaceId: string,
    body: {
      kind: 'request' | 'task';
      title: string;
      description?: string;
      assigneeId?: string;
    },
  ) {
    const res = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send(body);
    expect(res.status).toBe(201);
    return createWorkItemSuccessEnvelopeSchema.parse(res.body).data.workItem;
  }

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
  });

  afterAll(async () => {
    await dbClient.close();
  });

  it('supports websearch_to_tsquery phrase/negation and handles punctuation safely', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `srch-op-${suffix}@example.com`, 'Search Owner');
    const wsId = await createWorkspace(app, owner.cookie, `srch-op-${suffix}`, 'Search Ops');

    const activeRds = await createItem(app, owner.cookie, wsId, {
      kind: 'request',
      title: 'Upgrade staging RDS instance class',
      description: 'Move staging RDS from db.t4g.medium to db.m6g.large.',
    });
    await createItem(app, owner.cookie, wsId, {
      kind: 'request',
      title: 'Upgrade staging RDS (cancelled)',
      description: 'Superseded staging RDS plan.',
    });
    await createItem(app, owner.cookie, wsId, {
      kind: 'task',
      title: 'Rotate Redis credentials',
      description: 'Update production auth secret.',
    });

    const searchRes = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({ q: '"staging rds" -cancelled' })
      .set('Cookie', owner.cookie);
    expect(searchRes.status).toBe(200);
    const parsedSearch = listWorkItemsSuccessEnvelopeSchema.parse(searchRes.body).data;
    expect(parsedSearch.items.map((item) => item.id)).toEqual([activeRds.id]);

    const punctuationRes = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({ q: "\"unclosed 'quote' !!! --- & | ()" })
      .set('Cookie', owner.cookie);
    expect(punctuationRes.status).toBe(200);
    listWorkItemsSuccessEnvelopeSchema.parse(punctuationRes.body);
  });

  it('orders results by ts_rank DESC with updated_at DESC tie-break', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `srch-rk-${suffix}@example.com`, 'Rank Owner');
    const wsId = await createWorkspace(app, owner.cookie, `srch-rk-${suffix}`, 'Rank WS');

    // Older item with multiple matches in title + description -> higher ts_rank
    const highRank = await createItem(app, owner.cookie, wsId, {
      kind: 'request',
      title: 'Terraform VPC peering for Terraform modules',
      description: 'Terraform state and Terraform VPC peering rollout checklist.',
    });

    // Newer item with a single mention in description -> lower ts_rank
    const lowRankNewer = await createItem(app, owner.cookie, wsId, {
      kind: 'task',
      title: 'Audit billing tags',
      description: 'Verify terraform label on staging.',
    });

    // Ensure lowRankNewer has a strictly newer updated_at than highRank
    await dbClient.db
      .updateTable('work_items')
      .set({ updated_at: new Date('2026-11-26T10:00:00.000Z') })
      .where('workspace_id', '=', wsId)
      .where('id', '=', highRank.id)
      .execute();
    await dbClient.db
      .updateTable('work_items')
      .set({ updated_at: new Date('2026-11-26T12:00:00.000Z') })
      .where('workspace_id', '=', wsId)
      .where('id', '=', lowRankNewer.id)
      .execute();

    const res = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({ q: 'terraform' })
      .set('Cookie', owner.cookie);
    expect(res.status).toBe(200);
    const items = listWorkItemsSuccessEnvelopeSchema.parse(res.body).data.items;
    expect(items.map((item) => item.id)).toEqual([highRank.id, lowRankNewer.id]);
  });

  it('enforces strict cross-workspace isolation on search queries', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const ownerA = await registerUser(app, `srch-a-${suffix}@example.com`, 'Owner A');
    const ownerB = await registerUser(app, `srch-b-${suffix}@example.com`, 'Owner B');
    const wsA = await createWorkspace(app, ownerA.cookie, `srch-a-${suffix}`, 'WS A');
    const wsB = await createWorkspace(app, ownerB.cookie, `srch-b-${suffix}`, 'WS B');

    const itemA = await createItem(app, ownerA.cookie, wsA, {
      kind: 'request',
      title: 'Upgrade staging RDS instance class',
      description: 'Workspace A database upgrade.',
    });
    await createItem(app, ownerB.cookie, wsB, {
      kind: 'request',
      title: 'Upgrade staging RDS instance class',
      description: 'Workspace B database upgrade.',
    });

    const resA = await request(app)
      .get(`/api/workspaces/${wsA}/work-items`)
      .query({ q: 'staging rds' })
      .set('Cookie', ownerA.cookie);
    expect(resA.status).toBe(200);
    const itemsA = listWorkItemsSuccessEnvelopeSchema.parse(resA.body).data.items;
    expect(itemsA.map((item) => item.id)).toEqual([itemA.id]);

    const crossRes = await request(app)
      .get(`/api/workspaces/${wsA}/work-items`)
      .query({ q: 'staging rds' })
      .set('Cookie', ownerB.cookie);
    expect(crossRes.status).toBe(403);
    expect(problemDetailsSchema.parse(crossRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');
  });

  it('falls back to standard updated_at DESC ordering for blank or whitespace-only q', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `srch-bl-${suffix}@example.com`, 'Blank Owner');
    const wsId = await createWorkspace(app, owner.cookie, `srch-bl-${suffix}`, 'Blank WS');

    const first = await createItem(app, owner.cookie, wsId, {
      kind: 'task',
      title: 'First item',
    });
    const second = await createItem(app, owner.cookie, wsId, {
      kind: 'task',
      title: 'Second item',
    });

    await dbClient.db
      .updateTable('work_items')
      .set({ updated_at: new Date('2026-11-26T09:00:00.000Z') })
      .where('workspace_id', '=', wsId)
      .where('id', '=', first.id)
      .execute();
    await dbClient.db
      .updateTable('work_items')
      .set({ updated_at: new Date('2026-11-26T11:00:00.000Z') })
      .where('workspace_id', '=', wsId)
      .where('id', '=', second.id)
      .execute();

    const baselineRes = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .set('Cookie', owner.cookie);
    expect(baselineRes.status).toBe(200);
    const baselineIds = listWorkItemsSuccessEnvelopeSchema
      .parse(baselineRes.body)
      .data.items.map((item) => item.id);
    expect(baselineIds).toEqual([second.id, first.id]);

    for (const qValue of ['', '   ']) {
      const res = await request(app)
        .get(`/api/workspaces/${wsId}/work-items`)
        .query({ q: qValue })
        .set('Cookie', owner.cookie);
      expect(res.status).toBe(200);
      const ids = listWorkItemsSuccessEnvelopeSchema
        .parse(res.body)
        .data.items.map((item) => item.id);
      expect(ids).toEqual(baselineIds);
    }
  });

  it('combines filters with ranked cursor pagination and rejects mode-mismatched cursors', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `srch-pg-${suffix}@example.com`, 'Page Owner');
    const assignee = await registerUser(app, `srch-as-${suffix}@example.com`, 'Page Assignee');
    const wsId = await createWorkspace(app, owner.cookie, `srch-pg-${suffix}`, 'Page WS');
    await addMember(wsId, assignee.userId, 'member');

    // Create 5 matching requests assigned to assignee, plus 1 task that should be filtered out by kind
    const matchingIds: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const item = await createItem(app, owner.cookie, wsId, {
        kind: 'request',
        title: `Kubernetes ingress migration ${i}`,
        description:
          i === 1 ? 'Kubernetes ingress ingress ingress priority.' : 'Kubernetes ingress.',
        assigneeId: assignee.userId,
      });
      matchingIds.push(item.id);
    }
    await createItem(app, owner.cookie, wsId, {
      kind: 'task',
      title: 'Kubernetes ingress task',
      assigneeId: assignee.userId,
    });

    const fullRes = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({
        q: 'kubernetes ingress',
        kind: 'request',
        status: 'open',
        assigneeId: assignee.userId,
        requesterId: owner.userId,
        limit: 10,
      })
      .set('Cookie', owner.cookie);
    expect(fullRes.status).toBe(200);
    const expectedOrder = listWorkItemsSuccessEnvelopeSchema
      .parse(fullRes.body)
      .data.items.map((item) => item.id);
    expect(expectedOrder).toHaveLength(5);
    expect(new Set(expectedOrder)).toEqual(new Set(matchingIds));

    // Paginate limit=2 across all pages
    const page1Res = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({
        q: 'kubernetes ingress',
        kind: 'request',
        status: 'open',
        assigneeId: assignee.userId,
        requesterId: owner.userId,
        limit: 2,
      })
      .set('Cookie', owner.cookie);
    expect(page1Res.status).toBe(200);
    const page1 = listWorkItemsSuccessEnvelopeSchema.parse(page1Res.body).data;
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({
        q: 'kubernetes ingress',
        kind: 'request',
        status: 'open',
        assigneeId: assignee.userId,
        requesterId: owner.userId,
        limit: 2,
        cursor: page1.nextCursor,
      })
      .set('Cookie', owner.cookie);
    expect(page2Res.status).toBe(200);
    const page2 = listWorkItemsSuccessEnvelopeSchema.parse(page2Res.body).data;
    expect(page2.items).toHaveLength(2);
    expect(page2.nextCursor).not.toBeNull();

    const page3Res = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({
        q: 'kubernetes ingress',
        kind: 'request',
        status: 'open',
        assigneeId: assignee.userId,
        requesterId: owner.userId,
        limit: 2,
        cursor: page2.nextCursor,
      })
      .set('Cookie', owner.cookie);
    expect(page3Res.status).toBe(200);
    const page3 = listWorkItemsSuccessEnvelopeSchema.parse(page3Res.body).data;
    expect(page3.items).toHaveLength(1);
    expect(page3.nextCursor).toBeNull();

    const paginatedOrder = [...page1.items, ...page2.items, ...page3.items].map((i) => i.id);
    expect(paginatedOrder).toEqual(expectedOrder);

    // Search cursor rejected in standard mode -> 422 VALIDATION_ERROR
    const searchCursorInStandardRes = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({ cursor: page1.nextCursor })
      .set('Cookie', owner.cookie);
    expect(searchCursorInStandardRes.status).toBe(422);
    expect(problemDetailsSchema.parse(searchCursorInStandardRes.body).code).toBe(
      'VALIDATION_ERROR',
    );

    // Standard cursor rejected in search mode -> 422 VALIDATION_ERROR
    const standardPage1Res = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({ limit: 2 })
      .set('Cookie', owner.cookie);
    expect(standardPage1Res.status).toBe(200);
    const standardCursor = listWorkItemsSuccessEnvelopeSchema.parse(standardPage1Res.body).data
      .nextCursor;
    expect(standardCursor).not.toBeNull();

    const standardCursorInSearchRes = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .query({ q: 'kubernetes', cursor: standardCursor })
      .set('Cookie', owner.cookie);
    expect(standardCursorInSearchRes.status).toBe(422);
    expect(problemDetailsSchema.parse(standardCursorInSearchRes.body).code).toBe(
      'VALIDATION_ERROR',
    );
  });
});
