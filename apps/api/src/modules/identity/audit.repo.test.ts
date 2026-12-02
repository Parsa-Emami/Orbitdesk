import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDbClient, type DbClient } from '../../db/client.js';
import { runMigrations } from '../../db/migrate.js';
import { createAuditRepo, listWorkspaceAuditEntriesPage } from './audit.repo.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';

describe('audit.repo (append-only, workspace-scoped)', () => {
  const migrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../../db/migrations',
  );
  let dbClient: DbClient;
  let userId: string;
  let workspaceAId: string;
  let workspaceBId: string;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir });

    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-audit-repo-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-audit-repo-%@example.com'",
    );

    const user = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-audit-repo-actor@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'Audit Repo Actor',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    userId = user.id;

    const wsA = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-audit-repo-a',
        name: 'Audit Repo Workspace A',
        created_by_user_id: userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    workspaceAId = wsA.id;

    const wsB = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-audit-repo-b',
        name: 'Audit Repo Workspace B',
        created_by_user_id: userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    workspaceBId = wsB.id;
  });

  afterAll(async () => {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-audit-repo-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-audit-repo-%@example.com'",
    );
    await dbClient.close();
  });

  it('exposes only insert and listByWorkspace methods (no update or delete)', () => {
    const repo = createAuditRepo(dbClient.db);
    expect(Object.keys(repo).sort()).toEqual(['insert', 'listByWorkspace']);
    expect('update' in repo).toBe(false);
    expect('delete' in repo).toBe(false);
  });

  it('inserts audit entries and lists only entries belonging to the requested workspaceId', async () => {
    const repo = createAuditRepo(dbClient.db);
    const membershipEntityId = randomUUID();
    const workItemEntityId = randomUUID();
    const otherWorkspaceEntityId = randomUUID();

    const first = await repo.insert({
      workspaceId: workspaceAId,
      actorUserId: userId,
      entityType: 'membership',
      entityId: membershipEntityId,
      action: 'membership.created',
      metadata: { role: 'owner' },
    });

    const second = await repo.insert({
      workspaceId: workspaceAId,
      actorUserId: userId,
      entityType: 'work_item',
      entityId: workItemEntityId,
      action: 'work_item.created',
    });

    await repo.insert({
      workspaceId: workspaceBId,
      actorUserId: userId,
      entityType: 'workspace',
      entityId: otherWorkspaceEntityId,
      action: 'workspace.created',
    });

    expect(first.workspaceId).toBe(workspaceAId);
    expect(first.metadata).toEqual({ role: 'owner' });
    expect(second.metadata).toEqual({});

    const workspaceAEntries = await repo.listByWorkspace(workspaceAId);
    expect(workspaceAEntries).toHaveLength(2);
    expect(workspaceAEntries.every((entry) => entry.workspaceId === workspaceAId)).toBe(true);
    expect(workspaceAEntries[0]?.id).toBe(second.id);
    expect(workspaceAEntries[1]?.id).toBe(first.id);

    const filteredByEntity = await repo.listByWorkspace(workspaceAId, {
      entityType: 'membership',
      entityId: membershipEntityId,
    });
    expect(filteredByEntity).toHaveLength(1);
    expect(filteredByEntity[0]?.id).toBe(first.id);

    const workspaceBEntries = await repo.listByWorkspace(workspaceBId);
    expect(workspaceBEntries).toHaveLength(1);
    expect(workspaceBEntries[0]?.entityId).toBe(otherWorkspaceEntityId);

    const relatedComment = await repo.insert({
      workspaceId: workspaceAId,
      actorUserId: userId,
      entityType: 'comment',
      entityId: randomUUID(),
      action: 'comment.created',
      metadata: { workItemId: workItemEntityId },
    });
    await repo.insert({
      workspaceId: workspaceAId,
      actorUserId: userId,
      entityType: 'comment',
      entityId: randomUUID(),
      action: 'comment.created',
      metadata: { workItemId: randomUUID() },
    });

    const workItemTimeline = await repo.listByWorkspace(workspaceAId, {
      workItemId: workItemEntityId,
    });
    expect(workItemTimeline.map((entry) => entry.id)).toEqual([relatedComment.id, second.id]);
  });

  it('preserves microsecond timestamps in audit cursor pagination without skipping rows in the same millisecond', async () => {
    const repo = createAuditRepo(dbClient.db);
    const entityId = randomUUID();

    const insertWithTimestamp = async (createdAtIso: string, action: string): Promise<string> => {
      const result = await dbClient.pool.query<{ id: string }>(
        `INSERT INTO audit_entries (workspace_id, actor_user_id, entity_type, entity_id, action, metadata, created_at)
         VALUES ($1::uuid, $2::uuid, 'work_item', $3::uuid, $4, '{}'::jsonb, $5::timestamptz)
         RETURNING id`,
        [workspaceAId, userId, entityId, action, createdAtIso],
      );
      const insertedId = result.rows[0]?.id;
      if (insertedId === undefined) {
        throw new Error('Expected inserted audit entry id');
      }
      return insertedId;
    };

    const oldestId = await insertWithTimestamp('2026-11-25T10:00:00.123100Z', 'work_item.step_1');
    const middleId = await insertWithTimestamp('2026-11-25T10:00:00.123500Z', 'work_item.step_2');
    const newestId = await insertWithTimestamp('2026-11-25T10:00:00.123900Z', 'work_item.step_3');

    const page1 = await listWorkspaceAuditEntriesPage(repo, workspaceAId, {
      entityType: 'work_item',
      entityId,
      limit: 1,
    });
    expect(page1.items.map((item) => item.id)).toEqual([newestId]);
    expect(page1.nextCursor).not.toBeNull();

    const page2 = await listWorkspaceAuditEntriesPage(repo, workspaceAId, {
      entityType: 'work_item',
      entityId,
      limit: 1,
      cursor: page1.nextCursor ?? undefined,
    });
    expect(page2.items.map((item) => item.id)).toEqual([middleId]);
    expect(page2.nextCursor).not.toBeNull();

    const page3 = await listWorkspaceAuditEntriesPage(repo, workspaceAId, {
      entityType: 'work_item',
      entityId,
      limit: 1,
      cursor: page2.nextCursor ?? undefined,
    });
    expect(page3.items.map((item) => item.id)).toEqual([oldestId]);
    expect(page3.nextCursor).toBeNull();
  });
});
