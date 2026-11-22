import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDbClient } from './db/client.js';
import { createRedisClient } from './db/redis.js';
import { createLogger } from './lib/logger.js';

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL, service: env.OTEL_SERVICE_NAME });
const dbClient = createDbClient(env.DATABASE_URL);
const redisClient = createRedisClient(env.REDIS_URL, logger);

const app = createApp({
  logger,
  health: {
    checkPostgres: dbClient.checkHealth,
    checkRedis: redisClient.checkHealth,
  },
});

const server = app.listen(env.API_PORT, () => {
  logger.info({ port: env.API_PORT, env: env.NODE_ENV }, 'orbitdesk api listening');
});

let isShuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  logger.info({ signal }, 'graceful shutdown initiated');

  const closeHttpServer = new Promise<void>((resolve, reject) => {
    server.close((err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });

  try {
    await closeHttpServer;
    await Promise.allSettled([dbClient.close(), redisClient.close()]);
    logger.info('graceful shutdown complete');
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
