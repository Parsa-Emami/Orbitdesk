import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  approvalActionSuccessEnvelopeSchema,
  authSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  problemDetailsSchema,
  updateWorkItemSuccessEnvelopeSchema,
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

describe('submit-approval transitions, approval outbox fan-out, and in_review lock integration', () => {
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

  async function createWorkItem(
    app: ReturnType<typeof buildTestApp>,
    cookie: string,
    workspaceId: string,
    title: string,
  ) {
    const res = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind: 'request', title });
    expect(res.status).toBe(201);
    return createWorkItemSuccessEnvelopeSchema.parse(res.body).data.workItem;
  }

  function submitApproval(
    app: ReturnType<typeof buildTestApp>,
    cookie: string,
    workspaceId: string,
    workItemId: string,
    body: Record<string, unknown>,
  ) {
    return request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/submit-approval`)
      .set('Cookie', cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send(body);
  }

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
  });

  afterAll(async () => {
    await dbClient.close();
  });

  it('atomically moves an open item to in_review with a pending approval, audit entry, and approver notification', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const requester = await registerUser(app, `ap-submit-r-${suffix}@example.com`, 'AP Requester');
    const approver = await registerUser(app, `ap-submit-a-${suffix}@example.com`, 'AP Approver');
    const workspaceId = await createWorkspace(
      app,
      requester.cookie,
      `ap-submit-${suffix}`,
      'AP Submit WS',
    );
    await addMember(workspaceId, approver.userId, 'member');

    const workItem = await createWorkItem(
      app,
      requester.cookie,
      workspaceId,
      'Upgrade staging RDS instance class',
    );
    expect(workItem.status).toBe('open');
    expect(workItem.version).toBe(1);

    const res = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      approverId: approver.userId,
      version: 1,
    });
    expect(res.status).toBe(200);

    const data = approvalActionSuccessEnvelopeSchema.parse(res.body).data;
    expect(data.workItem.status).toBe('in_review');
    expect(data.workItem.version).toBe(2);
    expect(data.approval.status).toBe('pending');
    expect(data.approval.workItemId).toBe(workItem.id);
    expect(data.approval.approverId).toBe(approver.userId);
    expect(data.approval.requestedByUserId).toBe(requester.userId);
    expect(data.approval.decidedByUserId).toBeNull();
    expect(data.approval.decidedAt).toBeNull();
    expect(data.auditEntry.entityType).toBe('approval');
    expect(data.auditEntry.entityId).toBe(data.approval.id);
    expect(data.auditEntry.actorUserId).toBe(requester.userId);
    expect(data.auditEntry.action).toBe('approval.submitted');

    const outboxRows = await dbClient.db
      .selectFrom('outbox_events')
      .select(['idempotency_key', 'event_type', 'payload'])
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]?.event_type).toBe('approval.submitted');
    expect(outboxRows[0]?.idempotency_key).toBe(
      `approval.submitted:${data.approval.id}:${approver.userId}`,
    );
    expect(outboxRows[0]?.payload['recipientUserId']).toBe(approver.userId);
    expect(outboxRows[0]?.payload['workItemId']).toBe(workItem.id);

    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', approver.cookie);
    expect(detailRes.status).toBe(200);
    const detail = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect(detail.workItem.status).toBe('in_review');
    expect(detail.approvals).toHaveLength(1);
    expect(detail.approvals[0]?.id).toBe(data.approval.id);
    expect(detail.approvals[0]?.status).toBe('pending');
  });

  it('fans out approval.submitted events to workspace Owners and Admins excluding the requester', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `ap-fan-o-${suffix}@example.com`, 'AP Fan Owner');
    const admin = await registerUser(app, `ap-fan-a-${suffix}@example.com`, 'AP Fan Admin');
    const requester = await registerUser(app, `ap-fan-r-${suffix}@example.com`, 'AP Fan Requester');
    const workspaceId = await createWorkspace(app, owner.cookie, `ap-fan-${suffix}`, 'AP Fan WS');
    await addMember(workspaceId, admin.userId, 'admin');
    await addMember(workspaceId, requester.userId, 'member');

    const workItem = await createWorkItem(
      app,
      requester.cookie,
      workspaceId,
      'Provision analytics warehouse',
    );

    const res = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      version: 1,
    });
    expect(res.status).toBe(200);

    const data = approvalActionSuccessEnvelopeSchema.parse(res.body).data;
    expect(data.approval.approverId).toBeNull();
    expect(data.workItem.status).toBe('in_review');

    const outboxRows = await dbClient.db
      .selectFrom('outbox_events')
      .select(['idempotency_key', 'payload'])
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'approval.submitted')
      .execute();

    const recipients = outboxRows
      .map((row) => row.payload['recipientUserId'])
      .filter((value): value is string => typeof value === 'string')
      .sort();
    expect(recipients).toEqual([owner.userId, admin.userId].sort());
    expect(recipients).not.toContain(requester.userId);
    expect(outboxRows.map((row) => row.idempotency_key).sort()).toEqual(
      [
        `approval.submitted:${data.approval.id}:${owner.userId}`,
        `approval.submitted:${data.approval.id}:${admin.userId}`,
      ].sort(),
    );
  });

  it('rejects self-approval, non-member approvers, stale versions, and non-submittable statuses', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const requester = await registerUser(app, `ap-rej-r-${suffix}@example.com`, 'AP Rej Requester');
    const outsider = await registerUser(app, `ap-rej-x-${suffix}@example.com`, 'AP Outsider');
    const workspaceId = await createWorkspace(
      app,
      requester.cookie,
      `ap-rej-${suffix}`,
      'AP Rej WS',
    );

    const workItem = await createWorkItem(app, requester.cookie, workspaceId, 'Rotate API keys');

    const selfRes = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      approverId: requester.userId,
      version: 1,
    });
    expect(selfRes.status).toBe(403);
    expect(problemDetailsSchema.parse(selfRes.body).code).toBe('SELF_APPROVAL_FORBIDDEN');

    const outsiderRes = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      approverId: outsider.userId,
      version: 1,
    });
    expect(outsiderRes.status).toBe(422);
    const outsiderProblem = problemDetailsSchema.parse(outsiderRes.body);
    expect(outsiderProblem.code).toBe('VALIDATION_ERROR');
    expect(outsiderProblem.errors?.[0]?.field).toBe('approverId');

    const staleRes = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      version: 99,
    });
    expect(staleRes.status).toBe(409);
    expect(problemDetailsSchema.parse(staleRes.body).code).toBe('VERSION_CONFLICT');

    const unchangedApprovals = await dbClient.db
      .selectFrom('approvals')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .execute();
    expect(unchangedApprovals).toHaveLength(0);

    const startRes = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'in_progress', version: 1 });
    expect(startRes.status).toBe(200);
    expect(updateWorkItemSuccessEnvelopeSchema.parse(startRes.body).data.workItem.version).toBe(2);

    const completeRes = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'completed', version: 2 });
    expect(completeRes.status).toBe(200);
    expect(updateWorkItemSuccessEnvelopeSchema.parse(completeRes.body).data.workItem.version).toBe(
      3,
    );

    const completedRes = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      version: 3,
    });
    expect(completedRes.status).toBe(422);
    expect(problemDetailsSchema.parse(completedRes.body).code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('returns 404 when the work item belongs to another workspace', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const ownerA = await registerUser(app, `ap-iso-a-${suffix}@example.com`, 'AP Iso A');
    const ownerB = await registerUser(app, `ap-iso-b-${suffix}@example.com`, 'AP Iso B');
    const wsA = await createWorkspace(app, ownerA.cookie, `ap-iso-a-${suffix}`, 'AP Iso WS A');
    const wsB = await createWorkspace(app, ownerB.cookie, `ap-iso-b-${suffix}`, 'AP Iso WS B');

    const itemB = await createWorkItem(app, ownerB.cookie, wsB, 'Secret WS B item');

    const res = await submitApproval(app, ownerA.cookie, wsA, itemB.id, { version: 1 });
    expect(res.status).toBe(404);
    expect(problemDetailsSchema.parse(res.body).code).toBe('RESOURCE_NOT_FOUND');
  });

  it('locks generic PATCH mutations while the work item is in review', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const requester = await registerUser(
      app,
      `ap-lock-r-${suffix}@example.com`,
      'AP Lock Requester',
    );
    const workspaceId = await createWorkspace(
      app,
      requester.cookie,
      `ap-lock-${suffix}`,
      'AP Lock WS',
    );
    const workItem = await createWorkItem(app, requester.cookie, workspaceId, 'Draft Q4 budget');

    const submitRes = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      version: 1,
    });
    expect(submitRes.status).toBe(200);
    expect(approvalActionSuccessEnvelopeSchema.parse(submitRes.body).data.workItem.version).toBe(2);

    const titleRes = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Draft Q4 budget v2', version: 2 });
    expect(titleRes.status).toBe(409);
    expect(problemDetailsSchema.parse(titleRes.body).code).toBe('WORK_ITEM_IN_REVIEW_LOCKED');

    const cancelRes = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ status: 'cancelled', version: 2 });
    expect(cancelRes.status).toBe(409);
    expect(problemDetailsSchema.parse(cancelRes.body).code).toBe('WORK_ITEM_IN_REVIEW_LOCKED');

    const staleRes = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ title: 'Stale edit', version: 1 });
    expect(staleRes.status).toBe(409);
    expect(problemDetailsSchema.parse(staleRes.body).code).toBe('WORK_ITEM_IN_REVIEW_LOCKED');

    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie);
    const detail = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect(detail.workItem.status).toBe('in_review');
    expect(detail.workItem.version).toBe(2);
    expect(detail.workItem.title).toBe('Draft Q4 budget');
  });
});
