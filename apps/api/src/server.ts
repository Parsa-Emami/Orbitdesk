import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDbClient } from './db/client.js';
import { createRedisClient } from './db/redis.js';
import { createLogger } from './lib/logger.js';
import { parseAllowedOrigins } from './middleware/csrf-origin.js';
import { createRateLimitMiddleware } from './middleware/rate-limit.js';
import { createSessionAuthMiddleware } from './middleware/session-auth.js';
import { createWorkspaceGuardMiddleware } from './middleware/workspace-guard.js';
import { createAuditRepo } from './modules/identity/audit.repo.js';
import { createAuditRouter } from './modules/identity/audit.routes.js';
import { createAuthRouter } from './modules/identity/auth.routes.js';
import { createAuthService } from './modules/identity/auth.service.js';
import {
  createInvitationAcceptRouter,
  createWorkspaceInvitationRouter,
} from './modules/identity/invitation.routes.js';
import { createInvitationService } from './modules/identity/invitation.service.js';
import { createMembershipRouter } from './modules/identity/membership.routes.js';
import { createMembershipService } from './modules/identity/membership.service.js';
import { createWorkspaceRouter } from './modules/identity/workspace.routes.js';
import { createWorkspaceService } from './modules/identity/workspace.service.js';
import { createNotificationsRepo } from './modules/notifications/notifications.repo.js';
import { createNotificationsRouter } from './modules/notifications/notifications.routes.js';
import { enqueueInvitationCreatedEvent } from './modules/notifications/outbox.repo.js';
import { createApprovalsService } from './modules/work-items/approvals.service.js';
import { createAttachmentsService } from './modules/work-items/attachments.service.js';
import { createCommentsService } from './modules/work-items/comments.service.js';
import {
  createUnsupportedS3StorageAdapter,
  LocalDiskStorageAdapter,
} from './modules/work-items/storage-adapter.js';
import {
  createStubStorageRouter,
  createWorkItemsRouter,
} from './modules/work-items/work-items.routes.js';
import { createWorkItemsService } from './modules/work-items/work-items.service.js';

const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL, service: env.OTEL_SERVICE_NAME });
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
  onInvitationCreated: async (trx, { workspaceId, invitation }) => {
    await enqueueInvitationCreatedEvent(trx, workspaceId, invitation);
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
    : createUnsupportedS3StorageAdapter();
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
