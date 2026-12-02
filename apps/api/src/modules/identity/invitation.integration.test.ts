import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  acceptInvitationSuccessEnvelopeSchema,
  authSuccessEnvelopeSchema,
  createInvitationSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listWorkspaceInvitationsSuccessEnvelopeSchema,
  listWorkspaceMembersSuccessEnvelopeSchema,
  problemDetailsSchema,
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
import { createAuthRouter } from './auth.routes.js';
import { createAuthService } from './auth.service.js';
import {
  createInvitationAcceptRouter,
  createWorkspaceInvitationRouter,
} from './invitation.routes.js';
import { createInvitationService, hashInvitationToken } from './invitation.service.js';
import { createMembershipRouter } from './membership.routes.js';
import { createMembershipService } from './membership.service.js';
import { createWorkspaceRouter } from './workspace.routes.js';
import { createWorkspaceService } from './workspace.service.js';
import { createStubEmailAdapter } from '../notifications/email-adapter.js';
import { createNotificationWorker } from '../notifications/notification-worker.js';
import {
  enqueueInvitationCreatedEvent,
  invitationCreatedPayloadSchema,
} from '../notifications/outbox.repo.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const REDIS_URL = process.env['REDIS_URL'] ?? 'redis://127.0.0.1:6379';
const COOKIE_NAME = 'orbitdesk_session';
const SESSION_TTL_HOURS = 168;
const ALLOWED_ORIGIN = 'http://localhost:3000';
const TEST_TOKEN_SECRET = 'test-invitation-token-encryption-secret-32-bytes';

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

function createMemoryLogStream(): { stream: Writable; getOutput: () => string } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      callback();
    },
  });
  return {
    stream,
    getOutput: () => chunks.join(''),
  };
}

describe('7-day single-use invitation creation, revocation, and acceptance integration', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  let dbClient: DbClient;

  function buildTestApp(options: { logStream?: Writable; includeRawToken?: boolean } = {}) {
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
    const invitationService = createInvitationService({
      db: dbClient.db,
      onInvitationCreated: async (trx, { workspaceId, invitation, rawToken }) => {
        await enqueueInvitationCreatedEvent(trx, workspaceId, invitation, {
          rawToken,
          tokenEncryptionSecret: TEST_TOKEN_SECRET,
        });
      },
    });
    const requireSession = createSessionAuthMiddleware({
      db: dbClient.db,
      cookieName: COOKIE_NAME,
    });
    const requireWorkspaceMember = createWorkspaceGuardMiddleware({
      db: dbClient.db,
    });

    const logger =
      options.logStream !== undefined
        ? createLogger({
            level: 'info',
            service: 'orbitdesk-api-test',
            destination: options.logStream,
          })
        : createLogger({ level: 'silent', service: 'orbitdesk-api-test' });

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
              scopedRouter.use('/members', createMembershipRouter({ membershipService }));
              scopedRouter.use(
                '/invitations',
                createWorkspaceInvitationRouter({
                  invitationService,
                  includeRawToken: options.includeRawToken ?? true,
                }),
              );
            },
          }),
        );

        expressApp.use(
          '/api/invitations',
          createInvitationAcceptRouter({
            invitationService,
            requireSession,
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

    const meRes = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(meRes.status).toBe(200);
    const parsedMe = authSuccessEnvelopeSchema.parse(meRes.body);
    return { userId: parsedMe.data.user.id, cookie, email: parsedMe.data.user.email };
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

  async function addMembership(workspaceId: string, userId: string, role: WorkspaceRole) {
    await dbClient.db
      .insertInto('memberships')
      .values({
        workspace_id: workspaceId,
        user_id: userId,
        role,
      })
      .execute();
  }

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
  });

  afterAll(async () => {
    await dbClient.close();
  });

  it('enforces RBAC on create, list, and revoke for owner, admin, and member', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `inv-owner-${suffix}@example.com`, 'Owner');
    const admin = await registerUser(app, `inv-admin-${suffix}@example.com`, 'Admin');
    const member = await registerUser(app, `inv-member-${suffix}@example.com`, 'Member');
    const workspaceId = await createWorkspace(app, owner.cookie, `inv-rbac-${suffix}`, 'RBAC WS');
    await addMembership(workspaceId, admin.userId, 'admin');
    await addMembership(workspaceId, member.userId, 'member');

    // Member is blocked from create, list, and revoke
    const memberCreateRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', member.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: `blocked-${suffix}@example.com`, role: 'member' });
    expect(memberCreateRes.status).toBe(403);
    expect(problemDetailsSchema.parse(memberCreateRes.body).code).toBe('INSUFFICIENT_ROLE');

    const memberListRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', member.cookie);
    expect(memberListRes.status).toBe(403);
    expect(problemDetailsSchema.parse(memberListRes.body).code).toBe('INSUFFICIENT_ROLE');

    // Owner creates an owner invitation and a member invitation
    const ownerInvRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: `coowner-${suffix}@example.com`, role: 'owner' });
    expect(ownerInvRes.status).toBe(201);
    const ownerInvId = createInvitationSuccessEnvelopeSchema.parse(ownerInvRes.body).data.invitation
      .id;

    // Admin cannot invite an owner or revoke an owner invitation
    const adminInviteOwnerRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', admin.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: `another-owner-${suffix}@example.com`, role: 'owner' });
    expect(adminInviteOwnerRes.status).toBe(403);
    expect(problemDetailsSchema.parse(adminInviteOwnerRes.body).code).toBe('INSUFFICIENT_ROLE');

    const adminRevokeOwnerRes = await request(app)
      .delete(`/api/workspaces/${workspaceId}/invitations/${ownerInvId}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(adminRevokeOwnerRes.status).toBe(403);
    expect(problemDetailsSchema.parse(adminRevokeOwnerRes.body).code).toBe('INSUFFICIENT_ROLE');

    // Admin can create, list, and revoke admin/member invitations
    const adminInviteMemberRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', admin.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: `newmember-${suffix}@example.com`, role: 'member' });
    expect(adminInviteMemberRes.status).toBe(201);
    const memberInvId = createInvitationSuccessEnvelopeSchema.parse(adminInviteMemberRes.body).data
      .invitation.id;

    // Member cannot revoke even a member invitation
    const memberRevokeRes = await request(app)
      .delete(`/api/workspaces/${workspaceId}/invitations/${memberInvId}`)
      .set('Cookie', member.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(memberRevokeRes.status).toBe(403);
    expect(problemDetailsSchema.parse(memberRevokeRes.body).code).toBe('INSUFFICIENT_ROLE');

    const adminListRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', admin.cookie);
    expect(adminListRes.status).toBe(200);
    const listed = listWorkspaceInvitationsSuccessEnvelopeSchema.parse(adminListRes.body).data
      .invitations;
    expect(listed).toHaveLength(2);

    const adminRevokeMemberRes = await request(app)
      .delete(`/api/workspaces/${workspaceId}/invitations/${memberInvId}`)
      .set('Cookie', admin.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(adminRevokeMemberRes.status).toBe(204);

    // Owner can revoke the owner invitation
    const ownerRevokeOwnerRes = await request(app)
      .delete(`/api/workspaces/${workspaceId}/invitations/${ownerInvId}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(ownerRevokeOwnerRes.status).toBe(204);
  });

  it('stores only SHA-256 token hash, sets 7-day expiry, and writes invitation.created audit entry', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `inv-hash-owner-${suffix}@example.com`, 'Hash Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `inv-hash-${suffix}`, 'Hash WS');

    const res = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: `Invitee-${suffix}@Example.com`, role: 'admin' });
    expect(res.status).toBe(201);

    const parsed = createInvitationSuccessEnvelopeSchema.parse(res.body).data;
    expect(parsed.token).toBeDefined();
    expect(parsed.inviteUrl).toBe(`/invitations/${parsed.token ?? ''}`);
    expect(parsed.invitation.email).toBe(`invitee-${suffix}@example.com`);
    expect(parsed.invitation.status).toBe('pending');

    const dbRow = await dbClient.db
      .selectFrom('invitations')
      .selectAll()
      .where('id', '=', parsed.invitation.id)
      .executeTakeFirstOrThrow();

    expect(dbRow.token_hash).toBe(hashInvitationToken(parsed.token ?? ''));
    expect(dbRow.token_hash).not.toBe(parsed.token);

    const ttlMs = dbRow.expires_at.getTime() - dbRow.created_at.getTime();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    expect(ttlMs).toBeGreaterThanOrEqual(sevenDaysMs - 5000);
    expect(ttlMs).toBeLessThanOrEqual(sevenDaysMs + 5000);

    const auditRow = await dbClient.db
      .selectFrom('audit_entries')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('entity_type', '=', 'invitation')
      .where('entity_id', '=', parsed.invitation.id)
      .where('action', '=', 'invitation.created')
      .executeTakeFirst();

    expect(auditRow).toBeDefined();
    expect(JSON.stringify(auditRow?.metadata)).not.toContain(parsed.token ?? '');

    const outboxRow = await dbClient.db
      .selectFrom('outbox_events')
      .selectAll()
      .where('idempotency_key', '=', `invitation.created:${parsed.invitation.id}`)
      .executeTakeFirstOrThrow();

    expect(outboxRow.workspace_id).toBe(workspaceId);
    expect(outboxRow.event_type).toBe('invitation.created');
    expect(outboxRow.status).toBe('pending');

    const payload = invitationCreatedPayloadSchema.parse(outboxRow.payload);
    expect(payload.invitationId).toBe(parsed.invitation.id);
    expect(payload.recipientEmail).toBe(`invitee-${suffix}@example.com`);
    expect(payload.role).toBe('admin');
    expect(payload.invitedByUserId).toBe(owner.userId);
    expect(JSON.stringify(outboxRow.payload)).not.toContain(parsed.token ?? '');
  });

  it('rejects inviting an email that already holds a workspace membership with 409', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `inv-dup-owner-${suffix}@example.com`, 'Dup Owner');
    const existing = await registerUser(app, `inv-dup-member-${suffix}@example.com`, 'Existing');
    const workspaceId = await createWorkspace(app, owner.cookie, `inv-dup-${suffix}`, 'Dup WS');
    await addMembership(workspaceId, existing.userId, 'member');

    const res = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: existing.email.toUpperCase(), role: 'admin' });
    expect(res.status).toBe(409);
    expect(problemDetailsSchema.parse(res.body).code).toBe('ALREADY_WORKSPACE_MEMBER');
  });

  it('atomically accepts an invitation once, creates membership, writes audit entry, and grants immediate access', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `inv-acc-owner-${suffix}@example.com`, 'Accept Owner');
    const invitee = await registerUser(app, `inv-acc-user-${suffix}@example.com`, 'Accept User');
    const workspaceId = await createWorkspace(app, owner.cookie, `inv-acc-${suffix}`, 'Accept WS');

    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: `INV-ACC-USER-${suffix}@EXAMPLE.COM`, role: 'admin' });
    expect(createRes.status).toBe(201);
    const created = createInvitationSuccessEnvelopeSchema.parse(createRes.body).data;
    const rawToken = created.token ?? '';

    const acceptRes = await request(app)
      .post(`/api/invitations/${rawToken}/accept`)
      .set('Cookie', invitee.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(acceptRes.status).toBe(200);
    const acceptParsed = acceptInvitationSuccessEnvelopeSchema.parse(acceptRes.body).data;
    expect(acceptParsed.workspace).toEqual({
      id: workspaceId,
      slug: `inv-acc-${suffix}`,
      name: 'Accept WS',
      role: 'admin',
    });

    // Immediate workspace access
    const membersRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/members`)
      .set('Cookie', invitee.cookie);
    expect(membersRes.status).toBe(200);
    const members = listWorkspaceMembersSuccessEnvelopeSchema.parse(membersRes.body).data.members;
    expect(members.some((m) => m.userId === invitee.userId && m.role === 'admin')).toBe(true);

    // Invitation marked accepted + audit entry recorded
    const dbInv = await dbClient.db
      .selectFrom('invitations')
      .select('accepted_at')
      .where('id', '=', created.invitation.id)
      .executeTakeFirstOrThrow();
    expect(dbInv.accepted_at).not.toBeNull();

    const auditRow = await dbClient.db
      .selectFrom('audit_entries')
      .selectAll()
      .where('workspace_id', '=', workspaceId)
      .where('entity_type', '=', 'invitation')
      .where('entity_id', '=', created.invitation.id)
      .where('action', '=', 'invitation.accepted')
      .executeTakeFirst();
    expect(auditRow).toBeDefined();

    // Single-use enforcement: second accept returns 409 INVITATION_ALREADY_ACCEPTED
    const secondAcceptRes = await request(app)
      .post(`/api/invitations/${rawToken}/accept`)
      .set('Cookie', invitee.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(secondAcceptRes.status).toBe(409);
    expect(problemDetailsSchema.parse(secondAcceptRes.body).code).toBe(
      'INVITATION_ALREADY_ACCEPTED',
    );
  });

  it('rejects expired, revoked, mismatched-email, unknown, and unauthenticated accepts', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `inv-rej-owner-${suffix}@example.com`, 'Reject Owner');
    const invitee = await registerUser(app, `inv-rej-user-${suffix}@example.com`, 'Reject User');
    const otherUser = await registerUser(app, `inv-rej-other-${suffix}@example.com`, 'Other User');
    const workspaceId = await createWorkspace(app, owner.cookie, `inv-rej-${suffix}`, 'Reject WS');

    // 1. Expired (> 7 days)
    const expCreate = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: invitee.email, role: 'member' });
    expect(expCreate.status).toBe(201);
    const expData = createInvitationSuccessEnvelopeSchema.parse(expCreate.body).data;

    await dbClient.db
      .updateTable('invitations')
      .set({ expires_at: new Date(Date.now() - 60_000) })
      .where('id', '=', expData.invitation.id)
      .execute();

    const expAccept = await request(app)
      .post(`/api/invitations/${expData.token ?? ''}/accept`)
      .set('Cookie', invitee.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(expAccept.status).toBe(422);
    expect(problemDetailsSchema.parse(expAccept.body).code).toBe('INVITATION_EXPIRED');

    // 2. Revoked
    const revCreate = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: invitee.email, role: 'member' });
    expect(revCreate.status).toBe(201);
    const revData = createInvitationSuccessEnvelopeSchema.parse(revCreate.body).data;

    const revDelete = await request(app)
      .delete(`/api/workspaces/${workspaceId}/invitations/${revData.invitation.id}`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(revDelete.status).toBe(204);

    const revAudit = await dbClient.db
      .selectFrom('audit_entries')
      .select('id')
      .where('workspace_id', '=', workspaceId)
      .where('entity_type', '=', 'invitation')
      .where('entity_id', '=', revData.invitation.id)
      .where('action', '=', 'invitation.revoked')
      .executeTakeFirst();
    expect(revAudit).toBeDefined();

    const revAccept = await request(app)
      .post(`/api/invitations/${revData.token ?? ''}/accept`)
      .set('Cookie', invitee.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(revAccept.status).toBe(410);
    expect(problemDetailsSchema.parse(revAccept.body).code).toBe('INVITATION_REVOKED');

    // 3. Email mismatch (invitation remains unaccepted)
    const misCreate = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: invitee.email, role: 'member' });
    expect(misCreate.status).toBe(201);
    const misData = createInvitationSuccessEnvelopeSchema.parse(misCreate.body).data;

    const misAccept = await request(app)
      .post(`/api/invitations/${misData.token ?? ''}/accept`)
      .set('Cookie', otherUser.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(misAccept.status).toBe(422);
    expect(problemDetailsSchema.parse(misAccept.body).code).toBe('INVITATION_EMAIL_MISMATCH');

    const misRow = await dbClient.db
      .selectFrom('invitations')
      .select('accepted_at')
      .where('id', '=', misData.invitation.id)
      .executeTakeFirstOrThrow();
    expect(misRow.accepted_at).toBeNull();

    // 4. Unknown token -> 404
    const unknownAccept = await request(app)
      .post('/api/invitations/nonexistent_invitation_token_12345/accept')
      .set('Cookie', invitee.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(unknownAccept.status).toBe(404);
    expect(problemDetailsSchema.parse(unknownAccept.body).code).toBe('RESOURCE_NOT_FOUND');

    // 5. Unauthenticated accept -> 401
    const unauthAccept = await request(app)
      .post(`/api/invitations/${misData.token ?? ''}/accept`)
      .set('Origin', ALLOWED_ORIGIN);
    expect(unauthAccept.status).toBe(401);
    expect(problemDetailsSchema.parse(unauthAccept.body).code).toBe('UNAUTHENTICATED');
  });

  it('never writes raw invitation tokens into Pino log output during create or accept', async () => {
    const logCapture = createMemoryLogStream();
    const app = buildTestApp({ logStream: logCapture.stream });
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `inv-log-owner-${suffix}@example.com`, 'Log Owner');
    const invitee = await registerUser(app, `inv-log-user-${suffix}@example.com`, 'Log User');
    const workspaceId = await createWorkspace(app, owner.cookie, `inv-log-${suffix}`, 'Log WS');

    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: invitee.email, role: 'member' });
    expect(createRes.status).toBe(201);
    const rawToken = createInvitationSuccessEnvelopeSchema.parse(createRes.body).data.token ?? '';
    expect(rawToken.length).toBeGreaterThanOrEqual(16);

    const acceptRes = await request(app)
      .post(`/api/invitations/${rawToken}/accept`)
      .set('Cookie', invitee.cookie)
      .set('Origin', ALLOWED_ORIGIN);
    expect(acceptRes.status).toBe(200);

    const logs = logCapture.getOutput();
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).toContain('/api/invitations/[REDACTED]/accept');
    expect(logs).not.toContain(rawToken);
  });

  it('delivers an acceptable invitation link by email in production mode without exposing rawToken in HTTP or plaintext outbox', async () => {
    const app = buildTestApp({ includeRawToken: false });
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `inv-prod-owner-${suffix}@example.com`, 'Prod Owner');
    const invitee = await registerUser(app, `inv-prod-user-${suffix}@example.com`, 'Prod User');
    const workspaceId = await createWorkspace(app, owner.cookie, `inv-prod-${suffix}`, 'Prod WS');

    const createRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/invitations`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN)
      .send({ email: invitee.email, role: 'member' });
    expect(createRes.status).toBe(201);

    const parsed = createInvitationSuccessEnvelopeSchema.parse(createRes.body).data;
    expect(parsed.token).toBeUndefined();
    expect(parsed.inviteUrl).toBeUndefined();

    const outboxRowBefore = await dbClient.db
      .selectFrom('outbox_events')
      .selectAll()
      .where('idempotency_key', '=', `invitation.created:${parsed.invitation.id}`)
      .executeTakeFirstOrThrow();

    const emailAdapter = createStubEmailAdapter({
      logger: createLogger({ level: 'silent', service: 'orbitdesk-worker-test' }),
    });
    const worker = createNotificationWorker({
      db: dbClient.db,
      redisUrl: REDIS_URL,
      emailAdapter,
      queueName: `test-inv-prod-${suffix}`,
      workspaceId,
      tokenEncryptionSecret: TEST_TOKEN_SECRET,
      appUrl: 'https://orbitdesk.example.com',
    });

    try {
      await worker.processJobByEventId(outboxRowBefore.id);

      expect(emailAdapter.deliveries).toHaveLength(1);
      const emailText = emailAdapter.deliveries[0]?.text ?? '';
      const match = /https:\/\/orbitdesk\.example\.com\/invitations\/([A-Za-z0-9_-]+)/.exec(
        emailText,
      );
      expect(match?.[1]).toBeDefined();
      const deliveredToken = match?.[1] ?? '';

      // Plaintext token was never stored in outbox_events before delivery
      expect(JSON.stringify(outboxRowBefore.payload)).not.toContain(deliveredToken);

      // Encrypted token is scrubbed from outbox_events after delivery
      const outboxRowAfter = await dbClient.db
        .selectFrom('outbox_events')
        .select(['status', 'payload'])
        .where('id', '=', outboxRowBefore.id)
        .executeTakeFirstOrThrow();
      expect(outboxRowAfter.status).toBe('delivered');
      expect(outboxRowAfter.payload).not.toHaveProperty('encryptedToken');

      // Invitee can accept the invitation using the token delivered in the email
      const acceptRes = await request(app)
        .post(`/api/invitations/${deliveredToken}/accept`)
        .set('Cookie', invitee.cookie)
        .set('Origin', ALLOWED_ORIGIN);
      expect(acceptRes.status).toBe(200);
      expect(acceptInvitationSuccessEnvelopeSchema.parse(acceptRes.body).data.workspace.id).toBe(
        workspaceId,
      );
    } finally {
      await worker.close();
    }
  });
});
