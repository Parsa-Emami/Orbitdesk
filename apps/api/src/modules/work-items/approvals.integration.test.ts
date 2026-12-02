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
    kind: 'request' | 'task' = 'request',
  ) {
    const res = await request(app)
      .post(`/api/workspaces/${workspaceId}/work-items`)
      .set('Cookie', cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ kind, title });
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

  function decideApproval(
    app: ReturnType<typeof buildTestApp>,
    cookie: string,
    workspaceId: string,
    workItemId: string,
    body: Record<string, unknown>,
  ) {
    return request(app)
      .post(`/api/workspaces/${workspaceId}/work-items/${workItemId}/approval/decide`)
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

    const workItem = await createWorkItem(
      app,
      requester.cookie,
      workspaceId,
      'Rotate API keys',
      'task',
    );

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

  it('approves a pending item via designated Member and via Admin on unassigned approval', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `ap-dec-o-${suffix}@example.com`, 'AP Dec Owner');
    const admin = await registerUser(app, `ap-dec-a-${suffix}@example.com`, 'AP Dec Admin');
    const designatedMember = await registerUser(
      app,
      `ap-dec-m-${suffix}@example.com`,
      'AP Dec Member',
    );
    const workspaceId = await createWorkspace(app, owner.cookie, `ap-dec-${suffix}`, 'AP Dec WS');
    await addMember(workspaceId, admin.userId, 'admin');
    await addMember(workspaceId, designatedMember.userId, 'member');

    // Designated member approves
    const item1 = await createWorkItem(app, owner.cookie, workspaceId, 'Approve cloud spend');
    const submit1 = await submitApproval(app, owner.cookie, workspaceId, item1.id, {
      approverId: designatedMember.userId,
      version: 1,
    });
    expect(submit1.status).toBe(200);

    const approveRes1 = await decideApproval(app, designatedMember.cookie, workspaceId, item1.id, {
      decision: 'approved',
      rationale: 'Budget looks solid',
      version: 2,
    });
    expect(approveRes1.status).toBe(200);
    const data1 = approvalActionSuccessEnvelopeSchema.parse(approveRes1.body).data;
    expect(data1.workItem.status).toBe('completed');
    expect(data1.workItem.version).toBe(3);
    expect(data1.approval.status).toBe('approved');
    expect(data1.approval.decidedByUserId).toBe(designatedMember.userId);
    expect(data1.approval.decidedAt).not.toBeNull();
    expect(data1.approval.rationale).toBe('Budget looks solid');
    expect(data1.auditEntry.entityType).toBe('approval');
    expect(data1.auditEntry.entityId).toBe(data1.approval.id);
    expect(data1.auditEntry.action).toBe('approval.decided');

    const outbox1 = await dbClient.db
      .selectFrom('outbox_events')
      .select(['idempotency_key', 'event_type', 'payload'])
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'approval.decided')
      .execute();
    expect(outbox1).toHaveLength(1);
    expect(outbox1[0]?.idempotency_key).toBe(
      `approval.decided:${data1.approval.id}:${owner.userId}`,
    );
    expect(outbox1[0]?.payload['recipientUserId']).toBe(owner.userId);
    expect(outbox1[0]?.payload['decision']).toBe('approved');

    // Admin approves an unassigned pending approval (without rationale)
    const item2 = await createWorkItem(app, owner.cookie, workspaceId, 'Approve SOC2 vendor');
    const submit2 = await submitApproval(app, owner.cookie, workspaceId, item2.id, {
      version: 1,
    });
    expect(submit2.status).toBe(200);

    const approveRes2 = await decideApproval(app, admin.cookie, workspaceId, item2.id, {
      decision: 'approved',
      version: 2,
    });
    expect(approveRes2.status).toBe(200);
    const data2 = approvalActionSuccessEnvelopeSchema.parse(approveRes2.body).data;
    expect(data2.workItem.status).toBe('completed');
    expect(data2.workItem.version).toBe(3);
    expect(data2.approval.status).toBe('approved');
    expect(data2.approval.decidedByUserId).toBe(admin.userId);
    expect(data2.approval.rationale).toBeNull();
  });

  it('handles changes_requested with rationale validation, unlocks PATCH, and supports full re-submission cycle', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const requester = await registerUser(app, `ap-chg-r-${suffix}@example.com`, 'AP Chg Requester');
    const approver = await registerUser(app, `ap-chg-a-${suffix}@example.com`, 'AP Chg Approver');
    const workspaceId = await createWorkspace(
      app,
      requester.cookie,
      `ap-chg-${suffix}`,
      'AP Chg WS',
    );
    await addMember(workspaceId, approver.userId, 'admin');

    const workItem = await createWorkItem(
      app,
      requester.cookie,
      workspaceId,
      'Provision staging VPC',
    );
    const submit1 = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      approverId: approver.userId,
      version: 1,
    });
    expect(submit1.status).toBe(200);

    // Missing and blank rationale -> 422 VALIDATION_ERROR on rationale
    for (const badBody of [
      { decision: 'changes_requested', version: 2 },
      { decision: 'changes_requested', rationale: '   ', version: 2 },
    ]) {
      const badRes = await decideApproval(app, approver.cookie, workspaceId, workItem.id, badBody);
      expect(badRes.status).toBe(422);
      const problem = problemDetailsSchema.parse(badRes.body);
      expect(problem.code).toBe('VALIDATION_ERROR');
      expect(problem.errors?.[0]?.field).toBe('rationale');
    }

    // Valid changes_requested moves item back to open (version 3)
    const changeRes = await decideApproval(app, approver.cookie, workspaceId, workItem.id, {
      decision: 'changes_requested',
      rationale: 'Add CIDR allocation table',
      version: 2,
    });
    expect(changeRes.status).toBe(200);
    const changeData = approvalActionSuccessEnvelopeSchema.parse(changeRes.body).data;
    expect(changeData.workItem.status).toBe('open');
    expect(changeData.workItem.version).toBe(3);
    expect(changeData.approval.status).toBe('changes_requested');
    expect(changeData.approval.rationale).toBe('Add CIDR allocation table');

    // Requester can now PATCH the open item (version 4)
    const patchRes = await request(app)
      .patch(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ description: 'Added 10.20.0.0/16 CIDR table', version: 3 });
    expect(patchRes.status).toBe(200);
    expect(updateWorkItemSuccessEnvelopeSchema.parse(patchRes.body).data.workItem.version).toBe(4);

    // Re-submit for approval (version 5)
    const submit2 = await submitApproval(app, requester.cookie, workspaceId, workItem.id, {
      approverId: approver.userId,
      version: 4,
    });
    expect(submit2.status).toBe(200);
    const submit2Data = approvalActionSuccessEnvelopeSchema.parse(submit2.body).data;
    expect(submit2Data.workItem.status).toBe('in_review');
    expect(submit2Data.workItem.version).toBe(5);
    expect(submit2Data.approval.status).toBe('pending');
    expect(submit2Data.approval.id).not.toBe(changeData.approval.id);

    // Approver approves second submission (completed, version 6)
    const approveRes = await decideApproval(app, approver.cookie, workspaceId, workItem.id, {
      decision: 'approved',
      version: 5,
    });
    expect(approveRes.status).toBe(200);
    const approveData = approvalActionSuccessEnvelopeSchema.parse(approveRes.body).data;
    expect(approveData.workItem.status).toBe('completed');
    expect(approveData.workItem.version).toBe(6);

    // GET /work-items/:id lists both approvals
    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie);
    expect(detailRes.status).toBe(200);
    const detail = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect(detail.approvals).toHaveLength(2);
    expect(detail.approvals.map((a) => a.status).sort()).toEqual(['approved', 'changes_requested']);
  });

  it('rejects a pending approval with mandatory rationale and writes audit + outbox records', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const requester = await registerUser(app, `ap-rjt-r-${suffix}@example.com`, 'AP Rjt Requester');
    const approver = await registerUser(app, `ap-rjt-a-${suffix}@example.com`, 'AP Rjt Approver');
    const workspaceId = await createWorkspace(
      app,
      requester.cookie,
      `ap-rjt-${suffix}`,
      'AP Rjt WS',
    );
    await addMember(workspaceId, approver.userId, 'admin');

    const workItem = await createWorkItem(app, requester.cookie, workspaceId, 'Unbudgeted tool');
    expect(
      (await submitApproval(app, requester.cookie, workspaceId, workItem.id, { version: 1 }))
        .status,
    ).toBe(200);

    const missingRationaleRes = await decideApproval(
      app,
      approver.cookie,
      workspaceId,
      workItem.id,
      { decision: 'rejected', rationale: '  ', version: 2 },
    );
    expect(missingRationaleRes.status).toBe(422);
    expect(problemDetailsSchema.parse(missingRationaleRes.body).code).toBe('VALIDATION_ERROR');

    const rejectRes = await decideApproval(app, approver.cookie, workspaceId, workItem.id, {
      decision: 'rejected',
      rationale: 'Out of Q4 budget scope',
      version: 2,
    });
    expect(rejectRes.status).toBe(200);
    const data = approvalActionSuccessEnvelopeSchema.parse(rejectRes.body).data;
    expect(data.workItem.status).toBe('rejected');
    expect(data.workItem.version).toBe(3);
    expect(data.approval.status).toBe('rejected');
    expect(data.approval.rationale).toBe('Out of Q4 budget scope');
    expect(data.auditEntry.action).toBe('approval.decided');

    const outboxRows = await dbClient.db
      .selectFrom('outbox_events')
      .select(['idempotency_key', 'payload'])
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'approval.decided')
      .execute();
    expect(outboxRows).toHaveLength(1);
    expect(outboxRows[0]?.idempotency_key).toBe(
      `approval.decided:${data.approval.id}:${requester.userId}`,
    );
    expect(outboxRows[0]?.payload['decision']).toBe('rejected');
    expect(outboxRows[0]?.payload['rationale']).toBe('Out of Q4 budget scope');
  });

  it('forbids self-approval even when requester is Owner or Admin', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `ap-self-o-${suffix}@example.com`, 'AP Self Owner');
    const admin = await registerUser(app, `ap-self-a-${suffix}@example.com`, 'AP Self Admin');
    const workspaceId = await createWorkspace(app, owner.cookie, `ap-self-${suffix}`, 'AP Self WS');
    await addMember(workspaceId, admin.userId, 'admin');

    const ownerItem = await createWorkItem(app, owner.cookie, workspaceId, 'Owner self request');
    expect(
      (await submitApproval(app, owner.cookie, workspaceId, ownerItem.id, { version: 1 })).status,
    ).toBe(200);

    const ownerSelfRes = await decideApproval(app, owner.cookie, workspaceId, ownerItem.id, {
      decision: 'approved',
      version: 2,
    });
    expect(ownerSelfRes.status).toBe(403);
    expect(problemDetailsSchema.parse(ownerSelfRes.body).code).toBe('SELF_APPROVAL_FORBIDDEN');

    const adminItem = await createWorkItem(app, admin.cookie, workspaceId, 'Admin self request');
    expect(
      (await submitApproval(app, admin.cookie, workspaceId, adminItem.id, { version: 1 })).status,
    ).toBe(200);

    const adminSelfRes = await decideApproval(app, admin.cookie, workspaceId, adminItem.id, {
      decision: 'approved',
      version: 2,
    });
    expect(adminSelfRes.status).toBe(403);
    expect(problemDetailsSchema.parse(adminSelfRes.body).code).toBe('SELF_APPROVAL_FORBIDDEN');

    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${ownerItem.id}`)
      .set('Cookie', owner.cookie);
    const detail = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect(detail.workItem.status).toBe('in_review');
    expect(detail.workItem.version).toBe(2);

    const decidedAudits = await dbClient.db
      .selectFrom('audit_entries')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('action', '=', 'approval.decided')
      .execute();
    expect(decidedAudits).toHaveLength(0);

    const decidedOutbox = await dbClient.db
      .selectFrom('outbox_events')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'approval.decided')
      .execute();
    expect(decidedOutbox).toHaveLength(0);
  });

  it('enforces role/approver authorization, workspace isolation, status, and version checks', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `ap-auth-o-${suffix}@example.com`, 'AP Auth Owner');
    const admin = await registerUser(app, `ap-auth-a-${suffix}@example.com`, 'AP Auth Admin');
    const member1 = await registerUser(app, `ap-auth-m1-${suffix}@example.com`, 'AP Auth Member 1');
    const member2 = await registerUser(app, `ap-auth-m2-${suffix}@example.com`, 'AP Auth Member 2');
    const otherOwner = await registerUser(
      app,
      `ap-auth-x-${suffix}@example.com`,
      'AP Auth Other Owner',
    );
    const wsA = await createWorkspace(app, owner.cookie, `ap-auth-a-${suffix}`, 'AP Auth WS A');
    const wsB = await createWorkspace(
      app,
      otherOwner.cookie,
      `ap-auth-b-${suffix}`,
      'AP Auth WS B',
    );
    await addMember(wsA, admin.userId, 'admin');
    await addMember(wsA, member1.userId, 'member');
    await addMember(wsA, member2.userId, 'member');

    // Unsubmitted open item -> 422 INVALID_STATUS_TRANSITION
    const openItem = await createWorkItem(app, owner.cookie, wsA, 'Open item');
    const openDecideRes = await decideApproval(app, admin.cookie, wsA, openItem.id, {
      decision: 'approved',
      version: 1,
    });
    expect(openDecideRes.status).toBe(422);
    expect(problemDetailsSchema.parse(openDecideRes.body).code).toBe('INVALID_STATUS_TRANSITION');

    // Unassigned pending approval: Member -> 403 INSUFFICIENT_ROLE
    const unassignedItem = await createWorkItem(app, owner.cookie, wsA, 'Unassigned item');
    expect(
      (await submitApproval(app, owner.cookie, wsA, unassignedItem.id, { version: 1 })).status,
    ).toBe(200);
    const memberOnUnassignedRes = await decideApproval(
      app,
      member1.cookie,
      wsA,
      unassignedItem.id,
      { decision: 'approved', version: 2 },
    );
    expect(memberOnUnassignedRes.status).toBe(403);
    expect(problemDetailsSchema.parse(memberOnUnassignedRes.body).code).toBe('INSUFFICIENT_ROLE');

    // Assigned to member1: member2 -> 403 INSUFFICIENT_ROLE, stale version -> 409 VERSION_CONFLICT, Admin can override
    const assignedItem = await createWorkItem(app, owner.cookie, wsA, 'Assigned item');
    expect(
      (
        await submitApproval(app, owner.cookie, wsA, assignedItem.id, {
          approverId: member1.userId,
          version: 1,
        })
      ).status,
    ).toBe(200);

    const otherMemberRes = await decideApproval(app, member2.cookie, wsA, assignedItem.id, {
      decision: 'approved',
      version: 2,
    });
    expect(otherMemberRes.status).toBe(403);
    expect(problemDetailsSchema.parse(otherMemberRes.body).code).toBe('INSUFFICIENT_ROLE');

    const staleVersionRes = await decideApproval(app, admin.cookie, wsA, assignedItem.id, {
      decision: 'approved',
      version: 99,
    });
    expect(staleVersionRes.status).toBe(409);
    expect(problemDetailsSchema.parse(staleVersionRes.body).code).toBe('VERSION_CONFLICT');

    const adminOverrideRes = await decideApproval(app, admin.cookie, wsA, assignedItem.id, {
      decision: 'approved',
      version: 2,
    });
    expect(adminOverrideRes.status).toBe(200);

    // Cross-workspace workItemId -> 404 RESOURCE_NOT_FOUND
    const itemB = await createWorkItem(app, otherOwner.cookie, wsB, 'WS B item');
    const crossRes = await decideApproval(app, admin.cookie, wsA, itemB.id, {
      decision: 'approved',
      version: 1,
    });
    expect(crossRes.status).toBe(404);
    expect(problemDetailsSchema.parse(crossRes.body).code).toBe('RESOURCE_NOT_FOUND');
  });

  it('resolves concurrent approval decisions atomically with strictly one 200 and one 409', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const requester = await registerUser(
      app,
      `ap-race-r-${suffix}@example.com`,
      'AP Race Requester',
    );
    const admin1 = await registerUser(app, `ap-race-a1-${suffix}@example.com`, 'AP Race Admin 1');
    const admin2 = await registerUser(app, `ap-race-a2-${suffix}@example.com`, 'AP Race Admin 2');
    const workspaceId = await createWorkspace(
      app,
      requester.cookie,
      `ap-race-${suffix}`,
      'AP Race WS',
    );
    await addMember(workspaceId, admin1.userId, 'admin');
    await addMember(workspaceId, admin2.userId, 'admin');

    const workItem = await createWorkItem(
      app,
      requester.cookie,
      workspaceId,
      'Concurrent approval',
    );
    expect(
      (await submitApproval(app, requester.cookie, workspaceId, workItem.id, { version: 1 }))
        .status,
    ).toBe(200);

    const [res1, res2] = await Promise.all([
      decideApproval(app, admin1.cookie, workspaceId, workItem.id, {
        decision: 'approved',
        version: 2,
      }),
      decideApproval(app, admin2.cookie, workspaceId, workItem.id, {
        decision: 'rejected',
        rationale: 'Competing decision',
        version: 2,
      }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const conflictRes = res1.status === 409 ? res1 : res2;
    expect(problemDetailsSchema.parse(conflictRes.body).code).toBe('APPROVAL_ALREADY_DECIDED');

    const detailRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/work-items/${workItem.id}`)
      .set('Cookie', requester.cookie);
    const detail = workItemDetailSuccessEnvelopeSchema.parse(detailRes.body).data;
    expect(detail.workItem.version).toBe(3);

    const decidedAudits = await dbClient.db
      .selectFrom('audit_entries')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('action', '=', 'approval.decided')
      .execute();
    expect(decidedAudits).toHaveLength(1);

    const decidedOutbox = await dbClient.db
      .selectFrom('outbox_events')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('event_type', '=', 'approval.decided')
      .execute();
    expect(decidedOutbox).toHaveLength(1);

    // Subsequent sequential replay also returns 409 APPROVAL_ALREADY_DECIDED
    const replayRes = await decideApproval(app, admin1.cookie, workspaceId, workItem.id, {
      decision: 'approved',
      version: 3,
    });
    expect(replayRes.status).toBe(409);
    expect(problemDetailsSchema.parse(replayRes.body).code).toBe('APPROVAL_ALREADY_DECIDED');
  });
});
