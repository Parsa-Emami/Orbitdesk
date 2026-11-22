import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type pg from 'pg';
import type { Logger } from 'pino';
import { loadEnv } from '../config/env.js';
import { createLogger } from '../lib/logger.js';
import { createDbClient } from './client.js';

export interface RunMigrationsOptions {
  pool: pg.Pool;
  migrationsDir: string;
  logger?: Logger;
}

export interface RunMigrationsResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations(options: RunMigrationsOptions): Promise<RunMigrationsResult> {
  const { pool, migrationsDir, logger } = options;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const existingResult = await pool.query<{ filename: string }>(
    'SELECT filename FROM schema_migrations',
  );
  const appliedSet = new Set(existingResult.rows.map((row) => row.filename));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of sqlFiles) {
    if (appliedSet.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const sqlText = await readFile(join(migrationsDir, filename), 'utf8');
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      await client.query(sqlText);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
      await client.query('COMMIT');
      applied.push(filename);
      logger?.info({ filename }, 'applied database migration');
    } catch (err) {
      await client.query('ROLLBACK');
      logger?.error({ err, filename }, 'database migration failed; rolled back');
      throw err;
    } finally {
      client.release();
    }
  }

  return { applied, skipped };
}

async function runCli(): Promise<void> {
  const env = loadEnv();
  const logger = createLogger({ level: env.LOG_LEVEL, service: env.OTEL_SERVICE_NAME });
  const dbClient = createDbClient(env.DATABASE_URL);
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = resolve(currentDir, '../../../../db/migrations');

  try {
    const result = await runMigrations({
      pool: dbClient.pool,
      migrationsDir,
      logger,
    });
    logger.info(
      { appliedCount: result.applied.length, skippedCount: result.skipped.length },
      'database migrations completed',
    );
  } finally {
    await dbClient.close();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runCli().catch((err) => {
    console.error('Migration runner failed:', err);
    process.exitCode = 1;
  });
}
