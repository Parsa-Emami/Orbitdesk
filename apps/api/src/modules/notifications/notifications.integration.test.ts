import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authSuccessEnvelopeSchema,
  createWorkspaceSuccessEnvelopeSchema,
  listNotificationsSuccessEnvelopeSchema,
  markAllNotificationsReadSuccessEnvelopeSchema,
  markNotificationReadSuccessEnvelopeSchema,
  problemDetailsSchema,
} from '@orbitdesk/contracts';
import { sql } from 'kysely';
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
import { createNotificationsRepo } from './notifications.repo.js';
import { createNotificationsRouter } from './notifications.routes.js';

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

describe('workspace-scoped notifications API integration', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  let dbClient: DbClient;
  const createdUserIds: string[] = [];
  const createdWorkspaceIds: string[] = [];

  function buildTestApp() {
    const authService = createAuthService({
      db: dbClient.db,
      sessionTtlHours: SESSION_TTL_HOURS,
    });
    const workspaceService = createWorkspaceService({
      db: dbClient.db,
    });
    const notificationsRepo = createNotificationsRepo(dbClient.db);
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
              scopedRouter.use('/notifications', createNotificationsRouter({ notificationsRepo }));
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

    const meRes = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(meRes.status).toBe(200);
    const parsedMe = authSuccessEnvelopeSchema.parse(meRes.body);
    createdUserIds.push(parsedMe.data.user.id);
    return {
      userId: parsedMe.data.user.id,
      cookie,
      email: parsedMe.data.user.email,
    };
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
    const workspaceId = createWorkspaceSuccessEnvelopeSchema.parse(res.body).data.workspace.id;
    createdWorkspaceIds.push(workspaceId);
    return workspaceId;
  }

  async function seedNotification(input: {
    workspaceId: string;
    recipientUserId: string;
    createdAt: string;
    readAt?: string;
    title?: string;
  }): Promise<string> {
    const row = await dbClient.db
      .insertInto('notifications')
      .values({
        workspace_id: input.workspaceId,
        recipient_user_id: input.recipientUserId,
        work_item_id: null,
        idempotency_key: `test:notifications:${randomUUID()}`,
        type: 'approval.submitted',
        title: input.title ?? 'Approval requested',
        body: 'Please review this work item.',
        read_at: input.readAt !== undefined ? new Date(input.readAt) : null,
        created_at: sql<Date>`${input.createdAt}::timestamptz`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    return row.id;
  }

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });
  });

  afterAll(async () => {
    if (createdWorkspaceIds.length > 0) {
      await dbClient.pool.query('DELETE FROM notifications WHERE workspace_id = ANY($1::uuid[])', [
        createdWorkspaceIds,
      ]);
      await dbClient.pool.query('DELETE FROM outbox_events WHERE workspace_id = ANY($1::uuid[])', [
        createdWorkspaceIds,
      ]);
      await dbClient.pool.query('DELETE FROM workspaces WHERE id = ANY($1::uuid[])', [
        createdWorkspaceIds,
      ]);
    }
    if (createdUserIds.length > 0) {
      await dbClient.pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
    }
    await dbClient.close();
  });

  it('returns an empty page when the member has no notifications', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `notif-empty-${suffix}@example.com`, 'Empty Owner');
    const workspaceId = await createWorkspace(
      app,
      owner.cookie,
      `notif-empty-${suffix}`,
      'Empty WS',
    );

    const res = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .set('Cookie', owner.cookie);

    expect(res.status).toBe(200);
    const parsed = listNotificationsSuccessEnvelopeSchema.parse(res.body);
    expect(parsed.data).toEqual({
      items: [],
      unreadCount: 0,
      nextCursor: null,
    });
  });

  it('lists only the caller notifications in the active workspace with accurate unread counts and cursor pagination', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `notif-list-owner-${suffix}@example.com`, 'List Owner');
    const other = await registerUser(app, `notif-list-other-${suffix}@example.com`, 'List Other');
    const workspaceId = await createWorkspace(app, owner.cookie, `notif-list-${suffix}`, 'List WS');
    const secondWorkspaceId = await createWorkspace(
      app,
      owner.cookie,
      `notif-list-second-${suffix}`,
      'List Second WS',
    );

    const oldest = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:00:00.000Z',
      title: 'Oldest',
    });
    const middle = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:01:00.000Z',
      title: 'Middle',
    });
    const newer = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:02:00.000Z',
      title: 'Newer',
    });
    const alreadyRead = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:03:00.000Z',
      readAt: '2026-11-25T10:04:00.000Z',
      title: 'Already read',
    });
    const otherUsersNotification = await seedNotification({
      workspaceId,
      recipientUserId: other.userId,
      createdAt: '2026-11-25T10:05:00.000Z',
      title: 'Other user',
    });
    const otherWorkspaceNotification = await seedNotification({
      workspaceId: secondWorkspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:06:00.000Z',
      title: 'Other workspace',
    });

    const firstPageRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .query({ limit: 2 })
      .set('Cookie', owner.cookie);

    expect(firstPageRes.status).toBe(200);
    const firstPage = listNotificationsSuccessEnvelopeSchema.parse(firstPageRes.body).data;
    expect(firstPage.items.map((item) => item.id)).toEqual([alreadyRead, newer]);
    expect(firstPage.unreadCount).toBe(3);
    expect(firstPage.nextCursor).not.toBeNull();
    expect(firstPage.items.map((item) => item.id)).not.toContain(otherUsersNotification);
    expect(firstPage.items.map((item) => item.id)).not.toContain(otherWorkspaceNotification);

    const secondPageRes = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .query({ limit: 2, cursor: firstPage.nextCursor })
      .set('Cookie', owner.cookie);

    expect(secondPageRes.status).toBe(200);
    const secondPage = listNotificationsSuccessEnvelopeSchema.parse(secondPageRes.body).data;
    expect(secondPage.items.map((item) => item.id)).toEqual([middle, oldest]);
    expect(secondPage.unreadCount).toBe(3);
    expect(secondPage.nextCursor).toBeNull();

    const secondWorkspaceRes = await request(app)
      .get(`/api/workspaces/${secondWorkspaceId}/notifications`)
      .set('Cookie', owner.cookie);

    expect(secondWorkspaceRes.status).toBe(200);
    const secondWorkspacePage = listNotificationsSuccessEnvelopeSchema.parse(
      secondWorkspaceRes.body,
    ).data;
    expect(secondWorkspacePage.items.map((item) => item.id)).toEqual([otherWorkspaceNotification]);
    expect(secondWorkspacePage.unreadCount).toBe(1);
  });

  it('returns a next cursor on a full-size final page', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `notif-max-${suffix}@example.com`, 'Max Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `notif-max-${suffix}`, 'Max WS');

    await dbClient.pool.query(
      `INSERT INTO notifications
         (workspace_id, recipient_user_id, idempotency_key, type, title, body, created_at)
       SELECT $1::uuid, $2::uuid, $3 || g, 'approval.submitted', 'Bulk ' || g, 'body',
              now() - (g || ' seconds')::interval
       FROM generate_series(1, 101) AS g`,
      [workspaceId, owner.userId, `test:notifications:bulk:${suffix}:`],
    );

    const res = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .query({ limit: 100 })
      .set('Cookie', owner.cookie);

    expect(res.status).toBe(200);
    const page = listNotificationsSuccessEnvelopeSchema.parse(res.body).data;
    expect(page.items).toHaveLength(100);
    expect(page.unreadCount).toBe(101);
    expect(page.nextCursor).not.toBeNull();
  });

  it('preserves microsecond timestamps in notification cursor pagination without skipping rows in the same millisecond', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `notif-us-${suffix}@example.com`, 'Microsecond Owner');
    const workspaceId = await createWorkspace(app, owner.cookie, `notif-us-${suffix}`, 'US WS');

    const oldest = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:00:00.123100Z',
      title: 'Step 1',
    });
    const middle = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:00:00.123500Z',
      title: 'Step 2',
    });
    const newest = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T10:00:00.123900Z',
      title: 'Step 3',
    });

    const page1Res = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .query({ limit: 1 })
      .set('Cookie', owner.cookie);
    expect(page1Res.status).toBe(200);
    const page1 = listNotificationsSuccessEnvelopeSchema.parse(page1Res.body).data;
    expect(page1.items.map((item) => item.id)).toEqual([newest]);
    expect(page1.nextCursor).not.toBeNull();

    const page2Res = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .query({ limit: 1, cursor: page1.nextCursor })
      .set('Cookie', owner.cookie);
    expect(page2Res.status).toBe(200);
    const page2 = listNotificationsSuccessEnvelopeSchema.parse(page2Res.body).data;
    expect(page2.items.map((item) => item.id)).toEqual([middle]);
    expect(page2.nextCursor).not.toBeNull();

    const page3Res = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .query({ limit: 1, cursor: page2.nextCursor })
      .set('Cookie', owner.cookie);
    expect(page3Res.status).toBe(200);
    const page3 = listNotificationsSuccessEnvelopeSchema.parse(page3Res.body).data;
    expect(page3.items.map((item) => item.id)).toEqual([oldest]);
    expect(page3.nextCursor).toBeNull();
  });

  it('marks a notification read idempotently and returns 404 for another recipient or workspace', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `notif-read-owner-${suffix}@example.com`, 'Read Owner');
    const other = await registerUser(app, `notif-read-other-${suffix}@example.com`, 'Read Other');
    const workspaceId = await createWorkspace(app, owner.cookie, `notif-read-${suffix}`, 'Read WS');
    const secondWorkspaceId = await createWorkspace(
      app,
      owner.cookie,
      `notif-read-second-${suffix}`,
      'Read Second WS',
    );

    const ownNotification = await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T11:00:00.000Z',
    });
    const otherUsersNotification = await seedNotification({
      workspaceId,
      recipientUserId: other.userId,
      createdAt: '2026-11-25T11:01:00.000Z',
    });
    const otherWorkspaceNotification = await seedNotification({
      workspaceId: secondWorkspaceId,
      recipientUserId: other.userId,
      createdAt: '2026-11-25T11:02:00.000Z',
    });

    const firstReadRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/notifications/${ownNotification}/read`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);

    expect(firstReadRes.status).toBe(200);
    const firstRead = markNotificationReadSuccessEnvelopeSchema.parse(firstReadRes.body).data;
    expect(firstRead.notification.id).toBe(ownNotification);
    expect(firstRead.notification.readAt).not.toBeNull();
    expect(firstRead.unreadCount).toBe(0);

    const secondReadRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/notifications/${ownNotification}/read`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);

    expect(secondReadRes.status).toBe(200);
    const secondRead = markNotificationReadSuccessEnvelopeSchema.parse(secondReadRes.body).data;
    expect(secondRead.notification.readAt).toBe(firstRead.notification.readAt);
    expect(secondRead.unreadCount).toBe(0);

    const otherUserReadRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/notifications/${otherUsersNotification}/read`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);

    expect(otherUserReadRes.status).toBe(404);
    expect(problemDetailsSchema.parse(otherUserReadRes.body).code).toBe('RESOURCE_NOT_FOUND');

    const otherWorkspaceReadRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/notifications/${otherWorkspaceNotification}/read`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);

    expect(otherWorkspaceReadRes.status).toBe(404);
    expect(problemDetailsSchema.parse(otherWorkspaceReadRes.body).code).toBe('RESOURCE_NOT_FOUND');

    const otherUserRow = await dbClient.db
      .selectFrom('notifications')
      .select('read_at')
      .where('id', '=', otherUsersNotification)
      .executeTakeFirstOrThrow();
    expect(otherUserRow.read_at).toBeNull();
  });

  it('marks all unread notifications read only for the caller in the active workspace', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `notif-all-owner-${suffix}@example.com`, 'All Owner');
    const other = await registerUser(app, `notif-all-other-${suffix}@example.com`, 'All Other');
    const workspaceId = await createWorkspace(app, owner.cookie, `notif-all-${suffix}`, 'All WS');
    const secondWorkspaceId = await createWorkspace(
      app,
      owner.cookie,
      `notif-all-second-${suffix}`,
      'All Second WS',
    );

    await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T12:00:00.000Z',
    });
    await seedNotification({
      workspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T12:01:00.000Z',
    });
    await seedNotification({
      workspaceId: secondWorkspaceId,
      recipientUserId: owner.userId,
      createdAt: '2026-11-25T12:02:00.000Z',
    });
    await seedNotification({
      workspaceId,
      recipientUserId: other.userId,
      createdAt: '2026-11-25T12:03:00.000Z',
    });

    const markAllRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/notifications/read-all`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);

    expect(markAllRes.status).toBe(200);
    const markAll = markAllNotificationsReadSuccessEnvelopeSchema.parse(markAllRes.body).data;
    expect(markAll).toEqual({ markedCount: 2, unreadCount: 0 });

    const unreadCounts = await dbClient.db
      .selectFrom('notifications')
      .select((eb) => ['workspace_id', 'recipient_user_id', eb.fn.count('id').as('count')])
      .where('read_at', 'is', null)
      .groupBy(['workspace_id', 'recipient_user_id'])
      .execute();

    const countFor = (workspace: string, recipient: string): number => {
      const row = unreadCounts.find(
        (entry) => entry.workspace_id === workspace && entry.recipient_user_id === recipient,
      );
      return row !== undefined ? Number(row.count) : 0;
    };

    expect(countFor(workspaceId, owner.userId)).toBe(0);
    expect(countFor(secondWorkspaceId, owner.userId)).toBe(1);
    expect(countFor(workspaceId, other.userId)).toBe(1);

    const secondMarkAllRes = await request(app)
      .post(`/api/workspaces/${workspaceId}/notifications/read-all`)
      .set('Cookie', owner.cookie)
      .set('Origin', ALLOWED_ORIGIN);

    expect(secondMarkAllRes.status).toBe(200);
    expect(markAllNotificationsReadSuccessEnvelopeSchema.parse(secondMarkAllRes.body).data).toEqual(
      { markedCount: 0, unreadCount: 0 },
    );
  });

  it('rejects an invalid pagination cursor with a 422 problem response', async () => {
    const app = buildTestApp();
    const suffix = randomUUID().slice(0, 8);
    const owner = await registerUser(app, `notif-cursor-${suffix}@example.com`, 'Cursor Owner');
    const workspaceId = await createWorkspace(
      app,
      owner.cookie,
      `notif-cursor-${suffix}`,
      'Cursor WS',
    );

    const res = await request(app)
      .get(`/api/workspaces/${workspaceId}/notifications`)
      .query({ cursor: 'not-a-valid-cursor' })
      .set('Cookie', owner.cookie);

    expect(res.status).toBe(422);
    const problem = problemDetailsSchema.parse(res.body);
    expect(problem.code).toBe('VALIDATION_ERROR');
    expect(problem.errors?.some((error) => error.field === 'cursor')).toBe(true);
  });
});
