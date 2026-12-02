import { pathToFileURL } from 'node:url';
import type { Logger } from 'pino';
import { loadEnv, resolveAppBaseUrl, type ApiEnv } from './config/env.js';
import type { DbClient } from './db/client.js';
import { createLogger } from './lib/logger.js';
import { initTelemetry, type TelemetryHandle } from './lib/telemetry.js';
import type { EmailAdapter } from './modules/notifications/email-adapter.js';
import type { NotificationWorker } from './modules/notifications/notification-worker.js';

export interface StartWorkerRuntimeOverrides {
  databaseUrl?: string | undefined;
  redisUrl?: string | undefined;
  logger?: Logger | undefined;
  emailAdapter?: EmailAdapter | undefined;
  queueName?: string | undefined;
  workspaceId?: string | undefined;
  pollIntervalMs?: number | undefined;
  backoffDelaysMs?: readonly number[] | undefined;
  tokenEncryptionSecret?: string | undefined;
  appUrl?: string | undefined;
}

export interface WorkerRuntime {
  dbClient: DbClient;
  emailAdapter: EmailAdapter;
  notificationWorker: NotificationWorker;
  close(): Promise<void>;
}

export function resolveWorkerServiceName(configuredServiceName?: string): string {
  const trimmed = configuredServiceName?.trim();
  if (trimmed === undefined || trimmed.length === 0 || trimmed === 'orbitdesk-api') {
    return 'orbitdesk-worker';
  }
  if (trimmed.endsWith('-worker')) {
    return trimmed;
  }
  return `${trimmed}-worker`;
}

function isMainEntrypoint(): boolean {
  const argvPath = process.argv[1];
  if (argvPath === undefined) {
    return false;
  }
  return import.meta.url === pathToFileURL(argvPath).href;
}

let mainBootstrap: {
  env: ApiEnv;
  logger: Logger;
  telemetry: TelemetryHandle;
} | null = null;

if (isMainEntrypoint()) {
  const env = loadEnv();
  const serviceName = resolveWorkerServiceName(env.OTEL_SERVICE_NAME);
  const logger = createLogger({
    level: env.LOG_LEVEL,
    service: serviceName,
  });
  const telemetry = initTelemetry({
    serviceName,
    otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    logger,
  });
  mainBootstrap = { env, logger, telemetry };
}

const [{ createDbClient }, { createEmailAdapterFromEnv }, { createNotificationWorker }] =
  await Promise.all([
    import('./db/client.js'),
    import('./modules/notifications/email-adapter.js'),
    import('./modules/notifications/notification-worker.js'),
  ]);

export function startWorkerRuntime(overrides: StartWorkerRuntimeOverrides = {}): WorkerRuntime {
  const needsEnv =
    overrides.databaseUrl === undefined ||
    overrides.redisUrl === undefined ||
    overrides.emailAdapter === undefined;
  const env = needsEnv ? loadEnv() : undefined;

  const databaseUrl = overrides.databaseUrl ?? env?.DATABASE_URL;
  const redisUrl = overrides.redisUrl ?? env?.REDIS_URL;

  if (databaseUrl === undefined || redisUrl === undefined) {
    throw new Error('DATABASE_URL and REDIS_URL are required to start the notification worker.');
  }

  const logger =
    overrides.logger ??
    createLogger({
      level: env?.LOG_LEVEL ?? 'info',
      service: resolveWorkerServiceName(env?.OTEL_SERVICE_NAME),
    });

  const emailAdapter = overrides.emailAdapter ?? (env && createEmailAdapterFromEnv(env, logger));
  if (emailAdapter === undefined) {
    throw new Error('Email adapter is required to start the notification worker.');
  }
  const dbClient = createDbClient(databaseUrl);
  const notificationWorker = createNotificationWorker({
    db: dbClient.db,
    redisUrl,
    emailAdapter,
    logger,
    queueName: overrides.queueName,
    workspaceId: overrides.workspaceId,
    pollIntervalMs: overrides.pollIntervalMs,
    backoffDelaysMs: overrides.backoffDelaysMs,
    tokenEncryptionSecret: overrides.tokenEncryptionSecret ?? env?.SESSION_COOKIE_SECRET,
    appUrl: overrides.appUrl ?? (env !== undefined ? resolveAppBaseUrl(env) : undefined),
  });

  notificationWorker.start();
  logger.info('orbitdesk notification worker started');

  let closed = false;

  return {
    dbClient,
    emailAdapter,
    notificationWorker,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      await notificationWorker.close();
      await dbClient.close();
    },
  };
}

if (mainBootstrap !== null) {
  const { env, logger, telemetry } = mainBootstrap;
  const runtime = startWorkerRuntime({
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    logger,
    tokenEncryptionSecret: env.SESSION_COOKIE_SECRET,
    appUrl: resolveAppBaseUrl(env),
  });

  let isShuttingDown = false;

  async function shutdown(signal: NodeJS.Signals): Promise<void> {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    logger.info({ signal }, 'worker graceful shutdown initiated');

    let exitCode = 0;
    try {
      await runtime.close();
      logger.info('worker graceful shutdown complete');
    } catch (err) {
      exitCode = 1;
      logger.error({ err }, 'error during worker graceful shutdown');
    } finally {
      await telemetry.shutdown();
    }
    process.exit(exitCode);
  }

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}
