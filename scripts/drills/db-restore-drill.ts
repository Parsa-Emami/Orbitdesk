import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Pool } from 'pg';

const DEFAULT_DATABASE_URL = 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const DRILL_TABLES = ['workspaces', 'work_items', 'approvals', 'audit_entries'] as const;
const DRILL_DB_NAME_PATTERN = /^orbitdesk_restore_drill_\d+$/;

type DrillTable = (typeof DRILL_TABLES)[number];
type TableCounts = Record<DrillTable, number>;

interface InvariantCheck {
  name: string;
  query: string;
}

const INVARIANT_CHECKS: readonly InvariantCheck[] = [
  {
    name: 'work_items_requester_membership',
    query: `
      SELECT COUNT(*)::int AS count
      FROM work_items wi
      LEFT JOIN memberships m
        ON m.workspace_id = wi.workspace_id
       AND m.user_id = wi.requester_id
      WHERE m.user_id IS NULL
    `,
  },
  {
    name: 'work_items_assignee_membership',
    query: `
      SELECT COUNT(*)::int AS count
      FROM work_items wi
      LEFT JOIN memberships m
        ON m.workspace_id = wi.workspace_id
       AND m.user_id = wi.assignee_id
      WHERE wi.assignee_id IS NOT NULL
        AND m.user_id IS NULL
    `,
  },
  {
    name: 'approvals_work_item_composite_fk',
    query: `
      SELECT COUNT(*)::int AS count
      FROM approvals a
      LEFT JOIN work_items wi
        ON wi.workspace_id = a.workspace_id
       AND wi.id = a.work_item_id
      WHERE wi.id IS NULL
    `,
  },
  {
    name: 'approvals_single_pending_per_work_item',
    query: `
      SELECT COUNT(*)::int AS count
      FROM (
        SELECT 1
        FROM approvals
        WHERE status = 'pending'
        GROUP BY workspace_id, work_item_id
        HAVING COUNT(*) > 1
      ) duplicates
    `,
  },
  {
    name: 'audit_entries_workspace_and_actor',
    query: `
      SELECT COUNT(*)::int AS count
      FROM audit_entries ae
      LEFT JOIN workspaces w ON w.id = ae.workspace_id
      LEFT JOIN users u ON u.id = ae.actor_user_id
      WHERE w.id IS NULL OR u.id IS NULL
    `,
  },
];

function getHostPgMajorVersion(): number | null {
  const dumpCheck = spawnSync('pg_dump', ['--version'], { encoding: 'utf8' });
  const restoreCheck = spawnSync('pg_restore', ['--version'], { encoding: 'utf8' });
  if (dumpCheck.status !== 0 || restoreCheck.status !== 0) {
    return null;
  }
  const match = /(\d+)(?:\.\d+)?/.exec(dumpCheck.stdout ?? '');
  return match ? Number(match[1]) : null;
}

function runDump(
  useHostBinaries: boolean,
  params: {
    databaseUrl: string;
    sourceDbName: string;
    username: string;
    password: string;
    dumpPath: string;
  },
): void {
  if (useHostBinaries) {
    const result = spawnSync(
      'pg_dump',
      ['-Fc', '--no-owner', '--no-privileges', '-f', params.dumpPath, params.databaseUrl],
      { encoding: 'utf8' },
    );
    if (result.status !== 0) {
      throw new Error(`pg_dump failed (${result.status}): ${result.stderr || result.stdout}`);
    }
  } else {
    const result = spawnSync(
      'docker',
      [
        'compose',
        '-f',
        'infra/docker/docker-compose.yml',
        'exec',
        '-T',
        '-e',
        `PGPASSWORD=${params.password}`,
        'postgres',
        'pg_dump',
        '-Fc',
        '--no-owner',
        '--no-privileges',
        '-U',
        params.username,
        '-d',
        params.sourceDbName,
      ],
      { encoding: null, maxBuffer: 64 * 1024 * 1024 },
    );
    if (result.status !== 0) {
      const stderr = result.stderr ? result.stderr.toString('utf8') : '';
      throw new Error(`docker compose pg_dump failed (${result.status}): ${stderr}`);
    }
    writeFileSync(params.dumpPath, result.stdout);
  }

  const size = statSync(params.dumpPath).size;
  if (size <= 0) {
    throw new Error(`pg_dump produced an empty archive at ${params.dumpPath}`);
  }
}

function runRestore(
  useHostBinaries: boolean,
  params: {
    drillUrl: string;
    drillDbName: string;
    username: string;
    password: string;
    dumpPath: string;
  },
): void {
  if (useHostBinaries) {
    const result = spawnSync(
      'pg_restore',
      [
        '--no-owner',
        '--no-privileges',
        '--exit-on-error',
        '--dbname',
        params.drillUrl,
        params.dumpPath,
      ],
      { encoding: 'utf8' },
    );
    if (result.status !== 0) {
      throw new Error(`pg_restore failed (${result.status}): ${result.stderr || result.stdout}`);
    }
  } else {
    const dumpBuffer = readFileSync(params.dumpPath);
    const result = spawnSync(
      'docker',
      [
        'compose',
        '-f',
        'infra/docker/docker-compose.yml',
        'exec',
        '-T',
        '-e',
        `PGPASSWORD=${params.password}`,
        'postgres',
        'pg_restore',
        '--no-owner',
        '--no-privileges',
        '--exit-on-error',
        '-U',
        params.username,
        '-d',
        params.drillDbName,
      ],
      { input: dumpBuffer, encoding: 'utf8' },
    );
    if (result.status !== 0) {
      throw new Error(
        `docker compose pg_restore failed (${result.status}): ${result.stderr || result.stdout}`,
      );
    }
  }
}

async function queryTableCounts(pool: Pool): Promise<TableCounts> {
  const counts = {} as TableCounts;
  for (const table of DRILL_TABLES) {
    const res = await pool.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM ${table}`);
    counts[table] = res.rows[0]?.count ?? 0;
  }
  return counts;
}

async function main(): Promise<void> {
  const databaseUrl = process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL;
  const parsedUrl = new URL(databaseUrl);
  const sourceDbName = parsedUrl.pathname.replace(/^\//, '');
  if (!sourceDbName) {
    throw new Error('DATABASE_URL must include a database name');
  }

  const username = decodeURIComponent(parsedUrl.username || 'orbitdesk');
  const password = decodeURIComponent(parsedUrl.password || '');

  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = '/postgres';

  const drillDbName = `orbitdesk_restore_drill_${Date.now()}`;
  if (!DRILL_DB_NAME_PATTERN.test(drillDbName)) {
    throw new Error(`Invalid drill database identifier: ${drillDbName}`);
  }

  const drillUrl = new URL(databaseUrl);
  drillUrl.pathname = `/${drillDbName}`;

  const tempDir = mkdtempSync(join(tmpdir(), 'orbitdesk-restore-drill-'));
  const dumpPath = join(tempDir, 'backup.dump');

  const hostPgMajor = getHostPgMajorVersion();

  let sourcePool: Pool | null = null;
  let adminPool: Pool | null = null;
  let drillPool: Pool | null = null;
  let createdDrillDb = false;
  let cleanupError: Error | null = null;

  try {
    sourcePool = new Pool({ connectionString: databaseUrl });
    const versionRes = await sourcePool.query<{ server_version_num: string }>(
      'SHOW server_version_num',
    );
    const serverMajor = Math.floor(Number(versionRes.rows[0]?.server_version_num ?? '0') / 10000);
    const useHostBinaries = hostPgMajor !== null && hostPgMajor <= serverMajor;
    console.log(
      `[restore-drill] Mode: ${useHostBinaries ? 'host pg_dump/pg_restore' : 'docker compose exec postgres'} (server PG ${serverMajor}, host pg_dump ${hostPgMajor ?? 'none'})`,
    );

    const sourceCounts = await queryTableCounts(sourcePool);

    runDump(useHostBinaries, {
      databaseUrl,
      sourceDbName,
      username,
      password,
      dumpPath,
    });

    const restoreStartMs = performance.now();

    adminPool = new Pool({ connectionString: adminUrl.toString() });
    await adminPool.query(`CREATE DATABASE "${drillDbName}"`);
    createdDrillDb = true;

    runRestore(useHostBinaries, {
      drillUrl: drillUrl.toString(),
      drillDbName,
      username,
      password,
      dumpPath,
    });

    drillPool = new Pool({ connectionString: drillUrl.toString() });
    const restoredCounts = await queryTableCounts(drillPool);

    for (const table of DRILL_TABLES) {
      if (restoredCounts[table] !== sourceCounts[table]) {
        throw new Error(
          `Row count mismatch on ${table}: expected ${sourceCounts[table]}, got ${restoredCounts[table]}`,
        );
      }
    }

    const invariantResults: Record<string, number> = {};
    for (const check of INVARIANT_CHECKS) {
      const res = await drillPool.query<{ count: number }>(check.query);
      const count = res.rows[0]?.count ?? -1;
      invariantResults[check.name] = count;
      if (count !== 0) {
        throw new Error(
          `Integrity check "${check.name}" failed: expected 0 violations, got ${count}`,
        );
      }
    }

    const fkCatalogRes = await drillPool.query<{ count: number }>(`
      SELECT COUNT(*)::int AS count
      FROM pg_constraint
      WHERE contype = 'f'
        AND conrelid IN ('work_items'::regclass, 'approvals'::regclass)
        AND array_length(conkey, 1) >= 2
    `);
    const compositeFkCount = fkCatalogRes.rows[0]?.count ?? 0;
    if (compositeFkCount < 3) {
      throw new Error(
        `Composite FK catalog check failed: expected >= 3 composite FKs on work_items/approvals, got ${compositeFkCount}`,
      );
    }

    const rtoMs = Math.round(performance.now() - restoreStartMs);

    console.log('[restore-drill] Row count parity:', JSON.stringify(restoredCounts));
    console.log('[restore-drill] Invariant violations:', JSON.stringify(invariantResults));
    console.log(`[restore-drill] Composite FK constraints verified: ${compositeFkCount}`);
    console.log(`Measured RTO: ${rtoMs} ms`);
  } finally {
    if (drillPool) {
      await drillPool.end().catch((err: unknown) => {
        console.error('[restore-drill] Failed to close drillPool:', err);
      });
    }

    if (adminPool && createdDrillDb) {
      await adminPool
        .query(
          'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
          [drillDbName],
        )
        .catch(() => undefined);
      await adminPool.query(`DROP DATABASE IF EXISTS "${drillDbName}"`);
      const remaining = await adminPool.query<{ datname: string }>(
        'SELECT datname FROM pg_database WHERE datname = $1',
        [drillDbName],
      );
      if (remaining.rowCount && remaining.rowCount > 0) {
        cleanupError = new Error(`Stray drill database was not dropped: ${drillDbName}`);
      }
    }

    if (sourcePool) {
      await sourcePool.end().catch((err: unknown) => {
        console.error('[restore-drill] Failed to close sourcePool:', err);
      });
    }
    if (adminPool) {
      await adminPool.end().catch((err: unknown) => {
        console.error('[restore-drill] Failed to close adminPool:', err);
      });
    }

    rmSync(tempDir, { recursive: true, force: true });
  }

  if (cleanupError) {
    throw cleanupError;
  }
}

main().catch((err: unknown) => {
  console.error('[restore-drill] Drill failed:', err);
  process.exitCode = 1;
});
