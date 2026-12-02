import { loadEnv } from './config/env.js';
import { createLogger } from './lib/logger.js';
import { initTelemetry } from './lib/telemetry.js';

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL, service: env.OTEL_SERVICE_NAME });
const telemetry = initTelemetry({
  serviceName: env.OTEL_SERVICE_NAME,
  otlpEndpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
  logger,
});

const [
  { createApp },
  { createDbClient },
  { createRedisClient },
  { parseAllowedOrigins },
  { createRateLimitMiddleware },
  { createSessionAuthMiddleware },
  { createWorkspaceGuardMiddleware },
  { createAuditRepo },
  { createAuditRouter },
  { createAuthRouter },
  { createAuthService },
  { createInvitationAcceptRouter, createWorkspaceInvitationRouter },
  { createInvitationService },
  { createMembershipRouter },
  { createMembershipService },
  { createWorkspaceRouter },
  { createWorkspaceService },
  { createNotificationsRepo },
  { createNotificationsRouter },
  { enqueueInvitationCreatedEvent },
  { createApprovalsService },
  { createAttachmentsService },
  { createCommentsService },
  { LocalDiskStorageAdapter, S3ObjectStorageAdapter },
  { createStubStorageRouter, createWorkItemsRouter },
  { createWorkItemsService },
] = await Promise.all([
  import('./app.js'),
  import('./db/client.js'),
  import('./db/redis.js'),
  import('./middleware/csrf-origin.js'),
  import('./middleware/rate-limit.js'),
  import('./middleware/session-auth.js'),
  import('./middleware/workspace-guard.js'),
  import('./modules/identity/audit.repo.js'),
  import('./modules/identity/audit.routes.js'),
  import('./modules/identity/auth.routes.js'),
  import('./modules/identity/auth.service.js'),
  import('./modules/identity/invitation.routes.js'),
  import('./modules/identity/invitation.service.js'),
  import('./modules/identity/membership.routes.js'),
  import('./modules/identity/membership.service.js'),
  import('./modules/identity/workspace.routes.js'),
  import('./modules/identity/workspace.service.js'),
  import('./modules/notifications/notifications.repo.js'),
  import('./modules/notifications/notifications.routes.js'),
  import('./modules/notifications/outbox.repo.js'),
  import('./modules/work-items/approvals.service.js'),
  import('./modules/work-items/attachments.service.js'),
  import('./modules/work-items/comments.service.js'),
  import('./modules/work-items/storage-adapter.js'),
  import('./modules/work-items/work-items.routes.js'),
  import('./modules/work-items/work-items.service.js'),
]);

const dbClient = createDbClient(env.DATABASE_URL);
const redisClient = createRedisClient(env.REDIS_URL, logger);
const authService = createAuthService({
  db: dbClient.db,
  sessionTtlHours: env.SESSION_TTL_HOURS,
});
const workspaceService = createWorkspaceService({
  db: dbClient.db,
});
const membershipService = createMembershipService({
  db: dbClient.db,
});
const invitationService = createInvitationService({
  db: dbClient.db,
  onInvitationCreated: async (trx, { workspaceId, invitation, rawToken }) => {
    await enqueueInvitationCreatedEvent(trx, workspaceId, invitation, {
      rawToken,
      tokenEncryptionSecret: env.SESSION_COOKIE_SECRET,
    });
  },
});
const auditRepo = createAuditRepo(dbClient.db);
const notificationsRepo = createNotificationsRepo(dbClient.db);
const workItemsService = createWorkItemsService({
  db: dbClient.db,
  auditRepo,
});
const approvalsService = createApprovalsService({
  db: dbClient.db,
});
const commentsService = createCommentsService({
  db: dbClient.db,
});
const storageAdapter =
  env.STORAGE_DRIVER === 'stub'
    ? new LocalDiskStorageAdapter(env.LOCAL_STORAGE_DIR)
    : new S3ObjectStorageAdapter(env);
const attachmentsService = createAttachmentsService({
  db: dbClient.db,
  storageAdapter,
});
const requireSession = createSessionAuthMiddleware({
  db: dbClient.db,
  cookieName: env.SESSION_COOKIE_NAME,
});
const workspaceMemberGuard = createWorkspaceGuardMiddleware({
  db: dbClient.db,
});
const loginRateLimiter = createRateLimitMiddleware({
  redis: redisClient.redis,
  keyPrefix: 'ratelimit:auth:login',
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
});
const registerRateLimiter = createRateLimitMiddleware({
  redis: redisClient.redis,
  keyPrefix: 'ratelimit:auth:register',
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
});
const invitationAcceptRateLimiter = createRateLimitMiddleware({
  redis: redisClient.redis,
  keyPrefix: 'ratelimit:invitations:accept',
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
});

const app = createApp({
  logger,
  allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
  enableApiDocs: env.ENABLE_API_DOCS,
  trustProxyHops: env.TRUST_PROXY_HOPS,
  health: {
    checkPostgres: dbClient.checkHealth,
    checkRedis: redisClient.checkHealth,
  },
  registerRoutes: (expressApp) => {
    expressApp.use(
      '/api/auth',
      createAuthRouter({
        authService,
        requireSession,
        cookieName: env.SESSION_COOKIE_NAME,
        sessionTtlHours: env.SESSION_TTL_HOURS,
        isProduction: env.NODE_ENV === 'production',
        loginRateLimiter,
        registerRateLimiter,
      }),
    );

    expressApp.use(
      '/api/workspaces',
      createWorkspaceRouter({
        workspaceService,
        requireSession,
        requireWorkspaceMember: workspaceMemberGuard,
        registerWorkspaceRoutes: (scopedRouter) => {
          scopedRouter.use('/members', createMembershipRouter({ membershipService }));
          scopedRouter.use(
            '/invitations',
            createWorkspaceInvitationRouter({
              invitationService,
              includeRawToken: env.NODE_ENV !== 'production',
            }),
          );
          scopedRouter.use(
            '/work-items',
            createWorkItemsRouter({
              workItemsService,
              approvalsService,
              commentsService,
              attachmentsService,
            }),
          );
          scopedRouter.use('/audit-entries', createAuditRouter({ auditRepo }));
          scopedRouter.use('/notifications', createNotificationsRouter({ notificationsRepo }));
        },
      }),
    );

    expressApp.use(
      '/api/invitations',
      createInvitationAcceptRouter({
        invitationService,
        requireSession,
        acceptRateLimiter: invitationAcceptRateLimiter,
      }),
    );

    if (env.STORAGE_DRIVER === 'stub') {
      expressApp.use(
        '/api/storage/stub',
        createStubStorageRouter({
          attachmentsService,
          requireSession,
        }),
      );
    }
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

  let exitCode = 0;
  try {
    await closeHttpServer;
    await Promise.allSettled([dbClient.close(), redisClient.close()]);
    logger.info('graceful shutdown complete');
  } catch (err) {
    exitCode = 1;
    logger.error({ err }, 'error during graceful shutdown');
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
