import { beforeEach, expect, it, vi } from 'vitest';
import { parseEnv } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { resolveWorkerServiceName, startWorkerRuntime } from './worker.js';
const mocks = vi.hoisted(() => ({
  loadEnv: vi.fn(),
  factory: vi.fn(),
  db: vi.fn(),
  worker: vi.fn(),
}));
vi.mock('./config/env.js', async (original) => ({
  ...(await original<typeof import('./config/env.js')>()),
  loadEnv: mocks.loadEnv,
}));
vi.mock('./modules/notifications/email-adapter.js', () => ({
  createEmailAdapterFromEnv: mocks.factory,
}));
vi.mock('./db/client.js', () => ({ createDbClient: mocks.db }));
vi.mock('./modules/notifications/notification-worker.js', () => ({
  createNotificationWorker: mocks.worker,
}));
const logger = createLogger({ level: 'silent' });
const adapter = { send: vi.fn() };
const dbClose = vi.fn();
const workerClose = vi.fn();
const start = vi.fn();
const env = parseEnv({
  DATABASE_URL: 'postgresql://localhost/env',
  REDIS_URL: 'redis://localhost',
  EMAIL_TRANSPORT: 'ses',
  SES_FROM_EMAIL: 'sender@example.com',
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadEnv.mockReturnValue(env);
  mocks.factory.mockReturnValue(adapter);
  mocks.db.mockReturnValue({ db: {}, close: dbClose });
  mocks.worker.mockReturnValue({ start, close: workerClose });
});
it('selects validated environment transport and starts the worker', async () => {
  const runtime = startWorkerRuntime({ logger });
  expect(mocks.factory).toHaveBeenCalledWith(env, logger);
  expect(runtime.emailAdapter).toBe(adapter);
  expect(mocks.db).toHaveBeenCalledWith(env.DATABASE_URL);
  expect(start).toHaveBeenCalledOnce();
  await runtime.close();
  await runtime.close();
  expect(workerClose).toHaveBeenCalledOnce();
  expect(dbClose).toHaveBeenCalledOnce();
  expect(workerClose.mock.invocationCallOrder[0]).toBeLessThan(
    dbClose.mock.invocationCallOrder[0] ?? 0,
  );
});
it('loads transport even when the main entrypoint overrides both URLs', () => {
  startWorkerRuntime({
    databaseUrl: 'postgresql://localhost/override',
    redisUrl: 'redis://override',
    logger,
  });
  expect(mocks.loadEnv).toHaveBeenCalledOnce();
  expect(mocks.factory).toHaveBeenCalledWith(env, logger);
  expect(mocks.db).toHaveBeenCalledWith('postgresql://localhost/override');
  expect(mocks.worker).toHaveBeenCalledWith(
    expect.objectContaining({ redisUrl: 'redis://override', emailAdapter: adapter }),
  );
});
it('bypasses environment loading when all runtime dependencies are overridden', () => {
  mocks.loadEnv.mockImplementation(() => {
    throw new Error('env must not be read');
  });
  const runtime = startWorkerRuntime({
    databaseUrl: 'postgresql://localhost/test',
    redisUrl: 'redis://test',
    emailAdapter: adapter,
    logger,
  });
  expect(runtime.emailAdapter).toBe(adapter);
  expect(mocks.loadEnv).not.toHaveBeenCalled();
  expect(mocks.factory).not.toHaveBeenCalled();
});
it('rejects invalid email configuration before allocating DB or queues', () => {
  mocks.factory.mockImplementation(() => {
    throw new Error('Invalid email configuration');
  });
  expect(() => startWorkerRuntime({ logger })).toThrow('Invalid email configuration');
  expect(mocks.db).not.toHaveBeenCalled();
  expect(mocks.worker).not.toHaveBeenCalled();
});

it('resolves worker OTEL service name without double-suffixing orbitdesk-worker', () => {
  expect(resolveWorkerServiceName(undefined)).toBe('orbitdesk-worker');
  expect(resolveWorkerServiceName('orbitdesk-api')).toBe('orbitdesk-worker');
  expect(resolveWorkerServiceName('orbitdesk-worker')).toBe('orbitdesk-worker');
  expect(resolveWorkerServiceName('custom-svc')).toBe('custom-svc-worker');
});
