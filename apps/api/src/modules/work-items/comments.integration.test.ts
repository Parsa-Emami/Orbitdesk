import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authSuccessEnvelopeSchema,
  createCommentSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listCommentsSuccessEnvelopeSchema,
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
import { createCommentsService } from './comments.service.js';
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

describe('append-only comments API, outbox deduplication, and cursor pagination integration', () => {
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
    const commentsService = createCommentsService({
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
                createWorkItemsRouter({ workItemsService, approvalsService, commentsService }),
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

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
  });

  afterAll(async () => {
    await dbClient.close();
  });

  it('creates comments with audit entries and deduplicated outbox events excluding the author', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const requester = await registerUser(app, `cm-req-${suffix}@example.com`, 'CM Requester');
    const assignee = await registerUser(app, `cm-asg-${suffix}@example.com`, 'CM Assignee');
    const thirdMember = await registerUser(app, `cm-mem-${suffix}@example.com`, 'CM Member');
    const workspaceId = await createWorkspace(app, requester.cookie, `cm-${suffix}`, 'CM WS');
    await addMember(workspaceId, assignee.userId, 'member');
    await addMember(workspaceId, thirdMember.userId, 'member');

    // Blank body -> 422 VALIDATION_ERROR
    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'request', title: 'Review vendor SOC2', assigneeId: assignee.userId });
    expect(createRes.status).toBe(201);
    const workItem = createWorkItemSuccessEnvelopeSchema.parse(createRes.body).data.workItem;

    const blankRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItem.id}/comments`)
      .set('Cookie', thirdMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ body: '   ' });
    expect(blankRes.status).toBe(422);
    expect(problemDetailsSchema.parse(blankRes.body).code).toBe('VALIDATION_ERROR');

    // Third member comments -> notifies both requester and assignee
    const commentRes1 = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItem.id}/comments`)
      .set('Cookie', thirdMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ body: '  Attached SOC2 report for review.  ' });
    expect(commentRes1.status).toBe(201);
    const created1 = createCommentSuccessEnvelopeSchema.parse(commentRes1.body).data;
    expect(created1.comment.body).toBe('Attached SOC2 report for review.');
    expect(created1.comment.authorId).toBe(thirdMember.userId);
    expect(created1.auditEntry.entityType).toBe('comment');
    expect(created1.auditEntry.entityId).toBe(created1.comment.id);
    expect(created1.auditEntry.action).toBe('comment.created');

    const outbox1 = await dbClient.db
      .selectFrom('outbox_events')
      .select(['idempotency_key', 'event_type', 'payload'])
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'comment.created')
      .execute();
    const recipients1 = outbox1
      .map((r) => r.payload['recipientUserId'])
      .filter((v): v is string => typeof v === 'string')
      .sort();
    expect(recipients1).toEqual([requester.userId, assignee.userId].sort());

    // Self-assigned item commented on by requester -> zero outbox rows
    const selfItemRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'task', title: 'Self task', assigneeId: requester.userId });
    expect(selfItemRes.status).toBe(201);
    const selfItem = createWorkItemSuccessEnvelopeSchema.parse(selfItemRes.body).data.workItem;

    const selfCommentRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${selfItem.id}/comments`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ body: 'Note to self' });
    expect(selfCommentRes.status).toBe(201);

    const outboxTotal = await dbClient.db
      .selectFrom('outbox_events')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'comment.created')
      .execute();
    expect(outboxTotal).toHaveLength(2);

    // GET /work-items/:id omits comments
    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie);
    expect(detailRes.status).toBe(200);
    const detail = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect('comments' in detail).toBe(false);
  });

  it('lists comments oldest-first with deterministic cursor pagination and enforces tenant isolation', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `cm-pg-o-${suffix}@example.com`, 'CM Page Owner');
    const outsider = await registerUser(app, `cm-pg-x-${suffix}@example.com`, 'CM Page Outsider');
    const wsA = await createWorkspace(app, owner.cookie, `cm-pg-a-${suffix}`, 'CM Page WS A');
    const wsB = await createWorkspace(app, outsider.cookie, `cm-pg-b-${suffix}`, 'CM Page WS B');

    const itemRes = await request(app)
      .post(`/api/workspaces/${wsA}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'request', title: 'Paginated comments' });
    expect(itemRes.status).toBe(201);
    const workItem = createWorkItemSuccessEnvelopeSchema.parse(itemRes.body).data.workItem;

    for (const body of ['First', 'Second', 'Third']) {
      const res = await request(app)
        .post(`/api/workspaces/${wsA}/work-items/${workItem.id}/comments`)
        .set('Cookie', owner.cookie)
        .set('Origin', ALLOWED_ORIGIN)
        .send({ body });
      expect(res.status).toBe(201);
    }

    const page1Res = await request(app)
      .get(`/api/workspaces/${wsA}/work-items/${workItem.id}/comments?limit=2`)
      .set('Cookie', owner.cookie);
    expect(page1Res.status).toBe(200);
    const page1 = listCommentsSuccessEnvelopeSchema.parse(page1Res.body).data;
    expect(page1.items.map((c) => c.body)).toEqual(['First', 'Second']);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await request(app)
      .get(
        `/api/workspaces/${wsA}/work-items/${workItem.id}/comments?limit=2&cursor=${page1.nextCursor}`,
      )
      .set('Cookie', owner.cookie);
    expect(page2Res.status).toBe(200);
    const page2 = listCommentsSuccessEnvelopeSchema.parse(page2Res.body).data;
    expect(page2.items.map((c) => c.body)).toEqual(['Third']);
    expect(page2.nextCursor).toBeNull();

    // Cross-workspace 403 and missing work item 404
    const crossListRes = await request(app)
      .get(`/api/workspaces/${wsA}/work-items/${workItem.id}/comments`)
      .set('Cookie', outsider.cookie);
    expect(crossListRes.status).toBe(403);
    expect(problemDetailsSchema.parse(crossListRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    const crossWorkItemRes = await request(app)
      .get(`/api/workspaces/${wsB}/work-items/${workItem.id}/comments`)
      .set('Cookie', outsider.cookie);
    expect(crossWorkItemRes.status).toBe(404);
    expect(problemDetailsSchema.parse(crossWorkItemRes.body).code).toBe('RESOURCE_NOT_FOUND');

    // Append-only: no PATCH or DELETE endpoints
    const patchRes = await request(app)
      .patch(`/api/workspaces/${wsA}/work-items/${workItem.id}/comments/${page1.items[0]?.id}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ body: 'Edited' });
    expect(patchRes.status).toBe(404);

    const deleteRes = await request(app)
      .delete(`/api/workspaces/${wsA}/work-items/${workItem.id}/comments/${page1.items[0]?.id}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(deleteRes.status).toBe(404);
  });
});
