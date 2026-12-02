import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  approvalActionSuccessEnvelopeSchema,
  authSuccessEnvelopeSchema,
  createWorkItemSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listWorkspaceMembersSuccessEnvelopeSchema,
  problemDetailsSchema,
  updateMemberRoleSuccessEnvelopeSchema,
  type WorkspaceRole,
} from '@orbitdesk/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createLogger } from '../../lib/logger.js';
import { createSessionAuthMiddleware } from '../../middleware/session-auth.js';
import { createWorkspaceGuardMiddleware } from '../../middleware/workspace-guard.js';
import { createApprovalsService } from '../work-items/approvals.service.js';
import { createWorkItemsRouter } from '../work-items/work-items.routes.js';
import { createWorkItemsService } from '../work-items/work-items.service.js';
import { createAuthRouter } from './auth.routes.js';
import { createAuthService } from './auth.service.js';
import { createMembershipRouter } from './membership.routes.js';
import { createMembershipService } from './membership.service.js';
import { createWorkspaceRouter } from './workspace.routes.js';
import { createWorkspaceService } from './workspace.service.js';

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

describe('membership listing, role updates, removal, and Last-Owner Guard integration', () => {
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
    const membershipService = createMembershipService({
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
              scopedRouter.use('/members', createMembershipRouter({ membershipService }));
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
  ): Promise<{ userId: string; cookie: string; email: string }> {
    const res = await request(app).post('/api/auth/register').set('Origin', ALLOWED_ORIGIN).send({
      email,
      password: 'Correct-Horse-Battery-2026!',
      displayName,
    });

    expect(res.status).toBe(201);
    const cookie = extractSessionCookie(res.headers['set-cookie'], COOKIE_NAME);
    const userId = (res.body as { data: { user: { id: string } } }).data.user.id;
    return { userId, cookie, email: email.toLowerCase() };
  }

  async function createWorkspace(
    app: ReturnType<typeof buildTestApp>,
    cookie: string,
    slug: string,
    name: string,
  ): Promise<string> {
    const res = await request(app)
      .post('/api/workspaces')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookie)
      .send({ name, slug });
    expect(res.status).toBe(201);
    return createWorkspaceSuccessEnvelopeSchema.parse(res.body).data.workspace.id;
  }

  async function addMembership(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole,
  ): Promise<void> {
    await dbClient.db
      .insertInto('memberships')
      .values({
        workspace_id: workspaceId,
        user_id: userId,
        role,
      })
      .execute();
  }

  async function cleanupTestData(): Promise<void> {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-mem-%'");
    await dbClient.pool.query("DELETE FROM users WHERE lower(email) LIKE 'test-mem-%@example.com'");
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

  it('lists members strictly scoped to the workspace for Owner, Admin, and Member; denies non-members', async () => {
    const app = buildTestApp();
    const owner = await registerUser(app, 'test-mem-list-owner@example.com', 'List Owner');
    const admin = await registerUser(app, 'test-mem-list-admin@example.com', 'List Admin');
    const member = await registerUser(app, 'test-mem-list-member@example.com', 'List Member');
    const outsider = await registerUser(app, 'test-mem-list-outsider@example.com', 'List Outsider');

    const wsAId = await createWorkspace(app, owner.cookie, 'test-mem-list-a', 'List WS A');
    const wsBId = await createWorkspace(app, outsider.cookie, 'test-mem-list-b', 'List WS B');

    await addMembership(wsAId, admin.userId, 'admin');
    await addMembership(wsAId, member.userId, 'member');

    for (const actor of [owner, admin, member]) {
      const res = await request(app)
        .get(`/api/workspaces/${wsAId}/members`)
        .set('Cookie', actor.cookie);
      expect(res.status).toBe(200);
      const parsed = listWorkspaceMembersSuccessEnvelopeSchema.parse(res.body);
      expect(parsed.data.members.map((m) => ({ userId: m.userId, role: m.role }))).toEqual([
        { userId: owner.userId, role: 'owner' },
        { userId: admin.userId, role: 'admin' },
        { userId: member.userId, role: 'member' },
      ]);
      expect(parsed.data.members.some((m) => m.userId === outsider.userId)).toBe(false);
    }

    const crossRes = await request(app)
      .get(`/api/workspaces/${wsBId}/members`)
      .set('Cookie', owner.cookie);
    expect(crossRes.status).toBe(403);
    expect(problemDetailsSchema.parse(crossRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');
  });

  it('enforces role update hierarchy, validation, 404, and transactional audit entries', async () => {
    const app = buildTestApp();
    const owner = await registerUser(app, 'test-mem-role-owner@example.com', 'Role Owner');
    const admin = await registerUser(app, 'test-mem-role-admin@example.com', 'Role Admin');
    const member = await registerUser(app, 'test-mem-role-member@example.com', 'Role Member');
    const member2 = await registerUser(app, 'test-mem-role-member2@example.com', 'Role Member 2');

    const wsId = await createWorkspace(app, owner.cookie, 'test-mem-role-ws', 'Role WS');
    await addMembership(wsId, admin.userId, 'admin');
    await addMembership(wsId, member.userId, 'member');
    await addMembership(wsId, member2.userId, 'member');

    // Member receives 403 INSUFFICIENT_ROLE on PATCH
    const memberPatchRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${member2.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', member.cookie)
      .send({ role: 'admin' });
    expect(memberPatchRes.status).toBe(403);
    expect(problemDetailsSchema.parse(memberPatchRes.body).code).toBe('INSUFFICIENT_ROLE');

    // Admin can promote Member -> Admin and demote Admin -> Member
    const adminPromoteRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${member2.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ role: 'admin' });
    expect(adminPromoteRes.status).toBe(200);
    expect(updateMemberRoleSuccessEnvelopeSchema.parse(adminPromoteRes.body).data.member.role).toBe(
      'admin',
    );

    const adminDemoteRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${member2.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ role: 'member' });
    expect(adminDemoteRes.status).toBe(200);
    expect(updateMemberRoleSuccessEnvelopeSchema.parse(adminDemoteRes.body).data.member.role).toBe(
      'member',
    );

    // Admin cannot promote to Owner or demote Owner
    const adminGrantOwnerRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${member.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ role: 'owner' });
    expect(adminGrantOwnerRes.status).toBe(403);
    expect(problemDetailsSchema.parse(adminGrantOwnerRes.body).code).toBe('INSUFFICIENT_ROLE');

    const adminDemoteOwnerRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${owner.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ role: 'admin' });
    expect(adminDemoteOwnerRes.status).toBe(403);
    expect(problemDetailsSchema.parse(adminDemoteOwnerRes.body).code).toBe('INSUFFICIENT_ROLE');

    // Owner promotes Member -> Admin -> Owner and records audit_entries
    const ownerPromoteAdminRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${member.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ role: 'admin' });
    expect(ownerPromoteAdminRes.status).toBe(200);
    expect(
      updateMemberRoleSuccessEnvelopeSchema.parse(ownerPromoteAdminRes.body).data.member.role,
    ).toBe('admin');

    const ownerPromoteOwnerRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${member.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ role: 'owner' });
    expect(ownerPromoteOwnerRes.status).toBe(200);
    expect(
      updateMemberRoleSuccessEnvelopeSchema.parse(ownerPromoteOwnerRes.body).data.member.role,
    ).toBe('owner');

    const roleAudits = await dbClient.db
      .selectFrom('audit_entries')
      .selectAll()
      .where('workspace_id', '=', wsId)
      .where('action', '=', 'membership.role_updated')
      .orderBy('created_at', 'asc')
      .execute();
    expect(roleAudits).toHaveLength(4);
    expect(roleAudits[2]?.metadata).toEqual({
      targetUserId: member.userId,
      previousRole: 'member',
      newRole: 'admin',
    });
    expect(roleAudits[3]?.metadata).toEqual({
      targetUserId: member.userId,
      previousRole: 'admin',
      newRole: 'owner',
    });

    // Non-existent target UUID -> 404 RESOURCE_NOT_FOUND
    const notFoundRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${randomUUID()}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ role: 'admin' });
    expect(notFoundRes.status).toBe(404);
    expect(problemDetailsSchema.parse(notFoundRes.body).code).toBe('RESOURCE_NOT_FOUND');

    // Malformed :userId -> 422 VALIDATION_ERROR
    const invalidIdRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/not-a-uuid`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ role: 'admin' });
    expect(invalidIdRes.status).toBe(422);
    expect(problemDetailsSchema.parse(invalidIdRes.body).code).toBe('VALIDATION_ERROR');
  });

  it('enforces Last-Owner Guard (409 LAST_OWNER_PROTECTED) sequentially and under concurrent race', async () => {
    const app = buildTestApp();
    const owner1 = await registerUser(app, 'test-mem-last-owner1@example.com', 'Last Owner 1');
    const owner2 = await registerUser(app, 'test-mem-last-owner2@example.com', 'Last Owner 2');

    const wsId = await createWorkspace(app, owner1.cookie, 'test-mem-last-owner', 'Last Owner WS');

    // Sole owner downgrade -> 409 LAST_OWNER_PROTECTED
    const downgradeRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${owner1.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner1.cookie)
      .send({ role: 'admin' });
    expect(downgradeRes.status).toBe(409);
    expect(downgradeRes.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(downgradeRes.body).code).toBe('LAST_OWNER_PROTECTED');

    // Sole owner self-delete -> 409 LAST_OWNER_PROTECTED
    const selfDeleteRes = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${owner1.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner1.cookie);
    expect(selfDeleteRes.status).toBe(409);
    expect(selfDeleteRes.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(selfDeleteRes.body).code).toBe('LAST_OWNER_PROTECTED');

    // Verify owner1 is still owner and zero membership mutation audit entries were written
    const soleOwnerRow = await dbClient.db
      .selectFrom('memberships')
      .select('role')
      .where('workspace_id', '=', wsId)
      .where('user_id', '=', owner1.userId)
      .executeTakeFirstOrThrow();
    expect(soleOwnerRow.role).toBe('owner');

    const failedAudits = await dbClient.db
      .selectFrom('audit_entries')
      .select('id')
      .where('workspace_id', '=', wsId)
      .where('entity_type', '=', 'membership')
      .execute();
    expect(failedAudits).toHaveLength(0);

    // Concurrent race: 2 owners simultaneously attempt to delete themselves
    await addMembership(wsId, owner2.userId, 'owner');

    const [raceRes1, raceRes2] = await Promise.all([
      request(app)
        .delete(`/api/workspaces/${wsId}/members/${owner1.userId}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', owner1.cookie),
      request(app)
        .delete(`/api/workspaces/${wsId}/members/${owner2.userId}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', owner2.cookie),
    ]);

    const statuses = [raceRes1.status, raceRes2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([204, 409]);

    const failedRaceRes = raceRes1.status === 409 ? raceRes1 : raceRes2;
    expect(problemDetailsSchema.parse(failedRaceRes.body).code).toBe('LAST_OWNER_PROTECTED');

    const remainingOwners = await dbClient.db
      .selectFrom('memberships')
      .select(['user_id', 'role'])
      .where('workspace_id', '=', wsId)
      .where('role', '=', 'owner')
      .execute();
    expect(remainingOwners).toHaveLength(1);
  });

  it('applies role downgrade and member removal immediately without session logout', async () => {
    const app = buildTestApp();
    const owner = await registerUser(app, 'test-mem-live-owner@example.com', 'Live Owner');
    const admin = await registerUser(app, 'test-mem-live-admin@example.com', 'Live Admin');
    const member = await registerUser(app, 'test-mem-live-member@example.com', 'Live Member');

    const wsId = await createWorkspace(app, owner.cookie, 'test-mem-live-ws', 'Live WS');
    await addMembership(wsId, admin.userId, 'admin');
    await addMembership(wsId, member.userId, 'member');

    // Owner downgrades Admin -> Member
    const downgradeRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${admin.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie)
      .send({ role: 'member' });
    expect(downgradeRes.status).toBe(200);

    // Immediately subsequent PATCH by downgraded user using SAME cookie fails with 403 INSUFFICIENT_ROLE
    const blockedPatchRes = await request(app)
      .patch(`/api/workspaces/${wsId}/members/${member.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ role: 'admin' });
    expect(blockedPatchRes.status).toBe(403);
    expect(problemDetailsSchema.parse(blockedPatchRes.body).code).toBe('INSUFFICIENT_ROLE');

    // Owner removes member
    const deleteRes = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${member.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie);
    expect(deleteRes.status).toBe(204);

    // Audit entry recorded
    const removalAudits = await dbClient.db
      .selectFrom('audit_entries')
      .selectAll()
      .where('workspace_id', '=', wsId)
      .where('action', '=', 'membership.removed')
      .execute();
    expect(removalAudits).toHaveLength(1);
    expect(removalAudits[0]?.metadata).toEqual({
      targetUserId: member.userId,
      previousRole: 'member',
      selfLeave: false,
    });

    // Removed member immediately gets 403 WORKSPACE_ACCESS_DENIED using SAME cookie
    const deniedMembersRes = await request(app)
      .get(`/api/workspaces/${wsId}/members`)
      .set('Cookie', member.cookie);
    expect(deniedMembersRes.status).toBe(403);
    expect(problemDetailsSchema.parse(deniedMembersRes.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    // GET /api/auth/me no longer lists the workspace
    const meRes = await request(app).get('/api/auth/me').set('Cookie', member.cookie);
    expect(meRes.status).toBe(200);
    expect(authSuccessEnvelopeSchema.parse(meRes.body).data.workspaces).toEqual([]);
  });

  it('enforces member removal permissions and allows self-leave for Admin and Member', async () => {
    const app = buildTestApp();
    const owner = await registerUser(app, 'test-mem-del-owner@example.com', 'Del Owner');
    const admin1 = await registerUser(app, 'test-mem-del-admin1@example.com', 'Del Admin 1');
    const admin2 = await registerUser(app, 'test-mem-del-admin2@example.com', 'Del Admin 2');
    const member1 = await registerUser(app, 'test-mem-del-member1@example.com', 'Del Member 1');
    const member2 = await registerUser(app, 'test-mem-del-member2@example.com', 'Del Member 2');

    const wsId = await createWorkspace(app, owner.cookie, 'test-mem-del-ws', 'Del WS');
    await addMembership(wsId, admin1.userId, 'admin');
    await addMembership(wsId, admin2.userId, 'admin');
    await addMembership(wsId, member1.userId, 'member');
    await addMembership(wsId, member2.userId, 'member');

    // Member cannot remove another member
    const memberDelOther = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${member2.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', member1.cookie);
    expect(memberDelOther.status).toBe(403);
    expect(problemDetailsSchema.parse(memberDelOther.body).code).toBe('INSUFFICIENT_ROLE');

    // Admin cannot remove Owner or another Admin
    const adminDelOwner = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${owner.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin1.cookie);
    expect(adminDelOwner.status).toBe(403);
    expect(problemDetailsSchema.parse(adminDelOwner.body).code).toBe('INSUFFICIENT_ROLE');

    const adminDelAdmin = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${admin2.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin1.cookie);
    expect(adminDelAdmin.status).toBe(403);
    expect(problemDetailsSchema.parse(adminDelAdmin.body).code).toBe('INSUFFICIENT_ROLE');

    // Admin can remove a Member
    const adminDelMember = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${member2.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin1.cookie);
    expect(adminDelMember.status).toBe(204);

    // Admin can self-leave
    const adminSelfLeave = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${admin1.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin1.cookie);
    expect(adminSelfLeave.status).toBe(204);

    // Member can self-leave and writes selfLeave: true audit entry
    const memberSelfLeave = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${member1.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', member1.cookie);
    expect(memberSelfLeave.status).toBe(204);

    const selfLeaveAudits = await dbClient.db
      .selectFrom('audit_entries')
      .selectAll()
      .where('workspace_id', '=', wsId)
      .where('action', '=', 'membership.removed')
      .where('actor_user_id', '=', member1.userId)
      .execute();
    expect(selfLeaveAudits).toHaveLength(1);
    expect(selfLeaveAudits[0]?.metadata).toEqual({
      targetUserId: member1.userId,
      previousRole: 'member',
      selfLeave: true,
    });
  });

  it('atomically unassigns pending approver_id on Owner/Admin -> Member downgrade without affecting decided or other-workspace approvals', async () => {
    const app = buildTestApp();
    const owner1 = await registerUser(app, 'test-mem-ap-o1@example.com', 'AP Downgrade Owner 1');
    const owner2 = await registerUser(app, 'test-mem-ap-o2@example.com', 'AP Downgrade Owner 2');
    const admin = await registerUser(app, 'test-mem-ap-adm@example.com', 'AP Downgrade Admin');
    const requester = await registerUser(app, 'test-mem-ap-req@example.com', 'AP Downgrade Req');

    const wsA = await createWorkspace(app, owner1.cookie, 'test-mem-ap-a', 'AP Downgrade WS A');
    const wsB = await createWorkspace(app, owner1.cookie, 'test-mem-ap-b', 'AP Downgrade WS B');
    await addMembership(wsA, owner2.userId, 'owner');
    await addMembership(wsA, admin.userId, 'admin');
    await addMembership(wsA, requester.userId, 'member');
    await addMembership(wsB, admin.userId, 'admin');
    await addMembership(wsB, requester.userId, 'member');

    async function createAndSubmit(workspaceId: string, title: string, approverId: string) {
      const createRes = await request(app)
        .post(`/api/workspaces/${workspaceId}/work-items`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', requester.cookie)
        .send({ kind: 'request', title });
      expect(createRes.status).toBe(201);
      const workItem = createWorkItemSuccessEnvelopeSchema.parse(createRes.body).data.workItem;

      const submitRes = await request(app)
        .post(`/api/workspaces/${workspaceId}/work-items/${workItem.id}/submit-approval`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', requester.cookie)
        .send({ approverId, version: 1 });
      expect(submitRes.status).toBe(200);
      return approvalActionSuccessEnvelopeSchema.parse(submitRes.body).data;
    }

    const pendingForAdminA = await createAndSubmit(wsA, 'WS A pending for admin', admin.userId);
    const pendingForOwner2A = await createAndSubmit(wsA, 'WS A pending for owner2', owner2.userId);
    const decidedForAdminA = await createAndSubmit(wsA, 'WS A decided by admin', admin.userId);
    const pendingForAdminB = await createAndSubmit(wsB, 'WS B pending for admin', admin.userId);

    // Decide one approval in wsA before downgrade
    const decideRes = await request(app)
      .post(`/api/workspaces/${wsA}/work-items/${decidedForAdminA.workItem.id}/approval/decide`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ decision: 'approved', version: 2 });
    expect(decideRes.status).toBe(200);

    // Downgrading Owner2 -> Admin preserves approver_id
    const ownerToAdminRes = await request(app)
      .patch(`/api/workspaces/${wsA}/members/${owner2.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner1.cookie)
      .send({ role: 'admin' });
    expect(ownerToAdminRes.status).toBe(200);

    const owner2AfterAdmin = await dbClient.db
      .selectFrom('approvals')
      .select('approver_id')
      .where('id', '=', pendingForOwner2A.approval.id)
      .executeTakeFirstOrThrow();
    expect(owner2AfterAdmin.approver_id).toBe(owner2.userId);

    // Downgrading Admin -> Member and Owner2 (now Admin) -> Member unassigns pending approvals in wsA
    expect(
      (
        await request(app)
          .patch(`/api/workspaces/${wsA}/members/${admin.userId}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', owner1.cookie)
          .send({ role: 'member' })
      ).status,
    ).toBe(200);

    expect(
      (
        await request(app)
          .patch(`/api/workspaces/${wsA}/members/${owner2.userId}`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', owner1.cookie)
          .send({ role: 'member' })
      ).status,
    ).toBe(200);

    const [adminPendingRow, owner2PendingRow, adminDecidedRow, wsBPendingRow] = await Promise.all([
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', pendingForAdminA.approval.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', pendingForOwner2A.approval.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', decidedForAdminA.approval.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', pendingForAdminB.approval.id)
        .executeTakeFirstOrThrow(),
    ]);

    expect(adminPendingRow.approver_id).toBeNull();
    expect(owner2PendingRow.approver_id).toBeNull();
    expect(adminDecidedRow.approver_id).toBe(admin.userId);
    expect(wsBPendingRow.approver_id).toBe(admin.userId);

    // Downgraded Member can no longer decide the unassigned pending approval
    const blockedDecideRes = await request(app)
      .post(`/api/workspaces/${wsA}/work-items/${pendingForAdminA.workItem.id}/approval/decide`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({ decision: 'approved', version: 2 });
    expect(blockedDecideRes.status).toBe(403);
    expect(problemDetailsSchema.parse(blockedDecideRes.body).code).toBe('INSUFFICIENT_ROLE');
  });

  it('atomically clears pending approver_id and work_items.assignee_id on member removal and self-leave', async () => {
    const app = buildTestApp();
    const owner = await registerUser(app, 'test-mem-rm-o@example.com', 'RM Cleanup Owner');
    const admin = await registerUser(app, 'test-mem-rm-a@example.com', 'RM Cleanup Admin');
    const member = await registerUser(app, 'test-mem-rm-m@example.com', 'RM Cleanup Member');

    const wsA = await createWorkspace(app, owner.cookie, 'test-mem-rm-a', 'RM Cleanup WS A');
    const wsB = await createWorkspace(app, owner.cookie, 'test-mem-rm-b', 'RM Cleanup WS B');
    await addMembership(wsA, admin.userId, 'admin');
    await addMembership(wsA, member.userId, 'member');
    await addMembership(wsB, member.userId, 'member');

    async function createAssignedItem(workspaceId: string, title: string, assigneeId: string) {
      const res = await request(app)
        .post(`/api/workspaces/${workspaceId}/work-items`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', owner.cookie)
        .send({ kind: 'request', title, assigneeId });
      expect(res.status).toBe(201);
      return createWorkItemSuccessEnvelopeSchema.parse(res.body).data.workItem;
    }

    const memberPendingItemA = await createAssignedItem(wsA, 'Member pending A', member.userId);
    const memberDecidedItemA = await createAssignedItem(wsA, 'Member decided A', member.userId);
    const memberPendingItemB = await createAssignedItem(wsB, 'Member pending B', member.userId);
    const adminPendingItemA = await createAssignedItem(wsA, 'Admin pending A', admin.userId);

    const submitMemberPendingA = approvalActionSuccessEnvelopeSchema.parse(
      (
        await request(app)
          .post(`/api/workspaces/${wsA}/work-items/${memberPendingItemA.id}/submit-approval`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', owner.cookie)
          .send({ approverId: member.userId, version: 1 })
      ).body,
    ).data;

    const submitMemberDecidedA = approvalActionSuccessEnvelopeSchema.parse(
      (
        await request(app)
          .post(`/api/workspaces/${wsA}/work-items/${memberDecidedItemA.id}/submit-approval`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', owner.cookie)
          .send({ approverId: member.userId, version: 1 })
      ).body,
    ).data;

    expect(
      (
        await request(app)
          .post(`/api/workspaces/${wsA}/work-items/${memberDecidedItemA.id}/approval/decide`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', member.cookie)
          .send({ decision: 'approved', version: 2 })
      ).status,
    ).toBe(200);

    const submitMemberPendingB = approvalActionSuccessEnvelopeSchema.parse(
      (
        await request(app)
          .post(`/api/workspaces/${wsB}/work-items/${memberPendingItemB.id}/submit-approval`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', owner.cookie)
          .send({ approverId: member.userId, version: 1 })
      ).body,
    ).data;

    const submitAdminPendingA = approvalActionSuccessEnvelopeSchema.parse(
      (
        await request(app)
          .post(`/api/workspaces/${wsA}/work-items/${adminPendingItemA.id}/submit-approval`)
          .set('Origin', ALLOWED_ORIGIN)
          .set('Cookie', owner.cookie)
          .send({ approverId: admin.userId, version: 1 })
      ).body,
    ).data;

    // Owner removes member from wsA -> 204
    const removeMemberRes = await request(app)
      .delete(`/api/workspaces/${wsA}/members/${member.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie);
    expect(removeMemberRes.status).toBe(204);

    // Admin self-leaves wsA -> 204
    const adminSelfLeaveRes = await request(app)
      .delete(`/api/workspaces/${wsA}/members/${admin.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie);
    expect(adminSelfLeaveRes.status).toBe(204);

    const [
      memberPendingApprovalA,
      memberDecidedApprovalA,
      memberPendingApprovalB,
      adminPendingApprovalA,
      memberWorkItemA,
      memberWorkItemB,
      adminWorkItemA,
    ] = await Promise.all([
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', submitMemberPendingA.approval.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', submitMemberDecidedA.approval.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', submitMemberPendingB.approval.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('approvals')
        .select('approver_id')
        .where('id', '=', submitAdminPendingA.approval.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('work_items')
        .select('assignee_id')
        .where('id', '=', memberPendingItemA.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('work_items')
        .select('assignee_id')
        .where('id', '=', memberPendingItemB.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('work_items')
        .select('assignee_id')
        .where('id', '=', adminPendingItemA.id)
        .executeTakeFirstOrThrow(),
    ]);

    expect(memberPendingApprovalA.approver_id).toBeNull();
    expect(adminPendingApprovalA.approver_id).toBeNull();
    expect(memberDecidedApprovalA.approver_id).toBe(member.userId);
    expect(memberPendingApprovalB.approver_id).toBe(member.userId);

    expect(memberWorkItemA.assignee_id).toBeNull();
    expect(adminWorkItemA.assignee_id).toBeNull();
    expect(memberWorkItemB.assignee_id).toBe(member.userId);
  });

  it('allows removing or self-leaving members who authored Work Items while preserving requester_id history', async () => {
    const app = buildTestApp();
    const owner = await registerUser(app, 'test-mem-req-owner@example.com', 'Req Owner');
    const admin = await registerUser(app, 'test-mem-req-admin@example.com', 'Req Admin');
    const member = await registerUser(app, 'test-mem-req-member@example.com', 'Req Member');

    const wsId = await createWorkspace(app, owner.cookie, 'test-mem-req-ws', 'Req WS');
    await addMembership(wsId, admin.userId, 'admin');
    await addMembership(wsId, member.userId, 'member');

    // Member creates a work item (and is assigned to it)
    const memberItemRes = await request(app)
      .post(`/api/workspaces/${wsId}/work-items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', member.cookie)
      .send({
        kind: 'request',
        title: 'Member authored request',
        description: 'Created by a member who will be removed',
        assigneeId: member.userId,
      });
    expect(memberItemRes.status).toBe(201);
    const memberItem = createWorkItemSuccessEnvelopeSchema.parse(memberItemRes.body).data.workItem;

    // Admin creates a work item
    const adminItemRes = await request(app)
      .post(`/api/workspaces/${wsId}/work-items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .send({
        kind: 'task',
        title: 'Admin authored task',
        description: 'Created by an admin who will self-leave',
      });
    expect(adminItemRes.status).toBe(201);
    const adminItem = createWorkItemSuccessEnvelopeSchema.parse(adminItemRes.body).data.workItem;

    // Owner removes member who authored a Work Item -> 204
    const removeMemberRes = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${member.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', owner.cookie);
    expect(removeMemberRes.status).toBe(204);

    // Admin who authored a Work Item self-leaves -> 204
    const adminSelfLeaveRes = await request(app)
      .delete(`/api/workspaces/${wsId}/members/${admin.userId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie);
    expect(adminSelfLeaveRes.status).toBe(204);

    // Both work items survive with original requester_id intact and removed assignee cleared
    const [memberItemRow, adminItemRow] = await Promise.all([
      dbClient.db
        .selectFrom('work_items')
        .select(['requester_id', 'assignee_id'])
        .where('workspace_id', '=', wsId)
        .where('id', '=', memberItem.id)
        .executeTakeFirstOrThrow(),
      dbClient.db
        .selectFrom('work_items')
        .select(['requester_id', 'assignee_id'])
        .where('workspace_id', '=', wsId)
        .where('id', '=', adminItem.id)
        .executeTakeFirstOrThrow(),
    ]);

    expect(memberItemRow.requester_id).toBe(member.userId);
    expect(memberItemRow.assignee_id).toBeNull();
    expect(adminItemRow.requester_id).toBe(admin.userId);
    expect(adminItemRow.assignee_id).toBeNull();

    // Both removed users immediately lose workspace access
    const memberDenied = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .set('Cookie', member.cookie);
    expect(memberDenied.status).toBe(403);
    expect(problemDetailsSchema.parse(memberDenied.body).code).toBe('WORKSPACE_ACCESS_DENIED');

    const adminDenied = await request(app)
      .get(`/api/workspaces/${wsId}/work-items`)
      .set('Cookie', admin.cookie);
    expect(adminDenied.status).toBe(403);
    expect(problemDetailsSchema.parse(adminDenied.body).code).toBe('WORKSPACE_ACCESS_DENIED');
  });
});
