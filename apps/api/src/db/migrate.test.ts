import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiSuccessEnvelopeSchema } from '@orbitdesk/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../app.js';
import { createDbClient, type DbClient } from './client.js';
import { runMigrations } from './migrate.js';
import { createRedisClient, type RedisClient } from './redis.js';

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
