import { defineConfig, devices } from '@playwright/test';

const DEFAULT_DATABASE_URL = 'postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk';
const DEFAULT_REDIS_URL = 'redis://127.0.0.1:6379';
const isCi = Boolean(process.env['CI']);

function buildProcessEnv(overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return { ...env, ...overrides };
}

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'node --import tsx apps/api/src/server.ts',
      url: 'http://localhost:4000/api/health/ready',
      reuseExistingServer: !isCi,
      timeout: 60_000,
      env: buildProcessEnv({
        API_PORT: '4000',
        ALLOWED_ORIGINS: 'http://localhost:3000',
        DATABASE_URL: process.env['DATABASE_URL'] ?? DEFAULT_DATABASE_URL,
        REDIS_URL: process.env['REDIS_URL'] ?? DEFAULT_REDIS_URL,
      }),
    },
    {
      command: isCi
        ? 'npm run start --workspace=@orbitdesk/web'
        : 'npm run dev --workspace=@orbitdesk/web',
      url: 'http://localhost:3000/login',
      reuseExistingServer: !isCi,
      timeout: 120_000,
      env: buildProcessEnv({
        INTERNAL_API_ORIGIN: 'http://localhost:4000',
      }),
    },
  ],
});
