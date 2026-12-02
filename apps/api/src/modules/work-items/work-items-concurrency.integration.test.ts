import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listAuditEntriesSuccessEnvelopeSchema,
  problemDetailsSchema,
  updateWorkItemSuccessEnvelopeSchema,
} from '@orbitdesk/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createLogger } from '../../lib/logger.js';
import { createSessionAuthMiddleware } from '../../middleware/session-auth.js';
import { createWorkspaceGuardMiddleware } from '../../middleware/workspace-guard.js';
import { createAuditRepo } from '../identity/audit.repo.js';
import { createAuditRouter } from '../identity/audit.routes.js';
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

describe('work item status transitions, optimistic concurrency, and audit entries integration', () => {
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
    const auditRepo = createAuditRepo(dbClient.db);
    const workItemsService = createWorkItemsService({
      db: dbClient.db,
      auditRepo,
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
              scopedRouter.use('/audit-entries', createAuditRouter({ auditRepo }));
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

  it('executes valid lifecycle transitions and non-status updates with version increments and exact field-diff audit entries', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `wi-tr-o-${suffix}@example.com`, 'Transition Owner');
    const member = await registerUser(app, `wi-tr-m-${suffix}@example.com`, 'Transition Member');
    const workspaceId = await createWorkspace(app, owner.cookie, `wi-tr-${suffix}`, 'Trans WS');

    await dbClient.db
      .insertInto('memberships')
      .values({ workspace_id: workspaceId, user_id: member.userId, role: 'member' })
      .execute();

    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        kind: 'task',
        title: 'Initial title',
        priority: 'low',
      });
    expect(createRes.status).toBe(201);
    const itemId = createWorkItemSuccessEnvelopeSchema.parse(createRes.body).data.workItem.id;

    // 1. open (v1) -> in_progress (v2) + priority/assignee update
    const patch1 = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        status: 'in_progress',
        priority: 'high',
        assigneeId: member.userId,
        version: 1,
      });
    expect(patch1.status).toBe(200);
    const p1 = updateWorkItemSuccessEnvelopeSchema.parse(patch1.body).data;
    expect(p1.workItem.version).toBe(2);
    expect(p1.workItem.status).toBe('in_progress');
    expect(p1.auditEntry.action).toBe('work_item.status_changed');
    expect(p1.auditEntry.metadata).toEqual({
      previousVersion: 1,
      newVersion: 2,
      changes: {
        status: { previous: 'open', new: 'in_progress' },
        priority: { previous: 'low', new: 'high' },
        assigneeId: { previous: null, new: member.userId },
      },
    });

    // 2. Non-status update (v2 -> v3)
    const patch2 = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', member.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        title: 'Refined title',
        dueAt: '2026-12-15T12:00:00.000Z',
        version: 2,
      });
    expect(patch2.status).toBe(200);
    const p2 = updateWorkItemSuccessEnvelopeSchema.parse(patch2.body).data;
    expect(p2.workItem.version).toBe(3);
    expect(p2.auditEntry.action).toBe('work_item.updated');
    expect(p2.auditEntry.metadata).toEqual({
      previousVersion: 2,
      newVersion: 3,
      changes: {
        title: { previous: 'Initial title', new: 'Refined title' },
        dueAt: { previous: null, new: '2026-12-15T12:00:00.000Z' },
      },
    });

    // 3. in_progress (v3) -> completed (v4)
    const patch3 = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        status: 'completed',
        version: 3,
      });
    expect(patch3.status).toBe(200);
    const p3 = updateWorkItemSuccessEnvelopeSchema.parse(patch3.body).data;
    expect(p3.workItem.version).toBe(4);
    expect(p3.workItem.status).toBe('completed');
    expect(p3.auditEntry.action).toBe('work_item.status_changed');

    // 4. Separate item: open -> cancelled
    const cancelCreate = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'request', title: 'To cancel' });
    const cancelItemId = createWorkItemSuccessEnvelopeSchema.parse(cancelCreate.body).data.workItem
      .id;

    const cancelPatch = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${cancelItemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'cancelled', version: 1 });
    expect(cancelPatch.status).toBe(200);
    const pCancel = updateWorkItemSuccessEnvelopeSchema.parse(cancelPatch.body).data;
    expect(pCancel.workItem.status).toBe('cancelled');
    expect(pCancel.workItem.version).toBe(2);
    expect(pCancel.auditEntry.action).toBe('work_item.cancelled');
  });

  it('rejects stale version updates with 409 VERSION_CONFLICT and writes no audit entry', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `wi-stale-${suffix}@example.com`, 'Stale Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `wi-stale-${suffix}`, 'Stale WS');

    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'task', title: 'Stale test' });
    const itemId = createWorkItemSuccessEnvelopeSchema.parse(createRes.body).data.workItem.id;

    // Advance to version 2
    const okPatch = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Updated v2', version: 1 });
    expect(okPatch.status).toBe(200);

    // Attempt stale version 1
    const stalePatch = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Should conflict', version: 1 });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(stalePatch.body).code).toBe('VERSION_CONFLICT');

    const auditRows = await dbClient.db
      .selectFrom('audit_entries')
      .select(['id', 'action'])
      .where('workspace_id', '=', workspaceId)
      .where('entity_type', '=', 'work_item')
      .where('entity_id', '=', itemId)
      .execute();
    expect(auditRows).toHaveLength(2); // created + v2 update only
  });

  it('resolves two concurrent PATCH requests with version=1 to one 200 (v2) and one 409 VERSION_CONFLICT', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `wi-race-${suffix}@example.com`, 'Race Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `wi-race-${suffix}`, 'Race WS');

    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'task', title: 'Race target' });
    const itemId = createWorkItemSuccessEnvelopeSchema.parse(createRes.body).data.workItem.id;

    const [res1, res2] = await Promise.all([
      request(app)
        .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
        .set('Cookie', owner.cookie)
        .set('Origin', ALLOWED_ORIGIN)
        .send({ title: 'Winner A', version: 1 }),
      request(app)
        .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
        .set('Cookie', owner.cookie)
        .set('Origin', ALLOWED_ORIGIN)
        .send({ title: 'Winner B', version: 1 }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winner = res1.status === 200 ? res1 : res2;
    const loser = res1.status === 409 ? res1 : res2;

    expect(updateWorkItemSuccessEnvelopeSchema.parse(winner.body).data.workItem.version).toBe(2);
    expect(problemDetailsSchema.parse(loser.body).code).toBe('VERSION_CONFLICT');

    const dbRow = await dbClient.db
      .selectFrom('work_items')
      .select('version')
      .where('workspace_id', '=', workspaceId)
      .where('id', '=', itemId)
      .executeTakeFirstOrThrow();
    expect(dbRow.version).toBe(2);

    const updateAudits = await dbClient.db
      .selectFrom('audit_entries')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('entity_type', '=', 'work_item')
      .where('entity_id', '=', itemId)
      .where('action', '=', 'work_item.updated')
      .execute();
    expect(updateAudits).toHaveLength(1);
  });

  it('rejects disallowed status transitions with 422 INVALID_STATUS_TRANSITION', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `wi-bad-${suffix}@example.com`, 'Bad Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `wi-bad-${suffix}`, 'Bad WS');

    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'request', title: 'Transition guard' });
    const itemId = createWorkItemSuccessEnvelopeSchema.parse(createRes.body).data.workItem.id;

    // Setting in_review via PATCH
    const toReview = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'in_review', version: 1 });
    expect(toReview.status).toBe(422);
    expect(problemDetailsSchema.parse(toReview.body).code).toBe('INVALID_STATUS_TRANSITION');

    // Setting rejected via PATCH
    const toRejected = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'rejected', version: 1 });
    expect(toRejected.status).toBe(422);
    expect(problemDetailsSchema.parse(toRejected.body).code).toBe('INVALID_STATUS_TRANSITION');

    // Skipping open -> completed
    const skipComplete = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'completed', version: 1 });
    expect(skipComplete.status).toBe(422);
    expect(problemDetailsSchema.parse(skipComplete.body).code).toBe('INVALID_STATUS_TRANSITION');

    // Cancel item, then try to mutate back to in_progress or edit title
    const cancelRes = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'cancelled', version: 1 });
    expect(cancelRes.status).toBe(200);

    const reopenCancelled = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'in_progress', version: 2 });
    expect(reopenCancelled.status).toBe(422);
    expect(problemDetailsSchema.parse(reopenCancelled.body).code).toBe('INVALID_STATUS_TRANSITION');

    const editCancelledTitle = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${itemId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Edit cancelled', version: 2 });
    expect(editCancelledTitle.status).toBe(422);
    expect(problemDetailsSchema.parse(editCancelledTitle.body).code).toBe(
      'INVALID_STATUS_TRANSITION',
    );
  });

  it('forbids completing requests without approval, restricts member PATCH to own/assigned items, and blocks mutations on completed/rejected items', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `wi-rev5-o-${suffix}@example.com`, 'REV5 Owner');
    const admin = await registerUser(app, `wi-rev5-a-${suffix}@example.com`, 'REV5 Admin');
    const requesterMember = await registerUser(
      app,
      `wi-rev5-m1-${suffix}@example.com`,
      'REV5 Requester',
    );
    const otherMember = await registerUser(app, `wi-rev5-m2-${suffix}@example.com`, 'REV5 Other');
    const workspaceId = await createWorkspace(app, owner.cookie, `wi-rev5-${suffix}`, 'REV5 WS');

    await dbClient.db
      .insertInto('memberships')
      .values([
        { workspace_id: workspaceId, user_id: admin.userId, role: 'admin' },
        { workspace_id: workspaceId, user_id: requesterMember.userId, role: 'member' },
        { workspace_id: workspaceId, user_id: otherMember.userId, role: 'member' },
      ])
      .execute();

    // 1. Request created by requesterMember
    const reqCreate = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', requesterMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'request', title: 'Production DB access' });
    expect(reqCreate.status).toBe(201);
    const reqItem = createWorkItemSuccessEnvelopeSchema.parse(reqCreate.body).data.workItem;

    // Non-requester, non-assignee Member cannot edit or cancel another member's item -> 403 INSUFFICIENT_ROLE
    const otherEdit = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}`)
      .set('Cookie', otherMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Unauthorized edit', version: 1 });
    expect(otherEdit.status).toBe(403);
    expect(problemDetailsSchema.parse(otherEdit.body).code).toBe('INSUFFICIENT_ROLE');

    const otherCancel = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}`)
      .set('Cookie', otherMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'cancelled', version: 1 });
    expect(otherCancel.status).toBe(403);
    expect(problemDetailsSchema.parse(otherCancel.body).code).toBe('INSUFFICIENT_ROLE');

    // Admin can edit any item, and requesterMember can move own request open -> in_progress
    const adminEdit = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ priority: 'high', version: 1 });
    expect(adminEdit.status).toBe(200);

    const startReq = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}`)
      .set('Cookie', requesterMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'in_progress', version: 2 });
    expect(startReq.status).toBe(200);

    // Request in_progress -> completed via PATCH is forbidden (must go through approval) -> 422
    const bypassComplete = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'completed', version: 3 });
    expect(bypassComplete.status).toBe(422);
    expect(problemDetailsSchema.parse(bypassComplete.body).code).toBe('INVALID_STATUS_TRANSITION');

    // Submit and reject the request via approval -> status = 'rejected' (v5)
    const submitRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}/submit-approval`)
      .set('Cookie', requesterMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ approverId: owner.userId, version: 3 });
    expect(submitRes.status).toBe(200);

    const rejectRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}/approval/decide`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ decision: 'rejected', rationale: 'Not approved', version: 4 });
    expect(rejectRes.status).toBe(200);

    // Field-only PATCH on rejected item -> 422 INVALID_STATUS_TRANSITION
    const editRejected = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${reqItem.id}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Mutate rejected', version: 5 });
    expect(editRejected.status).toBe(422);
    expect(problemDetailsSchema.parse(editRejected.body).code).toBe('INVALID_STATUS_TRANSITION');

    // 2. Task can be completed via PATCH, and once completed, field-only PATCH is rejected -> 422
    const taskCreate = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', requesterMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'task', title: 'Rotate staging key', assigneeId: otherMember.userId });
    expect(taskCreate.status).toBe(201);
    const taskItem = createWorkItemSuccessEnvelopeSchema.parse(taskCreate.body).data.workItem;

    // Assigned member CAN mutate and complete the task
    const startTask = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${taskItem.id}`)
      .set('Cookie', otherMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'in_progress', version: 1 });
    expect(startTask.status).toBe(200);

    const completeTask = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${taskItem.id}`)
      .set('Cookie', otherMember.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'completed', version: 2 });
    expect(completeTask.status).toBe(200);

    // Field-only PATCH on completed item -> 422 INVALID_STATUS_TRANSITION
    const editCompleted = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${taskItem.id}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Mutate completed', version: 3 });
    expect(editCompleted.status).toBe(422);
    expect(problemDetailsSchema.parse(editCompleted.body).code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('enforces tenant isolation on PATCH and GET /audit-entries with filters and cursor pagination', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const ownerA = await registerUser(app, `wi-aud-a-${suffix}@example.com`, 'Audit Owner A');
    const ownerB = await registerUser(app, `wi-aud-b-${suffix}@example.com`, 'Audit Owner B');
    const wsA = await createWorkspace(app, ownerA.cookie, `wi-aud-a-${suffix}`, 'Audit WS A');
    const wsB = await createWorkspace(app, ownerB.cookie, `wi-aud-b-${suffix}`, 'Audit WS B');

    const createARes = await request(app)
      .post(`/api/workspaces/${wsA}/work-items`)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'task', title: 'WS A item' });
    const itemAId = createWorkItemSuccessEnvelopeSchema.parse(createARes.body).data.workItem.id;

    const createBRes = await request(app)
      .post(`/api/workspaces/${wsB}/work-items`)
      .set('Cookie', ownerB.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'task', title: 'WS B item' });
    const itemBId = createWorkItemSuccessEnvelopeSchema.parse(createBRes.body).data.workItem.id;

    // Cross-workspace assigneeId on PATCH -> 422 VALIDATION_ERROR
    const badAssignee = await request(app)
      .patch(`/api/workspaces/${wsA}/work-items/${itemAId}`)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ assigneeId: ownerB.userId, version: 1 });
    expect(badAssignee.status).toBe(422);
    expect(problemDetailsSchema.parse(badAssignee.body).code).toBe('VALIDATION_ERROR');

    // Cross-workspace workItemId on PATCH -> 404 RESOURCE_NOT_FOUND
    const crossPatch = await request(app)
      .patch(`/api/workspaces/${wsA}/work-items/${itemBId}`)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Cross tenant', version: 1 });
    expect(crossPatch.status).toBe(404);
    expect(problemDetailsSchema.parse(crossPatch.body).code).toBe('RESOURCE_NOT_FOUND');

    // Produce 2 more audit entries on itemAId (total 3 work_item entries for itemAId)
    await request(app)
      .patch(`/api/workspaces/${wsA}/work-items/${itemAId}`)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'in_progress', version: 1 });
    await request(app)
      .patch(`/api/workspaces/${wsA}/work-items/${itemAId}`)
      .set('Cookie', ownerA.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'completed', version: 2 });

    // Non-member GET /audit-entries -> 403 WORKSPACE_ACCESS_DENIED
    const nonMemberAudit = await request(app)
      .get(`/api/workspaces/${wsA}/audit-entries`)
      .set('Cookie', ownerB.cookie);
    expect(nonMemberAudit.status).toBe(403);
    expect(problemDetailsSchema.parse(nonMemberAudit.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // Filter by entityType & entityId + cursor paginate with limit=2
    const page1Res = await request(app)
      .get(`/api/workspaces/${wsA}/audit-entries?entityType=work_item&entityId=${itemAId}&limit=2`)
      .set('Cookie', ownerA.cookie);
    expect(page1Res.status).toBe(200);
    const page1 = listAuditEntriesSuccessEnvelopeSchema.parse(page1Res.body).data;
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    expect(page1.items.every((e) => e.workspaceId === wsA)).toBe(true);

    const page2Res = await request(app)
      .get(
        `/api/workspaces/${wsA}/audit-entries?entityType=work_item&entityId=${itemAId}&limit=2&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`,
      )
      .set('Cookie', ownerA.cookie);
    expect(page2Res.status).toBe(200);
    const page2 = listAuditEntriesSuccessEnvelopeSchema.parse(page2Res.body).data;
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();

    const allIds = [...page1.items.map((e) => e.id), ...page2.items.map((e) => e.id)];
    expect(new Set(allIds).size).toBe(3);
  });
});
