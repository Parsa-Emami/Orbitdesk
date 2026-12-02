import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiSuccessEnvelopeSchema } from '@orbitdesk/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../app.js';
import { createDbClient, type DbClient } from './client.js';
import { runMigrations } from './migrate.js';
import { createRedisClient, type RedisClient } from './redis.js';
import { seedDatabase } from './seed.js';

const DATABASE_URL =
  process.env['DATABASE_URL'] ?? 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const REDIS_URL = process.env['REDIS_URL'] ?? 'redis://127.0.0.1:6379';

describe('database migration runner and live health integration', () => {
  let dbClient: DbClient;
  let redisClient: RedisClient;
  let migrationsDir: string;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    redisClient = createRedisClient(REDIS_URL);
    migrationsDir = await mkdtemp(join(tmpdir(), 'orbitdesk-migrations-'));

    await dbClient.pool.query('DROP TABLE IF EXISTS test_migration_runner_items');
    await dbClient.pool.query('DROP TABLE IF EXISTS test_migration_runner_rollback');
    await dbClient.pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await dbClient.pool.query("DELETE FROM schema_migrations WHERE filename LIKE '990%_test_%'");
  });

  afterAll(async () => {
    await dbClient.pool.query('DROP TABLE IF EXISTS test_migration_runner_items');
    await dbClient.pool.query('DROP TABLE IF EXISTS test_migration_runner_rollback');
    await dbClient.pool.query("DELETE FROM schema_migrations WHERE filename LIKE '990%_test_%'");
    await rm(migrationsDir, { recursive: true, force: true });
    await Promise.all([dbClient.close(), redisClient.close()]);
  });

  it('applies migrations in lexical order and records them in schema_migrations', async () => {
    await writeFile(
      join(migrationsDir, '9902_test_alter.sql'),
      `ALTER TABLE test_migration_runner_items ADD COLUMN note TEXT NOT NULL DEFAULT '';`,
      'utf8',
    );
    await writeFile(
      join(migrationsDir, '9901_test_create.sql'),
      `CREATE TABLE test_migration_runner_items (id SERIAL PRIMARY KEY, title TEXT NOT NULL);`,
      'utf8',
    );

    const firstRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir,
    });

    expect(firstRun).toEqual({
      applied: ['9901_test_create.sql', '9902_test_alter.sql'],
      skipped: [],
    });

    const recorded = await dbClient.pool.query<{ filename: string }>(
      "SELECT filename FROM schema_migrations WHERE filename LIKE '990%_test_%' ORDER BY filename ASC",
    );
    expect(recorded.rows.map((r) => r.filename)).toEqual([
      '9901_test_create.sql',
      '9902_test_alter.sql',
    ]);
  });

  it('skips already-applied migrations on re-run (idempotent)', async () => {
    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir,
    });

    expect(secondRun).toEqual({
      applied: [],
      skipped: ['9901_test_create.sql', '9902_test_alter.sql'],
    });
  });

  it('rolls back a failing migration and does not record it in schema_migrations', async () => {
    await writeFile(
      join(migrationsDir, '9903_test_fail.sql'),
      `
        CREATE TABLE test_migration_runner_rollback (id INT PRIMARY KEY);
        INSERT INTO non_existent_table_for_rollback_test VALUES (1);
      `,
      'utf8',
    );

    await expect(
      runMigrations({
        pool: dbClient.pool,
        migrationsDir,
      }),
    ).rejects.toThrow();

    const tableCheck = await dbClient.pool.query<{ reg: string | null }>(
      "SELECT to_regclass('public.test_migration_runner_rollback') AS reg",
    );
    expect(tableCheck.rows[0]?.reg).toBeNull();

    const recorded = await dbClient.pool.query<{ filename: string }>(
      "SELECT filename FROM schema_migrations WHERE filename = '9903_test_fail.sql'",
    );
    expect(recorded.rows).toHaveLength(0);
  });

  it('GET /api/health/ready returns 200 OK against live Postgres and Redis', async () => {
    const app = createApp({
      health: {
        checkPostgres: dbClient.checkHealth,
        checkRedis: redisClient.checkHealth,
      },
    });

    const res = await request(app).get('/api/health/ready');

    expect(res.status).toBe(200);
    const parsed = apiSuccessEnvelopeSchema(
      z.object({
        status: z.literal('ok'),
        postgres: z.literal('up'),
        redis: z.literal('up'),
      }),
    ).parse(res.body);
    expect(parsed.data).toEqual({
      status: 'ok',
      postgres: 'up',
      redis: 'up',
    });
    expect(parsed.meta.requestId).toBe(res.headers['x-request-id']);
  });
});

describe('0001_users_and_sessions migration and schema constraints', () => {
  const realMigrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../db/migrations',
  );
  let dbClient: DbClient;

  beforeAll(() => {
    dbClient = createDbClient(DATABASE_URL);
  });

  afterAll(async () => {
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0001-%@example.com'",
    );
    await dbClient.close();
  });

  it('applies 0001_users_and_sessions.sql idempotently via runner and raw SQL', async () => {
    const firstRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(
      firstRun.applied.includes('0001_users_and_sessions.sql') ||
        firstRun.skipped.includes('0001_users_and_sessions.sql'),
    ).toBe(true);

    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(secondRun.skipped).toContain('0001_users_and_sessions.sql');

    const sqlText = await readFile(join(realMigrationsDir, '0001_users_and_sessions.sql'), 'utf8');
    await expect(dbClient.pool.query(sqlText)).resolves.toBeDefined();
  });

  it('enforces TIMESTAMPTZ columns, lowercased unique email, unique token_hash, and sessions(user_id) index', async () => {
    const columnsResult = await dbClient.pool.query<{
      table_name: string;
      column_name: string;
      data_type: string;
    }>(
      `
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name IN ('users', 'sessions')
          AND column_name IN ('created_at', 'updated_at', 'expires_at', 'revoked_at')
      `,
    );
    expect(columnsResult.rows.length).toBe(5);
    for (const row of columnsResult.rows) {
      expect(row.data_type).toBe('timestamp with time zone');
    }

    const indexResult = await dbClient.pool.query<{ indexname: string; indexdef: string }>(
      `
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename IN ('users', 'sessions')
      `,
    );
    const indexNames = indexResult.rows.map((r) => r.indexname);
    expect(indexNames).toContain('users_email_lower_idx');
    expect(indexNames).toContain('sessions_token_hash_idx');
    expect(indexNames).toContain('sessions_user_id_idx');

    const user = await dbClient.db
      .insertInto('users')
      .values({
        email: 'Test-0001-User@Example.com',
        password_hash: '$argon2id$v=19$m=65536,t=3,p=1$salt$hash',
        display_name: 'Test User',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await expect(
      dbClient.db
        .insertInto('users')
        .values({
          email: 'test-0001-user@example.com',
          password_hash: '$argon2id$v=19$m=65536,t=3,p=1$salt$hash',
          display_name: 'Duplicate Lowercase User',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });

    const expiresAt = new Date(Date.now() + 3_600_000);
    await dbClient.db
      .insertInto('sessions')
      .values({
        token_hash: 'test-0001-token-hash-1',
        user_id: user.id,
        expires_at: expiresAt,
      })
      .execute();

    await expect(
      dbClient.db
        .insertInto('sessions')
        .values({
          token_hash: 'test-0001-token-hash-1',
          user_id: user.id,
          expires_at: expiresAt,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });

    await dbClient.db.deleteFrom('users').where('id', '=', user.id).execute();
    const remainingSessions = await dbClient.db
      .selectFrom('sessions')
      .select('id')
      .where('user_id', '=', user.id)
      .execute();
    expect(remainingSessions).toHaveLength(0);
  });
});

describe('0002_workspaces_memberships_audit migration and schema constraints', () => {
  const realMigrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../db/migrations',
  );
  let dbClient: DbClient;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir: realMigrationsDir });
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0002-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0002-%@example.com'",
    );
  });

  afterAll(async () => {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0002-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0002-%@example.com'",
    );
    await dbClient.close();
  });

  it('applies 0002_workspaces_memberships_audit.sql idempotently via runner and raw SQL', async () => {
    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(secondRun.skipped).toContain('0002_workspaces_memberships_audit.sql');

    const sqlText = await readFile(
      join(realMigrationsDir, '0002_workspaces_memberships_audit.sql'),
      'utf8',
    );
    await expect(dbClient.pool.query(sqlText)).resolves.toBeDefined();
  });

  it('enforces UNIQUE (workspace_id, user_id) on memberships, UNIQUE (token_hash) on invitations, and check constraints', async () => {
    const user = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0002-owner@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'Test 0002 Owner',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const workspace = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-0002-ws',
        name: 'Test 0002 Workspace',
        created_by_user_id: user.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await dbClient.db
      .insertInto('memberships')
      .values({
        workspace_id: workspace.id,
        user_id: user.id,
        role: 'owner',
      })
      .execute();

    // Duplicate (workspace_id, user_id) fails with 23505
    await expect(
      dbClient.db
        .insertInto('memberships')
        .values({
          workspace_id: workspace.id,
          user_id: user.id,
          role: 'admin',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });

    // Invalid role fails check constraint 23514
    await expect(
      dbClient.pool.query(
        `INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'superadmin')`,
        [workspace.id, user.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await dbClient.db
      .insertInto('invitations')
      .values({
        workspace_id: workspace.id,
        email: 'invitee@example.com',
        role: 'member',
        token_hash: 'test-0002-invite-token-hash',
        invited_by_user_id: user.id,
        expires_at: expiresAt,
      })
      .execute();

    // Duplicate token_hash fails with 23505
    await expect(
      dbClient.db
        .insertInto('invitations')
        .values({
          workspace_id: workspace.id,
          email: 'other@example.com',
          role: 'admin',
          token_hash: 'test-0002-invite-token-hash',
          invited_by_user_id: user.id,
          expires_at: expiresAt,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });

    // Invalid entity_type on audit_entries fails check constraint 23514
    await expect(
      dbClient.pool.query(
        `INSERT INTO audit_entries (workspace_id, actor_user_id, entity_type, entity_id, action)
         VALUES ($1, $2, 'invalid_entity', $1, 'test.action')`,
        [workspace.id, user.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('0003_work_items migration, composite FKs, indexes, and idempotent seed', () => {
  const realMigrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../db/migrations',
  );
  let dbClient: DbClient;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir: realMigrationsDir });
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0003-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0003-%@example.com'",
    );
  });

  afterAll(async () => {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0003-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0003-%@example.com'",
    );
    await dbClient.close();
  });

  it('applies 0003_work_items.sql idempotently and exposes required indexes', async () => {
    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(secondRun.skipped).toContain('0003_work_items.sql');

    const sqlText = await readFile(join(realMigrationsDir, '0003_work_items.sql'), 'utf8');
    await expect(dbClient.pool.query(sqlText)).resolves.toBeDefined();

    const indexResult = await dbClient.pool.query<{ indexname: string; indexdef: string }>(
      `
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'work_items'
      `,
    );

    const byName = new Map(indexResult.rows.map((r) => [r.indexname, r.indexdef]));
    expect(byName.get('work_items_workspace_status_updated_idx')).toContain(
      '(workspace_id, status, updated_at DESC)',
    );
    expect(byName.get('work_items_workspace_assignee_status_idx')).toContain(
      '(workspace_id, assignee_id, status)',
    );
    expect(byName.get('work_items_search_vector_gin_idx')).toContain('USING gin (search_vector)');
  });

  it('enforces requester_id FK against users(id) and composite FK on assignee_id against memberships(workspace_id, user_id)', async () => {
    const userA = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0003-a@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User A',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const userB = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0003-b@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User B',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws1 = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-0003-ws1',
        name: 'WS 1',
        created_by_user_id: userA.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws2 = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-0003-ws2',
        name: 'WS 2',
        created_by_user_id: userB.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await dbClient.db
      .insertInto('memberships')
      .values([
        { workspace_id: ws1.id, user_id: userA.id, role: 'owner' },
        { workspace_id: ws2.id, user_id: userB.id, role: 'owner' },
      ])
      .execute();

    // Valid work item with null assignee_id succeeds
    const validItem = await dbClient.db
      .insertInto('work_items')
      .values({
        workspace_id: ws1.id,
        kind: 'request',
        title: 'Valid item',
        requester_id: userA.id,
        assignee_id: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    // Unknown requester_id rejected (23503 against users(id))
    await expect(
      dbClient.db
        .insertInto('work_items')
        .values({
          workspace_id: ws1.id,
          kind: 'task',
          title: 'Unknown requester',
          requester_id: '00000000-0000-4000-8000-000000000999',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Cross-workspace assignee_id on insert rejected (23503)
    await expect(
      dbClient.db
        .insertInto('work_items')
        .values({
          workspace_id: ws1.id,
          kind: 'task',
          title: 'Cross-tenant assignee',
          requester_id: userA.id,
          assignee_id: userB.id,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Cross-workspace assignee_id on update rejected (23503)
    await expect(
      dbClient.db
        .updateTable('work_items')
        .set({ assignee_id: userB.id })
        .where('id', '=', validItem.id)
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Deleting a membership for a user who authored a work item succeeds and preserves requester_id
    await dbClient.db
      .deleteFrom('memberships')
      .where('workspace_id', '=', ws1.id)
      .where('user_id', '=', userA.id)
      .execute();

    const persistedItem = await dbClient.db
      .selectFrom('work_items')
      .select('requester_id')
      .where('id', '=', validItem.id)
      .executeTakeFirstOrThrow();
    expect(persistedItem.requester_id).toBe(userA.id);
  });

  it('applies 0007_work_items_requester_fk.sql idempotently via runner and raw SQL', async () => {
    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(secondRun.skipped).toContain('0007_work_items_requester_fk.sql');

    const sqlText = await readFile(
      join(realMigrationsDir, '0007_work_items_requester_fk.sql'),
      'utf8',
    );
    await expect(dbClient.pool.query(sqlText)).resolves.toBeDefined();

    const fkRows = await dbClient.pool.query<{ conname: string }>(
      `
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'work_items'::regclass
          AND contype = 'f'
      `,
    );
    const fkNames = new Set(fkRows.rows.map((r) => r.conname));
    expect(fkNames.has('work_items_workspace_id_requester_id_fkey')).toBe(false);
    expect(fkNames.has('work_items_requester_id_fkey')).toBe(true);
    expect(fkNames.has('work_items_workspace_id_assignee_id_fkey')).toBe(true);
  });

  it('seeds acme-ops and beta-studio idempotently when run twice', async () => {
    await seedDatabase(dbClient.db);
    await seedDatabase(dbClient.db);

    const seededWorkspaces = await dbClient.db
      .selectFrom('workspaces')
      .select(['id', 'slug'])
      .where('slug', 'in', ['acme-ops', 'beta-studio'])
      .execute();
    expect(seededWorkspaces).toHaveLength(2);

    const wsIds = seededWorkspaces.map((w) => w.id);
    const items = await dbClient.db
      .selectFrom('work_items')
      .select(['id', 'workspace_id', 'kind'])
      .where('workspace_id', 'in', wsIds)
      .execute();

    expect(items).toHaveLength(5);
    expect(items.some((i) => i.kind === 'request')).toBe(true);
    expect(items.some((i) => i.kind === 'task')).toBe(true);

    const bob = await dbClient.db
      .selectFrom('users')
      .select('id')
      .where('email', '=', 'bob@acme-ops.example.com')
      .executeTakeFirstOrThrow();
    const alice = await dbClient.db
      .selectFrom('users')
      .select('id')
      .where('email', '=', 'alice@acme-ops.example.com')
      .executeTakeFirstOrThrow();
    const acmeOps = seededWorkspaces.find((w) => w.slug === 'acme-ops');
    expect(acmeOps).toBeDefined();

    const approvals = await dbClient.db
      .selectFrom('approvals')
      .select([
        'id',
        'workspace_id',
        'work_item_id',
        'status',
        'requested_by_user_id',
        'approver_id',
      ])
      .where('work_item_id', '=', '30000000-0000-4000-8000-000000000003')
      .execute();

    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({
      workspace_id: acmeOps?.id,
      work_item_id: '30000000-0000-4000-8000-000000000003',
      status: 'pending',
      requested_by_user_id: bob.id,
      approver_id: alice.id,
    });
  });
});

describe('0004_outbox_and_notifications migration, indexes, and constraints', () => {
  const realMigrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../db/migrations',
  );
  let dbClient: DbClient;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir: realMigrationsDir });
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0004-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0004-%@example.com'",
    );
  });

  afterAll(async () => {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0004-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0004-%@example.com'",
    );
    await dbClient.close();
  });

  it('applies 0004_outbox_and_notifications.sql idempotently and exposes required indexes', async () => {
    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(secondRun.skipped).toContain('0004_outbox_and_notifications.sql');

    const sqlText = await readFile(
      join(realMigrationsDir, '0004_outbox_and_notifications.sql'),
      'utf8',
    );
    await expect(dbClient.pool.query(sqlText)).resolves.toBeDefined();

    const indexResult = await dbClient.pool.query<{ indexname: string; indexdef: string }>(
      `
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename IN ('outbox_events', 'notifications')
      `,
    );

    const byName = new Map(indexResult.rows.map((r) => [r.indexname, r.indexdef]));
    expect(byName.get('outbox_events_poll_idx')).toContain(
      "WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]))",
    );
    expect(byName.get('notifications_recipient_feed_idx')).toContain(
      '(workspace_id, recipient_user_id, read_at, created_at DESC)',
    );
  });

  it('enforces unique idempotency_key on outbox_events and notifications, status check, and composite work_item FK', async () => {
    const userA = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0004-a@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User 0004 A',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const userB = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0004-b@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User 0004 B',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws1 = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-0004-ws1',
        name: 'WS 0004 1',
        created_by_user_id: userA.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws2 = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-0004-ws2',
        name: 'WS 0004 2',
        created_by_user_id: userB.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await dbClient.db
      .insertInto('memberships')
      .values([
        { workspace_id: ws1.id, user_id: userA.id, role: 'owner' },
        { workspace_id: ws2.id, user_id: userB.id, role: 'owner' },
      ])
      .execute();

    const workItemWs2 = await dbClient.db
      .insertInto('work_items')
      .values({
        workspace_id: ws2.id,
        kind: 'request',
        title: 'WS2 item',
        requester_id: userB.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    // outbox_events unique idempotency_key
    await dbClient.db
      .insertInto('outbox_events')
      .values({
        workspace_id: ws1.id,
        idempotency_key: 'test-0004-outbox-key-1',
        event_type: 'comment.created',
        payload: { commentId: 'c1' },
      })
      .execute();

    await expect(
      dbClient.db
        .insertInto('outbox_events')
        .values({
          workspace_id: ws1.id,
          idempotency_key: 'test-0004-outbox-key-1',
          event_type: 'comment.created',
          payload: { commentId: 'c1' },
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });

    // outbox_events status check constraint
    await expect(
      dbClient.pool.query(
        `INSERT INTO outbox_events (workspace_id, idempotency_key, event_type, payload, status)
         VALUES ($1, 'test-0004-outbox-bad-status', 'comment.created', '{}'::jsonb, 'unknown')`,
        [ws1.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });

    // notifications unique idempotency_key
    await dbClient.db
      .insertInto('notifications')
      .values({
        workspace_id: ws1.id,
        recipient_user_id: userA.id,
        work_item_id: null,
        idempotency_key: 'test-0004-notif-key-1',
        type: 'comment.created',
        title: 'New comment',
        body: 'Someone commented.',
      })
      .execute();

    await expect(
      dbClient.db
        .insertInto('notifications')
        .values({
          workspace_id: ws1.id,
          recipient_user_id: userA.id,
          work_item_id: null,
          idempotency_key: 'test-0004-notif-key-1',
          type: 'comment.created',
          title: 'New comment',
          body: 'Someone commented.',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });

    // notifications composite FK rejects cross-workspace work_item_id (23503)
    await expect(
      dbClient.db
        .insertInto('notifications')
        .values({
          workspace_id: ws1.id,
          recipient_user_id: userA.id,
          work_item_id: workItemWs2.id,
          idempotency_key: 'test-0004-notif-cross-ws',
          type: 'comment.created',
          title: 'Cross workspace',
          body: 'Should fail.',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });
  });
});

describe('0005_approvals migration, partial unique index, and composite FK', () => {
  const realMigrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../db/migrations',
  );
  let dbClient: DbClient;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir: realMigrationsDir });
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0005-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0005-%@example.com'",
    );
  });

  afterAll(async () => {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0005-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0005-%@example.com'",
    );
    await dbClient.close();
  });

  it('applies 0005_approvals.sql idempotently and exposes the pending and dashboard indexes', async () => {
    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(secondRun.skipped).toContain('0005_approvals.sql');

    const sqlText = await readFile(join(realMigrationsDir, '0005_approvals.sql'), 'utf8');
    await expect(dbClient.pool.query(sqlText)).resolves.toBeDefined();

    const indexResult = await dbClient.pool.query<{ indexname: string; indexdef: string }>(
      `
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'approvals'
      `,
    );

    const byName = new Map(indexResult.rows.map((r) => [r.indexname, r.indexdef]));
    expect(byName.get('approvals_one_pending_per_work_item_idx')).toContain(
      "WHERE (status = 'pending'::text)",
    );
    expect(byName.get('approvals_workspace_status_approver_idx')).toContain(
      '(workspace_id, status, approver_id)',
    );
  });

  it('enforces one pending approval per work item, preserves decisions, and rejects cross-workspace work items', async () => {
    const userA = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0005-a@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User 0005 A',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const userB = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0005-b@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User 0005 B',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws1 = await dbClient.db
      .insertInto('workspaces')
      .values({ slug: 'test-0005-ws1', name: 'WS 0005 1', created_by_user_id: userA.id })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws2 = await dbClient.db
      .insertInto('workspaces')
      .values({ slug: 'test-0005-ws2', name: 'WS 0005 2', created_by_user_id: userB.id })
      .returningAll()
      .executeTakeFirstOrThrow();

    await dbClient.db
      .insertInto('memberships')
      .values([
        { workspace_id: ws1.id, user_id: userA.id, role: 'owner' },
        { workspace_id: ws2.id, user_id: userB.id, role: 'owner' },
      ])
      .execute();

    const itemWs1 = await dbClient.db
      .insertInto('work_items')
      .values({
        workspace_id: ws1.id,
        kind: 'request',
        title: 'Approval item WS1',
        requester_id: userA.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const itemWs2 = await dbClient.db
      .insertInto('work_items')
      .values({
        workspace_id: ws2.id,
        kind: 'request',
        title: 'Approval item WS2',
        requester_id: userB.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const pending = await dbClient.db
      .insertInto('approvals')
      .values({
        workspace_id: ws1.id,
        work_item_id: itemWs1.id,
        status: 'pending',
        requested_by_user_id: userA.id,
        approver_id: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    // A second pending approval for the same work item fails the partial unique index (23505)
    await expect(
      dbClient.db
        .insertInto('approvals')
        .values({
          workspace_id: ws1.id,
          work_item_id: itemWs1.id,
          status: 'pending',
          requested_by_user_id: userA.id,
          approver_id: null,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });

    // A decided approval keeps history and frees the pending slot
    await dbClient.db
      .updateTable('approvals')
      .set({ status: 'approved', decided_by_user_id: userA.id, decided_at: new Date() })
      .where('id', '=', pending.id)
      .execute();

    await dbClient.db
      .insertInto('approvals')
      .values({
        workspace_id: ws1.id,
        work_item_id: itemWs1.id,
        status: 'pending',
        requested_by_user_id: userA.id,
        approver_id: null,
      })
      .execute();

    const statuses = await dbClient.db
      .selectFrom('approvals')
      .select('status')
      .where('workspace_id', '=', ws1.id)
      .where('work_item_id', '=', itemWs1.id)
      .execute();
    expect(statuses.map((row) => row.status).sort()).toEqual(['approved', 'pending']);

    // Cross-workspace work_item_id is rejected by the composite FK (23503)
    await expect(
      dbClient.db
        .insertInto('approvals')
        .values({
          workspace_id: ws1.id,
          work_item_id: itemWs2.id,
          status: 'pending',
          requested_by_user_id: userA.id,
          approver_id: null,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    // Unknown status is rejected by the CHECK constraint (23514)
    await expect(
      dbClient.pool.query(
        `INSERT INTO approvals (workspace_id, work_item_id, status, requested_by_user_id)
         VALUES ($1, $2, 'maybe', $3)`,
        [ws2.id, itemWs2.id, userB.id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('0006_comments_and_attachments migration, indexes, and composite FKs', () => {
  const realMigrationsDir = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../../db/migrations',
  );
  let dbClient: DbClient;

  beforeAll(async () => {
    dbClient = createDbClient(DATABASE_URL);
    await runMigrations({ pool: dbClient.pool, migrationsDir: realMigrationsDir });
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0006-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0006-%@example.com'",
    );
  });

  afterAll(async () => {
    await dbClient.pool.query("DELETE FROM workspaces WHERE slug LIKE 'test-0006-%'");
    await dbClient.pool.query(
      "DELETE FROM users WHERE lower(email) LIKE 'test-0006-%@example.com'",
    );
    await dbClient.close();
  });

  it('applies 0006_comments_and_attachments.sql idempotently and exposes required indexes', async () => {
    const secondRun = await runMigrations({
      pool: dbClient.pool,
      migrationsDir: realMigrationsDir,
    });
    expect(secondRun.skipped).toContain('0006_comments_and_attachments.sql');

    const sqlText = await readFile(
      join(realMigrationsDir, '0006_comments_and_attachments.sql'),
      'utf8',
    );
    await expect(dbClient.pool.query(sqlText)).resolves.toBeDefined();

    const indexResult = await dbClient.pool.query<{ indexname: string }>(
      `
        SELECT indexname
        FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename IN ('comments', 'attachment_metadata')
      `,
    );
    const indexNames = indexResult.rows.map((r) => r.indexname);
    expect(indexNames).toContain('comments_workspace_work_item_created_idx');
    expect(indexNames).toContain('attachment_metadata_workspace_work_item_idx');
  });

  it('rejects cross-workspace (workspace_id, work_item_id) inserts via composite FK', async () => {
    const userA = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0006-a@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User 0006 A',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const userB = await dbClient.db
      .insertInto('users')
      .values({
        email: 'test-0006-b@example.com',
        password_hash: 'scrypt$16384$8$1$salt$hash',
        display_name: 'User 0006 B',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws1 = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-0006-ws1',
        name: 'WS 0006 1',
        created_by_user_id: userA.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const ws2 = await dbClient.db
      .insertInto('workspaces')
      .values({
        slug: 'test-0006-ws2',
        name: 'WS 0006 2',
        created_by_user_id: userB.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await dbClient.db
      .insertInto('memberships')
      .values([
        { workspace_id: ws1.id, user_id: userA.id, role: 'owner' },
        { workspace_id: ws2.id, user_id: userB.id, role: 'owner' },
      ])
      .execute();

    const itemWs2 = await dbClient.db
      .insertInto('work_items')
      .values({
        workspace_id: ws2.id,
        kind: 'request',
        title: 'WS2 item 0006',
        requester_id: userB.id,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    await expect(
      dbClient.db
        .insertInto('comments')
        .values({
          workspace_id: ws1.id,
          work_item_id: itemWs2.id,
          author_id: userA.id,
          body: 'Cross-workspace comment',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });

    await expect(
      dbClient.db
        .insertInto('attachment_metadata')
        .values({
          workspace_id: ws1.id,
          work_item_id: itemWs2.id,
          uploaded_by_user_id: userA.id,
          file_name: 'cross.pdf',
          mime_type: 'application/pdf',
          byte_size: 128,
          storage_key: `test-0006-${Date.now()}`,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
