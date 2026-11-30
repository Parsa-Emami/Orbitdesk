import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const COMPOSE_FILE = 'infra/docker/docker-compose.prod.yml';
const DEFAULT_PORT = 13000;
const READY_TIMEOUT_MS = 90_000;

interface HealthResponse {
  data?: {
    status?: string;
    postgres?: string;
    redis?: string;
  };
}

function runCommand(cmd: string, args: string[], env?: NodeJS.ProcessEnv, inherit = false): string {
  const result = spawnSync(cmd, args, {
    env: env ?? process.env,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : 'pipe',
  });
  if (result.status !== 0) {
    const details = inherit ? `exit code ${result.status}` : result.stderr || result.stdout;
    throw new Error(`Command failed: ${cmd} ${args.join(' ')} (${details})`);
  }
  return (result.stdout ?? '').trim();
}

function ensureBaseImage(imageTag: string, dockerfile: string): void {
  const check = spawnSync('docker', ['image', 'inspect', imageTag], { stdio: 'ignore' });
  if (check.status === 0) {
    return;
  }
  console.log(`[rollback-drill] Building missing base image ${imageTag} from ${dockerfile}...`);
  runCommand('docker', ['build', '-f', dockerfile, '-t', imageTag, '.'], process.env, true);
}

function getShortSha(): string {
  const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  if (result.status === 0 && result.stdout.trim()) {
    return result.stdout.trim();
  }
  return 'local';
}

function extractSessionCookie(setCookieHeader: string | null): string {
  if (!setCookieHeader) {
    throw new Error('Missing Set-Cookie header in auth response');
  }
  const match = /(orbitdesk_session=[^;]+)/.exec(setCookieHeader);
  if (!match?.[1]) {
    throw new Error(`orbitdesk_session cookie not found in Set-Cookie: ${setCookieHeader}`);
  }
  return match[1];
}

async function waitForReady(
  baseUrl: string,
  timeoutMs = READY_TIMEOUT_MS,
): Promise<HealthResponse> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'timeout';

  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health/ready`);
      if (res.status === 200) {
        return (await res.json()) as HealthResponse;
      }
      lastError = `HTTP ${res.status}`;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error(`Timed out waiting for ${baseUrl}/api/health/ready (${lastError})`);
}

function assertServiceImages(
  projectName: string,
  services: readonly string[],
  expectedTag: string,
  env: NodeJS.ProcessEnv,
): void {
  for (const service of services) {
    const containerId = runCommand(
      'docker',
      ['compose', '-p', projectName, '-f', COMPOSE_FILE, 'ps', '-q', service],
      env,
    );
    if (!containerId) {
      throw new Error(`No container found for service "${service}" in project "${projectName}"`);
    }
    const image = runCommand(
      'docker',
      ['inspect', '--format', '{{.Config.Image}}', containerId],
      env,
    );
    if (!image.endsWith(`:${expectedTag}`)) {
      throw new Error(`Service "${service}" expected image tag ":${expectedTag}", got "${image}"`);
    }
  }
}

async function main(): Promise<void> {
  const port = Number(process.env['ROLLBACK_DRILL_PORT'] ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid ROLLBACK_DRILL_PORT: ${process.env['ROLLBACK_DRILL_PORT']}`);
  }

  const ts = Date.now();
  const shortSha = getShortSha();
  const projectName = `orbitdesk_rollback_drill_${ts}`;
  const baseUrl = `http://127.0.0.1:${port}`;
  const vA = `drill-va-${shortSha}-${ts}`;
  const vB = `drill-vb-${shortSha}-${ts}`;

  ensureBaseImage('orbitdesk-api:local', 'infra/docker/api.Dockerfile');
  ensureBaseImage('orbitdesk-web:local', 'infra/docker/web.Dockerfile');

  runCommand('docker', ['tag', 'orbitdesk-api:local', `orbitdesk-api:${vA}`]);
  runCommand('docker', ['tag', 'orbitdesk-web:local', `orbitdesk-web:${vA}`]);
  runCommand('docker', ['tag', 'orbitdesk-api:local', `orbitdesk-api:${vB}`]);
  runCommand('docker', ['tag', 'orbitdesk-web:local', `orbitdesk-web:${vB}`]);

  const baseComposeEnv: NodeJS.ProcessEnv = {
    ...process.env,
    WEB_PORT: String(port),
    ALLOWED_ORIGINS: baseUrl,
    NEXT_PUBLIC_APP_URL: baseUrl,
    POSTGRES_PASSWORD: 'orbitdesk-drill-postgres-password',
    SESSION_COOKIE_SECRET: 'orbitdesk-drill-session-secret-min-32-chars',
    LOG_LEVEL: 'warn',
  };

  try {
    console.log(`[rollback-drill] 1/4 Deploying vA (${vA}) on ${baseUrl}...`);
    runCommand(
      'docker',
      ['compose', '-p', projectName, '-f', COMPOSE_FILE, 'up', '-d', '--no-build'],
      { ...baseComposeEnv, ORBITDESK_IMAGE_TAG: vA },
    );
    await waitForReady(baseUrl);
    assertServiceImages(projectName, ['api', 'worker', 'web'], vA, {
      ...baseComposeEnv,
      ORBITDESK_IMAGE_TAG: vA,
    });

    const password = 'Orbitdesk-Drill-Password-2026!';
    const emailA = `drill-a-${ts}@example.com`;
    const emailB = `drill-b-${ts}@example.com`;

    const regARes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ email: emailA, displayName: 'Drill User A', password }),
    });
    if (regARes.status !== 201) {
      throw new Error(`Register User A failed: ${regARes.status} ${await regARes.text()}`);
    }
    const cookieA = extractSessionCookie(regARes.headers.get('set-cookie'));

    const regBRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ email: emailB, displayName: 'Drill User B', password }),
    });
    if (regBRes.status !== 201) {
      throw new Error(`Register User B failed: ${regBRes.status} ${await regBRes.text()}`);
    }
    const cookieB = extractSessionCookie(regBRes.headers.get('set-cookie'));

    const wsARes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({ name: 'Drill Workspace A', slug: `drill-ws-a-${ts}` }),
    });
    if (wsARes.status !== 201) {
      throw new Error(`Create wsA failed: ${wsARes.status} ${await wsARes.text()}`);
    }
    const wsAData = (await wsARes.json()) as { data: { workspace: { id: string } } };
    const wsAId = wsAData.data.workspace.id;

    const wsBRes = await fetch(`${baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl, Cookie: cookieB },
      body: JSON.stringify({ name: 'Drill Workspace B', slug: `drill-ws-b-${ts}` }),
    });
    if (wsBRes.status !== 201) {
      throw new Error(`Create wsB failed: ${wsBRes.status} ${await wsBRes.text()}`);
    }
    const wsBData = (await wsBRes.json()) as { data: { workspace: { id: string } } };
    const wsBId = wsBData.data.workspace.id;

    const itemTitle = `Rollback Drill Item ${ts}`;
    const createItemRes = await fetch(`${baseUrl}/api/workspaces/${wsAId}/work-items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl, Cookie: cookieA },
      body: JSON.stringify({ kind: 'task', title: itemTitle, priority: 'medium' }),
    });
    if (createItemRes.status !== 201) {
      throw new Error(
        `Create work item failed: ${createItemRes.status} ${await createItemRes.text()}`,
      );
    }

    console.log(`[rollback-drill] 2/4 Upgrading to vB (${vB})...`);
    runCommand(
      'docker',
      [
        'compose',
        '-p',
        projectName,
        '-f',
        COMPOSE_FILE,
        'up',
        '-d',
        '--no-build',
        'api',
        'worker',
        'web',
      ],
      { ...baseComposeEnv, ORBITDESK_IMAGE_TAG: vB },
    );
    await waitForReady(baseUrl);
    assertServiceImages(projectName, ['api', 'worker', 'web'], vB, {
      ...baseComposeEnv,
      ORBITDESK_IMAGE_TAG: vB,
    });

    console.log(`[rollback-drill] 3/4 Rolling back from vB (${vB}) to vA (${vA})...`);
    const rollbackStartMs = performance.now();
    runCommand(
      'docker',
      [
        'compose',
        '-p',
        projectName,
        '-f',
        COMPOSE_FILE,
        'up',
        '-d',
        '--no-build',
        'api',
        'worker',
        'web',
      ],
      { ...baseComposeEnv, ORBITDESK_IMAGE_TAG: vA },
    );
    const readyHealth = await waitForReady(baseUrl);
    if (readyHealth.data?.postgres !== 'up' || readyHealth.data?.redis !== 'up') {
      throw new Error(`Unexpected /api/health/ready payload: ${JSON.stringify(readyHealth)}`);
    }
    assertServiceImages(projectName, ['api', 'worker', 'web'], vA, {
      ...baseComposeEnv,
      ORBITDESK_IMAGE_TAG: vA,
    });
    const rollbackMs = Math.round(performance.now() - rollbackStartMs);

    console.log(
      '[rollback-drill] 4/4 Running post-rollback authenticated smoke & 403 isolation checks...',
    );
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ email: emailA, password }),
    });
    if (loginRes.status !== 200) {
      throw new Error(`Post-rollback login failed: ${loginRes.status} ${await loginRes.text()}`);
    }
    const postRollbackCookieA = extractSessionCookie(loginRes.headers.get('set-cookie'));

    const listARes = await fetch(`${baseUrl}/api/workspaces/${wsAId}/work-items`, {
      headers: { Cookie: postRollbackCookieA },
    });
    if (listARes.status !== 200) {
      throw new Error(`Post-rollback work-items list failed: ${listARes.status}`);
    }
    const listAData = (await listARes.json()) as { data: { items: Array<{ title: string }> } };
    const found = listAData.data.items.some((item) => item.title === itemTitle);
    if (!found) {
      throw new Error(`Expected pre-upgrade work item "${itemTitle}" after rollback`);
    }

    const crossWsRes = await fetch(`${baseUrl}/api/workspaces/${wsBId}/work-items`, {
      headers: { Cookie: postRollbackCookieA },
    });
    if (crossWsRes.status !== 403) {
      throw new Error(`Expected 403 for cross-workspace read, got ${crossWsRes.status}`);
    }

    console.log(`[rollback-drill] vA tag: ${vA}`);
    console.log(`[rollback-drill] vB tag: ${vB}`);
    console.log(`[rollback-drill] /api/health/ready: 200 OK ${JSON.stringify(readyHealth)}`);
    console.log('[rollback-drill] Post-rollback authenticated read: 200 OK');
    console.log('[rollback-drill] Cross-workspace isolation check: 403 Forbidden');
    console.log(`Measured Rollback Duration: ${rollbackMs} ms`);
  } finally {
    const downResult = spawnSync(
      'docker',
      ['compose', '-p', projectName, '-f', COMPOSE_FILE, 'down', '-v', '--remove-orphans'],
      { env: { ...baseComposeEnv, ORBITDESK_IMAGE_TAG: vA }, encoding: 'utf8' },
    );
    if (downResult.status !== 0) {
      console.error(
        '[rollback-drill] Cleanup down failed:',
        downResult.stderr || downResult.stdout,
      );
    }

    spawnSync(
      'docker',
      [
        'rmi',
        `orbitdesk-api:${vA}`,
        `orbitdesk-web:${vA}`,
        `orbitdesk-api:${vB}`,
        `orbitdesk-web:${vB}`,
      ],
      { stdio: 'ignore' },
    );
  }
}

main().catch((err: unknown) => {
  console.error('[rollback-drill] Drill failed:', err);
  process.exitCode = 1;
});
