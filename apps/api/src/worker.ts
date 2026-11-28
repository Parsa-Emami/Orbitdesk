import { pathToFileURL } from 'node:url';
import type { Logger } from 'pino';
import { loadEnv } from './config/env.js';
import { createDbClient, type DbClient } from './db/client.js';
import { createLogger } from './lib/logger.js';
import {
  createEmailAdapterFromEnv,
  type EmailAdapter,
} from './modules/notifications/email-adapter.js';
import {
  createNotificationWorker,
  type NotificationWorker,
} from './modules/notifications/notification-worker.js';

export interface StartWorkerRuntimeOverrides {
  databaseUrl?: string | undefined;
  redisUrl?: string | undefined;
  logger?: Logger | undefined;
  emailAdapter?: EmailAdapter | undefined;
  queueName?: string | undefined;
  workspaceId?: string | undefined;
  pollIntervalMs?: number | undefined;
  backoffDelaysMs?: readonly number[] | undefined;
}

export interface WorkerRuntime {
  dbClient: DbClient;
  emailAdapter: EmailAdapter;
  notificationWorker: NotificationWorker;
  close(): Promise<void>;
}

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
      service: `${env?.OTEL_SERVICE_NAME ?? 'orbitdesk-api'}-worker`,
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

function isMainEntrypoint(): boolean {
  const argvPath = process.argv[1];
  if (argvPath === undefined) {
    return false;
  }
  return import.meta.url === pathToFileURL(argvPath).href;
}

if (isMainEntrypoint()) {
  const env = loadEnv();
  const logger = createLogger({
    level: env.LOG_LEVEL,
    service: `${env.OTEL_SERVICE_NAME}-worker`,
  });
  const runtime = startWorkerRuntime({
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    logger,
  });

  let isShuttingDown = false;

  async function shutdown(signal: NodeJS.Signals): Promise<void> {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    logger.info({ signal }, 'worker graceful shutdown initiated');

    try {
      await runtime.close();
      logger.info('worker graceful shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'error during worker graceful shutdown');
      process.exit(1);
    }
  }

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}
